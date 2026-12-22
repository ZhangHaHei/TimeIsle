import json
import sqlite3
import tempfile
import unittest
from contextlib import closing

from image_parts import MEDIA, digest, pack, SIZE
from copy_workspace import copy_workspace
from test_workspace import Server


class ImageTest(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.server = self.enterContext(Server(root.name))
        self.a, self.b, self.c = self.server.keys
        self.src = "data:image/png;base64," + "A" * SIZE
        row = dict(id="r", title="图", kind="资料库", note=f"链接({self.src})", date="",
                   min=0, dir="", pool="", done=False, repeat=False, energy=1, image=self.src,
                   project="", created="2026-12-21")
        self.data = dict(items=[row], logs=[], timer=None, pools=[], dirs=[], dark=False)
        packed, self.parts = pack(self.data)
        self.payload = dict(space="one", revision=0, data=packed, parts="image-v1")

    def call(self, action, key=None, revision=0, space="one", **kw):
        return self.server.call(key or self.a, dict(space=space, revision=revision,
                                                    action=action, **kw), "/parts")

    def test_integrity_and_private_staging(self):
        keys = list(self.parts)
        self.assertEqual(len(keys), 2)
        self.assertEqual(self.call("missing", "revoked", hashes=keys)[0], 401)
        self.assertEqual(self.call("stage", self.c, parts=self.parts)[0], 409)
        self.assertEqual(self.call("stage", parts={keys[0]: "wrong"})[0], 422)
        oversized = "A" * (SIZE + 1)
        self.assertEqual(self.call("stage", parts={digest(oversized): oversized})[0], 422)
        self.assertEqual(self.call("stage", parts={keys[0]: self.parts[keys[0]]})[0], 200)
        self.assertEqual(self.server.call(self.a, self.payload)[0], 409)
        self.assertEqual(self.server.call(self.a)[1]["revision"], 0)
        self.assertEqual(self.call("missing", self.b, hashes=keys)[1]["missing"], keys[1:])
        self.assertCountEqual(self.call("missing", self.c, space="two", hashes=keys)[1]["missing"], keys)
        self.assertEqual(self.call("stage", parts=self.parts)[0], 200)
        self.assertEqual(self.call("stage", parts=self.parts)[0], 200)
        self.assertEqual(self.server.call(self.b, self.payload)[1]["data"], self.data)
        self.assertEqual(self.server.call(self.a, accept=MEDIA)[1]["data"], self.payload["data"])
        self.assertEqual(self.call("read", revision=1, hashes=keys)[1]["parts"], self.parts)
        self.assertEqual(self.call("read", self.c, revision=1, space="two", hashes=keys)[0], 409)
        self.assertEqual(self.call("stage", parts=self.parts)[0], 409)
        self.assertEqual(self.server.call(self.a, self.payload)[0], 409)
        with closing(sqlite3.connect(self.server.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM incoming_parts").fetchone()[0], 0)

    def test_legacy_history_survives_removal(self):
        payload = dict(space="one", revision=0, data=self.data)
        self.assertEqual(self.server.call(self.a, payload)[0], 200)
        self.assertEqual(self.call("missing", revision=1, hashes=list(self.parts))[1]["missing"], [])
        payload.update(revision=1, data={**self.data, "items": []})
        self.assertEqual(self.server.call(self.b, payload)[0], 200)
        self.assertEqual(self.call("read", revision=2, hashes=list(self.parts))[0], 404)
        self.assertEqual(self.server.call(self.b, suffix="/history/1")[1]["data"], self.data)
        self.assertEqual(self.server.call(self.b, suffix="/history/1", accept=MEDIA)[1]["data"],
                         self.payload["data"])
        self.assertEqual(self.call("read", revision=1, hashes=list(self.parts))[1]["parts"], self.parts)

    def test_backup_excludes_staging_but_keeps_committed_images(self):
        payload = dict(space="one", revision=0, data=self.data)
        self.assertEqual(self.server.call(self.a, payload)[0], 200)
        marker = "data:image/png;base64,UNCOMMITTED"
        self.assertEqual(self.call("stage", revision=1, parts={digest(marker): marker})[0], 200)
        destination = self.server.path.with_name("copy.db")
        self.assertEqual(copy_workspace(self.server.path, destination), 1)
        content = destination.read_bytes()
        self.assertFalse(marker.encode() in content)
        with closing(sqlite3.connect(destination)) as db:
            raw = db.execute("SELECT payload FROM versions").fetchone()[0]
            self.assertEqual(json.loads(raw), self.data)
            self.assertEqual(db.execute("SELECT count(*) FROM incoming_parts").fetchone()[0], 0)
        self.assertEqual(self.call("missing", revision=1, hashes=[digest(marker)])[1]["missing"], [])

    def test_expired_parts_and_invalid_manifest_do_not_commit(self):
        self.assertEqual(self.call("stage", parts=self.parts)[0], 200)
        invalid = {**self.payload, "data": {**self.payload["data"], "dirs": [1]}}
        self.assertEqual(self.server.call(self.a, invalid)[0], 422)
        self.assertEqual(self.call("missing", hashes=list(self.parts))[1]["missing"], [])
        with closing(sqlite3.connect(self.server.path)) as db, db:
            db.execute("UPDATE incoming_parts SET received=0")
        self.assertCountEqual(self.call("missing", hashes=list(self.parts))[1]["missing"], self.parts)
        self.assertEqual(self.server.call(self.a, self.payload)[0], 409)
        self.assertEqual(self.server.call(self.a)[1]["revision"], 0)
