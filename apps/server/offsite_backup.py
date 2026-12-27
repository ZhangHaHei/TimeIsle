"""Pull a verified daily snapshot into a private encrypted directory on another host."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import time

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from workspace import Snapshot
from originals import verify_archive

MAGIC = b"TimeIsle-Backup-1\n"
NAME = re.compile(r"daily-[0-9]{8}T[0-9]{12}Z\.tib")
LIMIT = 512 * 1024 * 1024

# The command contains neither user parameters nor credentials. Only consume the
# immutable archives already published by archive_workspace.py, never a live DB.
REMOTE = r"""
set -eu
export LC_ALL=C
cd /var/backups/timeisle
set -- daily-????????T????????????Z.sqlite
for f do :; done
test -f "$f" && test ! -L "$f" || exit 1
printf '%s %s\n' "$f" "$(stat -c %s -- "$f")"
exec cat -- "$f"
"""


def inspect(raw: bytes) -> int:
    if not raw.startswith(b"SQLite format 3\x00"):
        raise ValueError("Not a SQLite archive")
    # A standalone SQLite backup may retain WAL header flags. Deserialization
    # requires rollback mode. Change the in-memory verification copy only.
    if raw[18:20] == b"\x02\x02":
        raw = raw[:18] + b"\x01\x01" + raw[20:]
    with closing(sqlite3.connect(":memory:")) as db:
        db.deserialize(raw)
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("PRAGMA query_only=ON")
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Integrity check failed")
        count = 0
        for owner, revision, payload in db.execute("SELECT owner,revision,payload FROM versions"):
            if not owner or not isinstance(revision, int) or revision < 1:
                raise ValueError("Invalid revision")
            Snapshot.model_validate_json(payload)
            count += 1
        if not count:
            raise ValueError("Empty workspace archive")
        verify_archive(db)
        return count


def decrypt(path: Path, key: bytes) -> bytes:
    if path.is_symlink() or not NAME.fullmatch(path.name) or not path.is_file():
        raise ValueError("Expected a named archive")
    with path.open("rb") as f:
        if f.read(len(MAGIC)) != MAGIC or path.stat().st_size > LIMIT + len(MAGIC) + 28:
            raise ValueError("Invalid archive header or size")
        nonce = f.read(12)
        return AESGCM(key).decrypt(nonce, f.read(), MAGIC + path.name.encode("ascii"))


def receive(stream, candidate: Path, key: bytes, hours: int) -> Path:
    header = re.fullmatch(rb"(daily-[0-9]{8}T[0-9]{12}Z)\.sqlite ([0-9]{1,10})\n",
                          stream.readline(96))
    if not header:
        raise ValueError("Missing archive metadata")
    stem = header[1].decode("ascii")
    stamp = datetime.strptime(stem, "daily-%Y%m%dT%H%M%S%fZ").replace(tzinfo=timezone.utc)
    if not -300 <= time.time() - stamp.timestamp() <= 3600 * hours:
        raise ValueError("Stale or future snapshot")
    remaining = int(header[2])
    if not 0 < remaining <= LIMIT:
        raise ValueError("Unexpected snapshot size")
    path = candidate / (stem + ".tib")
    nonce = os.urandom(12)
    enc = Cipher(algorithms.AES(key), modes.GCM(nonce)).encryptor()
    enc.authenticate_additional_data(MAGIC + path.name.encode("ascii"))
    with path.open("xb") as f:
        f.write(MAGIC + nonce)
        while remaining:
            chunk = stream.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise EOFError("Truncated transfer")
            remaining -= len(chunk)
            f.write(enc.update(chunk))
        if stream.read(1):
            raise ValueError("Trailing data")
        f.write(enc.finalize())
        f.write(enc.tag)
        f.flush()
        os.fsync(f.fileno())
    return path


def publish(candidate: Path, folder: Path, key: bytes, keep: int):
    if keep < 1:
        raise ValueError("Invalid retention")
    raw = decrypt(candidate, key)
    count = inspect(raw)
    destination = folder / candidate.name
    old = sorted(p for p in folder.iterdir()
                 if NAME.fullmatch(p.name) and not p.is_symlink() and p.is_file())
    if old and old[-1].name > destination.name:
        raise ValueError("Refusing older snapshot")
    if destination in old:
        if decrypt(destination, key) != raw:
            raise ValueError("Snapshot changed under same name")
    else:
        # A lost or accidentally replaced key must never evict existing copies.
        if old:
            decrypt(old[-1], key)
        os.link(candidate, destination)
        old.append(destination)
    for obsolete in old[:-keep]:
        obsolete.unlink()
    return destination.name, count


def pull(host: str, folder: Path, key: bytes, keep: int, hours: int):
    if not re.fullmatch(r"(?:[a-zA-Z0-9_][a-zA-Z0-9_-]*@)?[a-zA-Z0-9][a-zA-Z0-9.-]*", host):
        raise ValueError("Invalid SSH destination")
    cmd = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
           "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=15",
           "-o", "ServerAliveCountMax=3", host, REMOTE]
    with tempfile.TemporaryDirectory(dir=folder) as scratch:
        with subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL) as proc:
            try:
                candidate = receive(proc.stdout, Path(scratch), key, hours)
                if proc.wait(timeout=30):
                    raise RuntimeError("SSH transfer failed")
            finally:
                if proc.poll() is None:
                    proc.kill()
        return publish(candidate, folder, key, keep)


def restore(archive: Path, key: bytes, dest: Path | None = None):
    raw = decrypt(archive, key)
    count = inspect(raw)
    if dest is not None:
        if dest.exists() or dest.is_symlink() or any(
            Path(str(dest) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")
        ):
            raise FileExistsError("Destination must be new")
        with tempfile.TemporaryDirectory(dir=dest.parent) as scratch:
            tmp = Path(scratch) / "restored.sqlite"
            with tmp.open("xb") as f:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
            tmp.chmod(0o600)
            if tmp.read_bytes() != raw:
                raise ValueError("Restored database mismatch")
            os.link(tmp, dest)
    return archive.name, count


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    modes = cli.add_subparsers(dest="action", required=True)
    job = modes.add_parser("pull")
    job.add_argument("--host", required=True)
    job.add_argument("--folder", type=Path, required=True)
    job.add_argument("--keep", type=int, default=14)
    job.add_argument("--max-age-hours", type=int, default=36)
    for mode in ("verify", "restore"):
        action = modes.add_parser(mode)
        action.add_argument("--archive", required=True, type=Path)
        if mode == "restore":
            action.add_argument("--dest", required=True, type=Path)
    args = cli.parse_args()
    result = {"ok": False}
    try:
        key = sys.stdin.buffer.read(33)
        if len(key) != 32:
            raise ValueError("Expected 32 binary bytes on stdin")
        if args.action == "pull":
            archive, count = pull(args.host, args.folder, key, args.keep, args.max_age_hours)
        else:
            archive, count = restore(args.archive, key, getattr(args, "dest", None))
        result.update(ok=True, archive=archive, versions=count)
    except Exception as exc:
        result["error"] = type(exc).__name__
    result["checkedAt"] = int(time.time())
    if args.action == "pull":
        try:
            with tempfile.TemporaryDirectory(dir=args.folder) as scratch:
                report = Path(scratch) / "status.json"
                report.write_text(json.dumps(result), encoding="utf-8")
                report.replace(args.folder / "status.json")
        except OSError:
            result.update(ok=False, error="StatusWriteError")
    print(json.dumps(result))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
