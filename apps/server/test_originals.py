"""Independent original storage, using synthetic files and a throwaway server."""
import base64
from contextlib import closing
import hashlib
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from copy_workspace import copy_workspace
from image_parts import digest, FILE_MEDIA
from originals import BLOCK, MEDIA
from test_file_parts import payload, file
from test_workspace import Server
from verify_backup import verify_backup


class OriginalTest(unittest.TestCase):
    def setUp(self):
        root = self.enterContext(tempfile.TemporaryDirectory())
        self.server = self.enterContext(Server(root))
        self.key, self.second, self.other = self.server.keys
        self.raw = b"%PDF-1.7" + b"A" * (5 * BLOCK)
        self.sha = hashlib.sha256(self.raw).hexdigest()
        self.ref = dict(name="资料.pdf", size=len(self.raw), sha256=self.sha)
        self.parts = {}
        hashes = []
        for i in range(0, len(self.raw), BLOCK):
            body = base64.b64encode(self.raw[i:i+BLOCK]).decode("ascii")
            hashes.append(digest(body))
            self.parts[digest(body)] = body
        self.manifest = {self.sha: hashes}

    def call(self, value=None, key=None, suffix="", media=MEDIA):
        return self.server.call(key or self.key, value, suffix, media)

    def transfer(self, action, rev=0, key=None, space="one", **opts):
        return self.call(dict(action=action, space=space, revision=rev, **opts), key, "/parts")

    def stage(self):
        self.assertEqual(self.transfer("stage", parts=self.parts)[0], 200)

    def commit(self):
        self.stage()
        data = payload([self.ref])
        data["data"]["items"].append(dict(data["data"]["items"][0], id="two",
                                          files=[dict(self.ref, name="另一份.pdf")]))
        result = self.call(dict(data, originals=self.manifest))
        self.assertEqual(result[0], 200, result[1].get("detail"))
        return data

    def test_verified_blocks_legacy_isolation_and_versions(self):
        data = self.commit()
        with closing(sqlite3.connect(self.server.path)) as db:
            self.assertEqual(db.execute("SELECT body FROM originals").fetchall(), [(self.raw,)])
            self.assertLess(len(db.execute("SELECT payload FROM versions").fetchone()[0]), 2048)
            self.assertEqual(db.execute("SELECT count(*) FROM incoming_parts").fetchone(), (0,))
        self.assertEqual(self.transfer("checkFiles", 1, hashes=[self.sha])[1]["missing"], [])
        self.assertEqual(self.transfer("checkFiles", 0, self.other, "two",
                                       hashes=[self.sha])[1]["missing"], [self.sha])
        self.assertEqual(self.transfer("readFile", 1, self.other, "two", file=self.sha)[0], 404)
        self.assertEqual(self.transfer("readFile", 1, self.other, file=self.sha)[0], 409)
        self.assertEqual(self.transfer("readFile", 1, file=self.sha, offset=1)[0], 422)
        self.assertEqual(self.call(media=FILE_MEDIA)[0], 426)
        self.assertEqual(self.call(payload([], 1), media=FILE_MEDIA)[0], 426)
        self.assertEqual(self.call(dict(data, revision=1))[1]["revision"], 1)
        self.assertEqual(self.call(payload([], 1))[0], 200)
        self.assertEqual(self.transfer("readFile", 2, file=self.sha)[0], 404)
        raw = bytearray()
        for offset in [0, 4 * BLOCK]:
            status, packet = self.transfer("readFile", 1, self.second, file=self.sha, offset=offset)
            self.assertEqual(status, 200)
            raw.extend(base64.b64decode(packet["body"]))
        self.assertEqual(raw, self.raw)
        self.assertEqual(self.call(suffix="/history/1")[1]["data"], data["data"])
        for rev in range(2, 11):
            update = payload([], rev)
            update["data"]["items"][0]["title"] = str(rev)
            self.assertEqual(self.call(update)[0], 200)
        self.assertEqual(self.transfer("readFile", 1, file=self.sha)[0], 404)
        self.assertEqual(self.transfer("checkFiles", 11, hashes=[self.sha])[1]["missing"], [self.sha])

    def test_bad_manifest_keeps_prior_revision_and_staged_blocks(self):
        self.stage()
        data = payload([self.ref])
        self.assertEqual(self.call(data)[0], 409)
        self.assertEqual(self.call(dict(data, originals={self.sha: ["0"*64]*6}))[0], 409)
        for ref in [dict(self.ref, name="bad.png"), dict(self.ref, size=len(self.raw)-1),
                    dict(self.ref, name="../x.pdf"), dict(self.ref, size=True),
                    dict(self.ref, sha256="0"*64)]:
            upload = {ref["sha256"]: self.manifest[self.sha]}
            self.assertEqual(self.call(dict(payload([ref]), originals=upload))[0], 422)
        with patch("originals.MAX_ACTIVE", len(self.raw)-1):
            self.assertEqual(self.call(dict(data, originals=self.manifest))[0], 422)
        self.assertEqual(self.call()[1]["revision"], 0)
        self.assertEqual(self.transfer("missingBlocks", hashes=list(self.parts))[1]["missing"], [])
        self.assertEqual(self.call(dict(data, originals=self.manifest))[0], 200)
        self.assertEqual(self.call(payload([dict(self.ref, name="x.png")], 1))[0], 422)
        self.assertEqual(self.call(payload([self.ref, file("copy.pdf", self.raw)], 1))[0], 422)

    def test_archive_contains_originals_and_rejects_damage(self):
        self.commit()
        dest = self.server.path.with_name("copy.sqlite")
        self.assertEqual(copy_workspace(self.server.path, dest), 1)
        self.assertEqual(verify_backup(dest), 1)
        with closing(sqlite3.connect(dest)) as db, db:
            db.execute("UPDATE originals SET body=zeroblob(length(body))")
        with self.assertRaises(ValueError):
            verify_backup(dest)
        with closing(sqlite3.connect(dest)) as db, db:
            db.execute("DELETE FROM originals")
        with self.assertRaises(ValueError):
            verify_backup(dest)

    def test_archive_budget_rolls_back_original_and_preserves_pending_upload(self):
        self.stage()
        value = dict(payload([self.ref]), originals=self.manifest)
        with patch("workspace.ARCHIVE_BUDGET", len(self.raw)):
            self.assertEqual(self.call(value)[0], 413)
        self.assertEqual(self.call()[1]["revision"], 0)
        self.assertEqual(self.transfer("checkFiles", hashes=[self.sha])[1]["missing"], [self.sha])
        self.assertEqual(self.transfer("missingBlocks", hashes=list(self.parts))[1]["missing"], [])
        self.assertEqual(self.call(value)[0], 200)
