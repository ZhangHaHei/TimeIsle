"""Temporary receipts and simulated notifications only. No task or GUI access."""
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import windows_backup_alert as alert


class MonitorTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name)
        self.folder = self.root / "vault"
        self.folder.mkdir()
        self.status = self.folder / "status.json"
        self.state = self.root / "monitor" / "state.json"
        self.now = 1_811_111_111
        notifier = patch.object(alert, "notify")
        self.send = notifier.start()
        self.addCleanup(notifier.stop)

    def receipt(self, checked=None, stamp=None):
        checked = checked if checked is not None else self.now
        stamp = stamp if stamp is not None else checked - 120
        name = datetime.fromtimestamp(stamp, timezone.utc).strftime("daily-%Y%m%dT%H%M%S%fZ.tib")
        self.status.write_text(json.dumps(dict(ok=True, checkedAt=checked, versions=3, archive=name)))
        archive = self.folder / name
        archive.write_bytes(b"x" * 1024)
        return archive

    def fail(self):
        self.status.write_text(json.dumps(dict(ok=False, checkedAt=self.now, error="private detail")))

    def check(self, reason):
        result = alert.monitor(self.folder, self.now, None)
        self.assertEqual(result["reason"], reason)
        self.assertFalse(self.state.exists())
        self.send.assert_not_called()

    def test_read_only_and_missing_or_bad_receipts(self):
        self.check("missing")
        for text in ("[]", "not json", '{"checkedAt":true,"ok":true}', "!" * 4097,
                     json.dumps(dict(ok=True, checkedAt=self.now, versions=1, archive="../archive.tib"))):
            self.status.write_text(text)
            self.check("invalid")
        self.receipt(self.now + 301)
        self.check("invalid")
        self.receipt(stamp=self.now + 301)
        self.check("invalid")
        self.receipt()
        self.check("ok")

    def test_failure_and_age_are_independent(self):
        self.fail()
        self.check("failed")
        self.receipt(self.now - alert.MAX_AGE - 1)
        self.check("stale")
        self.receipt(stamp=self.now - alert.MAX_AGE - 1)
        self.check("old_snapshot")
        self.receipt(stamp=self.now - alert.MAX_AGE)
        self.check("ok")

    def test_missing_or_truncated_archive(self):
        archive = self.receipt()
        archive.write_bytes(b"")
        self.check("lost")
        archive.unlink()
        self.check("lost")

    def test_only_one_notice_per_day_and_recovery_rearms(self):
        self.fail()
        alert.monitor(self.folder, self.now, self.state)
        self.send.assert_called_once_with("failed")
        self.assertNotIn("private detail", self.state.read_text())
        self.status.unlink()
        alert.monitor(self.folder, self.now + alert.COOLDOWN - 1, self.state)
        self.send.assert_called_once()
        alert.monitor(self.folder, self.now + alert.COOLDOWN, self.state)
        self.assertEqual(self.send.call_count, 2)
        now = self.now + alert.COOLDOWN + 60
        self.receipt(now)
        self.assertEqual(alert.monitor(self.folder, now, self.state)["notifiedAt"], 0)
        self.fail()
        alert.monitor(self.folder, now + 1, self.state)
        self.assertEqual(self.send.call_count, 3)

    def test_failed_delivery_is_retried(self):
        self.fail()
        self.send.side_effect = OSError("mock failure")
        with self.assertRaises(OSError):
            alert.monitor(self.folder, self.now, self.state)
        self.assertFalse(self.state.exists())
        self.send.side_effect = None
        alert.monitor(self.folder, self.now + 1, self.state)
        self.assertEqual(self.send.call_count, 2)

    def test_scheduler_failure_overrides_success_receipt(self):
        self.receipt()
        for reason in ("task_error", "disabled"):
            with patch.object(alert, "task_health", return_value=reason):
                result = alert.monitor(self.folder, self.now, None, True)
                self.assertEqual(result["reason"], reason)
        with patch.object(alert, "task_health", side_effect=OSError):
            self.assertEqual(alert.monitor(self.folder, self.now, None, True)["reason"], "unknown")
        self.send.assert_not_called()

    def test_scheduler_uses_profile_directory_and_separate_monitor_state(self):
        with patch.dict(os.environ, {"USERPROFILE": str(self.root),
                                    "LOCALAPPDATA": str(self.root / "other")}), \
                patch.object(sys, "argv", ["check", "--notify"]), \
                patch.object(sys, "stdout", new_callable=io.StringIO):
            self.assertEqual(alert.main(), 1)
            self.send.assert_called_once_with("missing")
            report = self.root / "TimeIsleBackupAlert" / "state.json"
            self.assertEqual(json.loads(report.read_text())["reason"], "missing")
            self.assertFalse((self.root / "TimeIsleBackups").exists())
            self.assertFalse((self.root / "other").exists())

    def test_drill_does_not_access_real_status_or_task(self):
        with patch.object(sys, "argv", ["check", "--test-notification"]), \
                patch.object(sys, "stdout", new_callable=io.StringIO), \
                patch.object(alert, "monitor") as monitor:
            self.assertEqual(alert.main(), 0)
            self.send.assert_called_once_with("test")
            monitor.assert_not_called()


if __name__ == "__main__":
    unittest.main()
