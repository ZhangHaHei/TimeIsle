"""S04m: sync 128 MiB from isolated Chrome to a fresh Windows smoketest app.

Build the frontend once with npm run build. Run from the repository root with
python -B apps/server/windows_capacity_smoke.py. Do not run other Windows builds
at the same time. The standalone smoke:windows command rebuilds its own binary.
"""
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import shutil
import sqlite3
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles

from client_capacity_smoke import fixture
from originals import verify_archive
from test_workspace import Server


def run(root, profile):
    app_id = profile.name
    static = shutil.copytree("apps/client/dist", root / "static")
    config = json.loads(Path("tests/tauri.smoke.json").read_text(encoding="utf-8"))
    config["identifier"] = app_id
    config["build"] = {"beforeBuildCommand": None}
    cfg = root / "capacity.json"
    cfg.write_text(json.dumps(config), encoding="utf-8")
    subprocess.run(
        ["node", "../../node_modules/@tauri-apps/cli/tauri.js", "build", "--debug",
         "--no-bundle", "--config", str(cfg)],
        cwd="apps/client", check=True, timeout=600,
    )

    files = [fixture(root, letter) for letter in "AB"]
    command = ["node", "tests/windowsCapacity.mjs", str(root), json.dumps(files)]
    env = dict(os.environ, WINDOWS_CAPACITY_ID=app_id,
               WEBVIEW2_USER_DATA_FOLDER=str(root / "webview"))
    with Server(root) as server:
        server.api.mount("/", StaticFiles(directory=static, html=True))
        online = dict(env, SMOKE_URL=server.url, SMOKE_KEY=server.keys[0], OTHER_KEY=server.keys[1])
        subprocess.run([*command, "transfer"], env=online, check=True, timeout=330)

    # Restart after the temporary sync server has shut down.
    subprocess.run([*command, "offline"], env=env, check=True, timeout=100)
    with closing(sqlite3.connect(server.path)) as db:
        verify_archive(db)
        if dict(db.execute("SELECT digest,length(body) FROM originals")) != {
            ref["sha256"]: ref["size"] for ref in files
        }:
            raise AssertionError("Unexpected server original inventory")
        if db.execute("SELECT revision FROM versions").fetchall() != [(1,)]:
            raise AssertionError("Unexpected extra versions")
        if db.execute("SELECT count(*) FROM incoming_parts").fetchone() != (0,):
            raise AssertionError("Uncommitted parts remain")


if __name__ == "__main__":
    if os.name != "nt":
        raise SystemExit("S04m requires Windows, WebView2 and Chrome")
    # Use a separate identifier so even a failed test cannot reset an existing
    # database, recovery copy, app lock or credentials. Never reuse a profile.
    app_data = Path(os.environ["APPDATA"]).resolve(strict=True)
    app = app_data / ("com.zhanghahei.timeisle.smoketest.s04m-" + secrets.token_hex(8))
    local = Path(os.environ["LOCALAPPDATA"]) / app.name
    app.mkdir()
    local.mkdir()
    # Windows may virtualize AppData for packaged terminal processes. Capture
    # each fresh directory's real location immediately after creation.
    locations = [p.resolve(strict=True) for p in (app, local)]
    try:
        with tempfile.TemporaryDirectory() as folder:
            run(Path(folder).resolve(), app)
    finally:
        if [p.resolve(strict=True) for p in (app, local)] != locations:
            raise RuntimeError("Refusing to clean up an unexpected profile")
        # Only the SQLite files and empty incoming directory from our own app.
        for suffix in ("", "-wal", "-shm", "-journal"):
            (app / ("timeisle.sqlite3" + suffix)).unlink(missing_ok=True)
        if (app / "incoming").exists():
            (app / "incoming").rmdir()
        app.rmdir()
        local.rmdir()
    print("PASS S04m WebView2 + Chrome: 128 MiB, one version, offline restart, both SHA-256 verified")
