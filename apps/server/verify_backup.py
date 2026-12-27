"""Restore one archive in a temporary folder without touching live databases."""
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile

from copy_workspace import copy_workspace
from workspace import Snapshot
from originals import verify_archive


def verify_backup(source: Path) -> int:
    if not source.is_file() or source.is_symlink():
        raise ValueError("Expected a regular workspace archive")
    with tempfile.TemporaryDirectory(prefix="timeisle-restore-") as scratch:
        dest = Path(scratch) / "restored.sqlite"
        count = copy_workspace(source, dest)
        with closing(sqlite3.connect(dest, uri=True)) as restored:
            restored.execute("ATTACH DATABASE ? AS original", (source.resolve().as_uri() + "?mode=ro",))
            for table in ("versions", "version_times"):
                if table == "version_times" and not restored.execute(
                    "SELECT 1 FROM original.sqlite_master WHERE type='table' AND name='version_times'"
                ).fetchone():
                    continue
                for a, b in (("main", "original"), ("original", "main")):
                    if restored.execute(
                        f"SELECT * FROM {a}.{table} EXCEPT SELECT * FROM {b}.{table} LIMIT 1"
                    ).fetchone():
                        raise ValueError("Archive and restore differ")
            for (raw,) in restored.execute("SELECT payload FROM main.versions"):
                try:
                    Snapshot.model_validate_json(raw)
                except ValueError:
                    raise ValueError("Incompatible snapshot in restored archive") from None
            verify_archive(restored)
        return count


if __name__ == "__main__":
    import sys
    print("Restored and verified snapshots:", verify_backup(Path(sys.argv[1])))
