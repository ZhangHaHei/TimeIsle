"""Inspect the local encrypted backup receipt. No SSH or key access is needed."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time


MAX_AGE = 36 * 3600
COOLDOWN = 24 * 3600
MESSAGES = {
    "missing": "找不到本机备份报告，请检查备份目录和拉取任务。",
    "invalid": "本机备份报告无法核对，请检查系统时间和报告文件。",
    "failed": "上次异地备份未成功，请检查网络和拉取任务。",
    "stale": "超过 36 小时未完成备份检查，请检查拉取任务。",
    "old_snapshot": "服务器快照已超过 36 小时，请检查服务器每日备份。",
    "lost": "报告对应的加密副本缺失或异常，请检查备份目录。",
    "disabled": "备份拉取任务已停用，请检查任务计划程序。",
    "task_error": "备份拉取任务上次运行失败，请检查任务计划程序。",
    "unknown": "找不到备份拉取任务或无法读取其状态，请检查任务计划程序。",
    "test": "这是一条本机演练通知。没有读取或修改你的备份。",
}


def read_report(path: Path):
    if path.is_symlink():
        raise ValueError("Unexpected link")
    with path.open("rb") as stream:
        raw = stream.read(4097)
    if len(raw) > 4096:
        raise ValueError("Unexpected report size")
    result = json.loads(raw)
    if not isinstance(result, dict):
        raise ValueError("Invalid report")
    return result


def evaluate(folder: Path, now: int) -> str:
    try:
        info = read_report(folder / "status.json")
        checked = info.get("checkedAt")
        if type(checked) is not int or checked <= 0 or checked > now + 300:
            return "invalid"
        if info.get("ok") is False:
            return "failed"
        if info.get("ok") is not True or type(info.get("versions")) is not int or info["versions"] <= 0:
            return "invalid"
        name = info.get("archive")
        if not isinstance(name, str) or not re.fullmatch(r"daily-[0-9]{8}T[0-9]{12}Z\.tib", name):
            return "invalid"
        stamp = datetime.strptime(name, "daily-%Y%m%dT%H%M%S%fZ.tib").replace(tzinfo=timezone.utc)
        if stamp.timestamp() > checked + 300:
            return "invalid"
        if now - checked > MAX_AGE:
            return "stale"
        if now - stamp.timestamp() > MAX_AGE:
            return "old_snapshot"
    except FileNotFoundError:
        return "missing"
    except (ValueError, OSError, OverflowError, RecursionError):
        return "invalid"
    archive = folder / name
    try:
        if archive.is_symlink() or not archive.is_file() or archive.stat().st_size < 512:
            return "lost"
    except OSError:
        return "lost"
    return "ok"


def task_health():
    """Read task status only. Do not inspect the command, key or credentials."""
    from win32com.client.dynamic import Dispatch

    scheduler = Dispatch("Schedule.Service")
    scheduler.Connect()
    task = scheduler.GetFolder("\\").GetTask("TimeIsle-EncryptedBackup")
    if not task.Enabled:
        return "disabled"
    # An initial verified pull runs before registration. Ignore "never run".
    if task.State != 4 and task.LastTaskResult not in (0, 0x41303):
        return "task_error"
    return "ok"


def notify(reason: str):
    """A session-local tray balloon with no modal window or network request."""
    import win32con
    import win32gui as gui

    window = gui.CreateWindow("STATIC", "", 0, 0, 0, 0, 0, 0, 0, 0, None)
    title = "时光屿 · 异地备份" if reason != "test" else "时光屿 · 备份通知演练"
    try:
        icon = gui.LoadIcon(0, win32con.IDI_INFORMATION if reason == "test" else win32con.IDI_WARNING)
        gui.Shell_NotifyIcon(gui.NIM_ADD, (window, 1, gui.NIF_ICON | gui.NIF_TIP, 0, icon, title))
        try:
            level = gui.NIIF_INFO if reason == "test" else gui.NIIF_WARNING
            gui.Shell_NotifyIcon(gui.NIM_MODIFY, (
                window, 1, gui.NIF_INFO, 0, icon, title, MESSAGES[reason], 10000, title, level,
            ))
            # Keep the hidden tray icon alive briefly. No interaction required.
            for _ in range(120):
                gui.PumpWaitingMessages()
                time.sleep(0.1)
        finally:
            gui.Shell_NotifyIcon(gui.NIM_DELETE, (window, 1))
    finally:
        gui.DestroyWindow(window)


def monitor(folder: Path, now: int, state: Path | None, check_task=False):
    reason = evaluate(folder, now)
    if check_task and reason == "ok":
        try:
            reason = task_health()
        except Exception:
            reason = "unknown"
    result = dict(checkedAt=now, reason=reason, notifiedAt=0)
    if state is None:
        return result
    try:
        last = read_report(state).get("notifiedAt", 0)
    except (ValueError, OSError, RecursionError):
        last = 0
    if reason != "ok":
        if type(last) is int and last > 0 and 0 <= now - last < COOLDOWN:
            result["notifiedAt"] = last
        else:
            notify(reason)
            result["notifiedAt"] = now
    # Keep independent state outside the vault, including when the vault is gone.
    state.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=state.parent) as tmp:
        new = Path(tmp) / "state.json"
        new.write_text(json.dumps(result), encoding="utf-8")
        new.replace(state)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path)
    parser.add_argument("--check-task", action="store_true")
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument("--notify", action="store_true")
    actions.add_argument("--test-notification", action="store_true")
    options = parser.parse_args()
    try:
        if options.test_notification:
            notify("test")
            print('{"test":true,"submitted":true}')
            return 0
        folder = options.folder or Path(os.environ["USERPROFILE"]) / "TimeIsleBackups"
        state = None
        if options.notify:
            state = Path(os.environ["USERPROFILE"]) / "TimeIsleBackupAlert" / "state.json"
        report = monitor(folder, int(time.time()), state, options.check_task)
        print(json.dumps(report))
        return 0 if report["reason"] == "ok" else 1
    except Exception as exc:
        print(json.dumps({"monitorError": type(exc).__name__}))
        return 2


if __name__ == "__main__":
    sys.exit(main())
