"""S04l: exercise the built web client with 128 MiB of synthetic originals."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles

from originals import BLOCK, verify_archive
from test_workspace import Server


def fixture(root, letter):
    # One distinct payload per block. No duplicate-block shortcuts on the wire.
    path = root / f"capacity-{letter}.txt"
    size = 64 * 1024 * 1024
    sha = hashlib.sha256()
    with path.open("wb") as stream:
        for offset in range(0, size, BLOCK):
            data = f"{letter}{offset:08d}\n".encode().ljust(min(BLOCK, size - offset), letter.encode())
            stream.write(data)
            sha.update(data)
    return dict(name=path.name, size=size, sha256=sha.hexdigest())


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        files = [fixture(root, letter) for letter in "AB"]
        # Freeze the static build so a concurrent rebuild can't mix revisions.
        dist = shutil.copytree("apps/client/dist", root / "static")
        with Server(folder) as server:
            server.api.mount("/", StaticFiles(directory=dist, html=True))
            env = dict(os.environ, SMOKE_URL=server.url, SMOKE_KEY=server.keys[0],
                       OTHER_KEY=server.keys[1])
            subprocess.run(["node", "tests/clientCapacity.mjs", folder, json.dumps(files)],
                           env=env, check=True, timeout=300)
        with closing(sqlite3.connect(server.path)) as db:
            verify_archive(db)
            if dict(db.execute("SELECT digest,length(body) FROM originals")) != {
                ref["sha256"]: ref["size"] for ref in files
            }:
                raise AssertionError("Unexpected original inventory")
            if db.execute("SELECT revision FROM versions").fetchall() != [(1,)]:
                raise AssertionError("Unexpected extra versions")
            if db.execute("SELECT count(*) FROM incoming_parts").fetchone() != (0,):
                raise AssertionError("Uncommitted parts remain")
    print("PASS S04l server: two verified originals, one version, no staged parts")
