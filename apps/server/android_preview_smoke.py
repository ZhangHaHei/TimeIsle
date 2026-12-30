"""Test a fresh, dedicated Android debug build against a temporary local account."""
import os
import subprocess
import tempfile

from fastapi.staticfiles import StaticFiles
from test_workspace import Server


if __name__ == "__main__":
    adb = os.environ.get("ADB_BIN", "adb")
    serial = os.environ["ANDROID_SERIAL"]
    if not serial or serial.startswith("-"):
        raise ValueError("Specify one Android test device")
    package = "com.zhanghahei.timeisle.sharetest"
    device = [adb, "-s", serial]
    subprocess.run(device + ["shell", "pm", "path", "--user", "0", package],
                   check=True, stdout=subprocess.DEVNULL)
    with tempfile.TemporaryDirectory() as root:
        server = Server(root)
        server.api.mount("/", StaticFiles(directory="apps/client/dist", html=True))
        with server:
            port = "tcp:" + server.url.rsplit(":", 1)[1]
            subprocess.run(device + ["reverse", "--no-rebind", port, port], check=True)
            try:
                env = dict(os.environ, SMOKE_URL=server.url, SMOKE_KEY=server.keys[0],
                           OTHER_KEY=server.keys[1], ADB_BIN=adb)
                subprocess.run(["node", "tests/androidPreview.mjs"], check=True, env=env,
                               timeout=240)
            finally:
                subprocess.run(device + ["reverse", "--remove", port], capture_output=True)
