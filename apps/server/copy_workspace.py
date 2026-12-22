"""Copy a live SQLite workspace or restore a backup to a fresh path."""
import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import tempfile


def copy_workspace(source: Path, destination: Path):
    if not source.is_file() or destination.exists():
        raise ValueError("Source must exist and destination must be new")
    with tempfile.TemporaryDirectory(dir=destination.parent) as scratch:
        tmp = Path(scratch) / "copy.sqlite"
        with closing(sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            with closing(sqlite3.connect(tmp)) as out:
                db.backup(out)
                # A backup contains committed snapshots only. Rebuild the private
                # copy to omit even free pages from interrupted uploads.
                if out.execute("SELECT 1 FROM sqlite_master WHERE type='table' "
                               "AND name='incoming_parts'").fetchone():
                    with out:
                        out.execute("DELETE FROM incoming_parts")
                    out.execute("VACUUM")
                if out.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("Integrity check failed")
                count = 0
                for (payload,) in out.execute("SELECT payload FROM versions"):
                    value = json.loads(payload)
                    if not isinstance(value, dict) or not {"items", "logs", "timer"} <= value.keys():
                        raise ValueError("Unexpected workspace payload")
                    count += 1
        tmp.chmod(0o600)
        # Publish only after verification. A competing backup must not be overwritten.
        os.link(tmp, destination)
        return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    print("Verified versions:", copy_workspace(args.source, args.destination))
