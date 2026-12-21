"""Serve a throwaway instance, then run the actual web clients against it."""
import os
from pathlib import Path
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles
from test_workspace import Server


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as root:
        server = Server(root)
        server.api.mount("/", StaticFiles(directory="apps/client/dist", html=True))
        with server:
            env = dict(
                os.environ, SMOKE_URL=server.url, SMOKE_KEY=server.keys[0], OTHER_KEY=server.keys[1]
            )
            subprocess.run(["node", "tests/transfer.mjs"], env=env, check=True, timeout=100)
            if os.environ.get("TEST_WINDOWS") == "1":
                subprocess.run(["node", "tests/desktop.mjs"], env=env, check=True, timeout=100)
