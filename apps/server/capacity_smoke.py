"""S04k: opt-in 128 MiB original storage regression on throwaway loopback servers.

Run python -B apps/server/capacity_smoke.py. Uses no device credentials or live DB.
"""
import base64
from contextlib import closing
from copy import deepcopy
import hashlib
from pathlib import Path
import sqlite3
import tempfile
from time import monotonic
import unittest

from copy_workspace import copy_workspace
from image_parts import digest
from originals import BLOCK, MEDIA
from test_file_parts import payload
from test_workspace import Server
from verify_backup import verify_backup


MIB = 1024 * 1024
FILE_SIZE = 64 * MIB


class CapacitySmoke(unittest.TestCase):
    def request(self, body=None, suffix="", status=200, reader=False):
        key = self.server.keys[1 if reader else 0]
        actual, result = self.server.call(key, body, suffix, MEDIA)
        self.assertEqual(actual, status, result.get("detail"))
        return result

    def parts(self, revision, action, status=200, **args):
        body = dict(action=action, space="one", revision=revision, **args)
        return self.request(body, "/parts", status, reader=action == "readFile")

    def stage(self, revision, letter, size=FILE_SIZE):
        # Match client block and batch sizes. Distinct blocks exercise full upload
        # and staging capacity without retaining either source file in memory.
        sha = hashlib.sha256()
        hashes, batch = [], {}
        for offset in range(0, size, BLOCK):
            length = min(BLOCK, size - offset)
            block = f"{letter}{offset:08d}\n".encode().ljust(length, letter.encode())[:length]
            sha.update(block)
            body = base64.b64encode(block).decode("ascii")
            key = digest(body)
            hashes.append(key)
            batch[key] = body
            if len(batch) == 3 or offset + length == size:
                result = self.parts(revision, "stage", parts=batch)
                self.assertEqual(result["stored"], sorted(batch))
                batch.clear()
        self.assertEqual(len(hashes), len(set(hashes)))
        ref = dict(name=f"{letter}.txt", size=size, sha256=sha.hexdigest())
        return ref, {ref["sha256"]: hashes}

    def download(self, revision, ref):
        sha = hashlib.sha256()
        for offset in range(0, ref["size"], 4 * BLOCK):
            packet = self.parts(revision, "readFile", file=ref["sha256"], offset=offset)
            self.assertEqual(packet["sha256"], ref["sha256"])
            self.assertEqual(packet["offset"], offset)
            self.assertEqual(packet["size"], ref["size"])
            block = base64.b64decode(packet["body"], validate=True)
            self.assertEqual(len(block), min(4 * BLOCK, ref["size"] - offset))
            sha.update(block)
        self.assertEqual(sha.hexdigest(), ref["sha256"])

    def verify(self, versions, refs, staged):
        # Both the current snapshot and each retained historical snapshot must
        # preserve the complete references, including the renamed duplicate.
        head = self.request(reader=True)
        self.assertEqual(head["revision"], len(versions))
        self.assertEqual(head["data"], versions[-1])
        for rev, data in enumerate(versions, start=1):
            row = self.request(suffix=f"/history/{rev}", reader=True)
            self.assertEqual(row["data"], data)
        with closing(sqlite3.connect(self.server.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM versions").fetchone(), (len(versions),))
            stored = dict(db.execute("SELECT digest,length(body) FROM originals"))
            self.assertEqual(stored, {ref["sha256"]: ref["size"] for ref in refs})
            self.assertEqual(sum(stored.values()), 128 * MIB)
            edges = set(db.execute("SELECT revision,digest FROM version_originals"))
            self.assertEqual(edges, {
                (rev, file["sha256"]) for rev, data in enumerate(versions, start=1)
                for row in data["items"] for file in row["files"]
            })
            pending = {key for key, in db.execute("SELECT digest FROM incoming_parts")}
            self.assertEqual(pending, set(staged))

    def test_capacity(self):
        times = {}
        start = monotonic()

        def checkpoint(label):
            nonlocal start
            now = monotonic()
            times[label] = round(now - start, 2)
            start = now

        with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as restored:
            with Server(root) as self.server:
                one, manifest = self.stage(0, "A")
                first = payload([one])
                self.assertEqual(self.request(dict(first, originals=manifest))["revision"], 1)
                two, manifest = self.stage(1, "B")
                self.assertNotEqual(one["sha256"], two["sha256"])
                full = payload([one, two], 1)
                items = full["data"]["items"]
                items.append(dict(items[0], id="duplicate", files=[dict(one, name="copy.txt")]))
                self.assertEqual(self.request(dict(full, originals=manifest))["revision"], 2)
                # A metadata-only edit at capacity must reuse the two originals.
                edit = deepcopy(full)
                edit["revision"] = 2
                edit["data"]["items"][0]["title"] = "编辑后"
                self.assertEqual(self.request(edit)["revision"], 3)
                versions = [v["data"] for v in (first, full, edit)]
                self.verify(versions, [one, two], [])
                checkpoint("uploadAndCommit")

                extra, manifest = self.stage(3, "C", 1)
                pending = manifest[extra["sha256"]]
                over = deepcopy(edit)
                over["revision"] = 3
                over["data"]["items"][0]["files"].append(extra)
                result = self.request(dict(over, originals=manifest), status=422)
                self.assertEqual(result["detail"], "invalid_original")
                self.verify(versions, [one, two], pending)
                self.assertEqual(self.parts(3, "missingBlocks", hashes=pending)["missing"], [])
                self.assertEqual(self.parts(3, "checkFiles", hashes=[extra["sha256"]])["missing"],
                                 [extra["sha256"]])
                self.parts(3, "readFile", 404, file=extra["sha256"])
                self.parts(1, "readFile", 404, file=two["sha256"])
                checkpoint("rejectOneExtraByte")

                # Read the full historical version, not just the current head.
                for ref in (one, two):
                    self.download(2, ref)
                checkpoint("readHistory")
                copy = Path(restored) / "workspace.db"
                self.assertEqual(copy_workspace(self.server.path, copy), 3)
                self.assertEqual(verify_backup(copy), 3)
                checkpoint("copyAndVerify")

            with Server(root) as self.server:
                self.verify(versions, [one, two], pending)
                # Age only our disposable rejected block. The next request runs
                # the ordinary 24-hour purge. No system clock changes.
                with closing(sqlite3.connect(self.server.path)) as db, db:
                    db.execute("UPDATE incoming_parts SET received=0 WHERE digest=?", (pending[0],))
                self.assertEqual(self.parts(3, "missingBlocks", hashes=pending)["missing"], pending)
                self.verify(versions, [one, two], [])
                checkpoint("restartAndPurge")

            with Server(restored) as self.server:
                self.verify(versions, [one, two], [])
                for ref in (one, two):
                    self.download(3, ref)
                checkpoint("readRestored")

        print("PASS S04k: two unique 64 MiB originals + duplicate reference, 128 MiB + 1 byte"
              " rejected (422), 3 revisions, history and restore SHA-256 verified")
        print("Elapsed seconds (observations only)", times)


if __name__ == "__main__":
    unittest.main()
