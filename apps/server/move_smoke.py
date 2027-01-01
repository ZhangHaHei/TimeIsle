"""Move a synthetic workspace between two isolated loopback servers."""
import os
from pathlib import Path
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles
from test_workspace import Server
from workspace import create_app


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        source = Server(Path(root) / "source")
        target = Server(Path(root) / "target")
        source.api.mount("/", StaticFiles(directory="apps/client/dist", html=True))
        target.api = create_app(
            target.path, {"new": target.keys[:2], "occupied": target.keys[2:]}, [source.url]
        )
        with source, target:
            blank = dict(items=[], logs=[], pools=[], dirs=[], dark=False, timer=None)
            status, _ = target.call(
                target.keys[2], dict(space="occupied", revision=0, data=blank)
            )
            if status != 200:
                raise RuntimeError("Could not prepare the occupied fixture")
            env = dict(
                os.environ,
                SMOKE_URL=source.url,
                SMOKE_KEY=source.keys[0],
                MOVE_URL=target.url,
                MOVE_KEY=target.keys[0],
                OCCUPIED_KEY=target.keys[2],
            )
            subprocess.run(["node", "tests/serverMove.mjs"], env=env, check=True, timeout=100)
