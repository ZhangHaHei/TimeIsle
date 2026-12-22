"""Keep the last 14 verified scheduled snapshots in a dedicated directory."""
from datetime import datetime, timezone
from pathlib import Path
import re

from copy_workspace import copy_workspace
from verify_backup import verify_backup


def archive(source: Path, folder: Path):
    name = datetime.now(timezone.utc).strftime("daily-%Y%m%dT%H%M%S%fZ.sqlite")
    count = copy_workspace(source, folder / name)
    if verify_backup(folder / name) != count:
        raise ValueError('Restored version count mismatch')
    backups = sorted(
        path for path in folder.iterdir()
        if re.fullmatch(r"daily-[0-9]{8}T[0-9]{12}Z\.sqlite", path.name)
        and not path.is_symlink() and path.is_file()
    )
    for old in backups[:-14]:
        old.unlink()
    return count


if __name__ == "__main__":
    print("Verified versions:", archive(
        Path("/var/lib/timeisle/workspace.sqlite"), Path("/var/backups/timeisle")
    ))
