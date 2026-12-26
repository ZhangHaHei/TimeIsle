"""Windows user-scoped scheduled pull. Only the DPAPI-protected key is stored."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["init", "pull", "verify", "restore"])
    parser.add_argument("--host")
    parser.add_argument("--archive", type=Path)
    parser.add_argument("--dest", type=Path)
    parser.add_argument("--folder", type=Path, default=Path(os.environ["USERPROFILE"]) / "TimeIsleBackups")
    args = parser.parse_args()
    root = args.folder.resolve()
    root.mkdir(exist_ok=True)
    key_path = root / "key.dpapi"
    try:
        import win32crypt
        if args.operation == "init":
            if key_path.exists() or any(root.glob("*.tib")):
                raise FileExistsError("Existing store, refusing to replace its key")
            protected = win32crypt.CryptProtectData(secrets.token_bytes(32), "TimeIsle", None, None, None, 1)
            with key_path.open("xb") as out:
                out.write(protected)
                out.flush()
                os.fsync(out.fileno())
            return 0
        _, key = win32crypt.CryptUnprotectData(key_path.read_bytes(), None, None, None, 1)
        if len(key) != 32:
            raise ValueError("Key length")
        cmd = [sys.executable, "-E", "-s", "-B", str(Path(__file__).with_name("offsite_backup.py")), args.operation]
        if args.operation == "pull":
            if not args.host:
                parser.error("Missing --host")
            cmd.extend(["--host", args.host, "--folder", str(root), "--keep", "14"])
        else:
            if not args.archive:
                parser.error("Missing --archive")
            cmd.extend(["--archive", str(args.archive.resolve())])
            if args.operation == "restore":
                if not args.dest:
                    parser.error("Missing --dest")
                cmd.extend(["--dest", str(args.dest.resolve())])
        result = subprocess.run(cmd, input=key, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                creationflags=subprocess.CREATE_NO_WINDOW, timeout=600)
        report = json.loads(result.stdout)
        print(json.dumps(report))
        return result.returncode
    except Exception as exc:
        report = json.dumps(dict(ok=False, checkedAt=int(time.time()), error=type(exc).__name__))
        print(report)
        if args.operation == "pull":
            with tempfile.TemporaryDirectory(dir=root) as scratch:
                tmp = Path(scratch) / "status.json"
                tmp.write_text(report, encoding="utf-8")
                tmp.replace(root / "status.json")
        return 1


if __name__ == "__main__":
    sys.exit(main())
