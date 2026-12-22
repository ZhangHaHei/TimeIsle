"""Serve a throwaway instance, then run the actual web clients against it."""
import argparse
import os
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles
from test_workspace import Server


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--images", action="store_true")
    script = "tests/images.mjs" if parser.parse_args().images else "tests/upgrade.mjs"
    with tempfile.TemporaryDirectory() as root:
        server = Server(root)
        server.api.mount("/", StaticFiles(directory="apps/client/dist", html=True))
        with server:
            env = dict(
                os.environ, SMOKE_URL=server.url, SMOKE_KEY=server.keys[0], OTHER_KEY=server.keys[1]
            )
            subprocess.run(["node", script], env=env, check=True, timeout=100)
