"""Keep the last 14 verified scheduled snapshots in a dedicated directory."""
from datetime import datetime, timezone
from pathlib import Path
import json
import os
import re
import tempfile
import time

from copy_workspace import copy_workspace
from verify_backup import verify_backup


def archive(source: Path, folder: Path):
    name = datetime.now(timezone.utc).strftime("daily-%Y%m%dT%H%M%S%fZ.sqlite")
    # Only a verified snapshot may consume a slot in the 14-file rotation.
    with tempfile.TemporaryDirectory(dir=folder) as scratch:
        candidate = Path(scratch) / name
        count = copy_workspace(source, candidate)
        if verify_backup(candidate) != count:
            raise ValueError("Restored version count mismatch")
        os.link(candidate, folder / name)
    backups = sorted(
        path for path in folder.iterdir()
        if re.fullmatch(r"daily-[0-9]{8}T[0-9]{12}Z\.sqlite", path.name)
        and not path.is_symlink() and path.is_file()
    )
    for old in backups[:-14]:
        old.unlink()
    return count


def scheduled(source: Path, folder: Path, report: Path):
    ok = False
    try:
        count = archive(source, folder)
        ok = True
        return count
    finally:
        # This directory is separate from the private snapshots. Never include
        # workspace identifiers, paths, exception text or database contents.
        tmp = report.with_suffix(".tmp")
        tmp.write_text(json.dumps({"ok": ok, "checkedAt": int(time.time())}), encoding="utf-8")
        tmp.chmod(0o644)
        tmp.replace(report)


if __name__ == "__main__":
    print("Verified versions:", scheduled(
        Path("/var/lib/timeisle/workspace.sqlite"), Path("/var/backups/timeisle"),
        Path("/var/lib/timeisle-backup-status/last.json"),
    ))
