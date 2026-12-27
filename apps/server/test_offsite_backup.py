"""Offline drills. No network, real databases, keys or production configuration."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from archive_workspace import archive
from verify_backup import verify_backup

AVAILABLE = importlib.util.find_spec("cryptography") and hasattr(sqlite3.Connection, "deserialize")
if AVAILABLE:
    import offsite_backup as offsite
    from cryptography.exceptions import InvalidTag


@unittest.skipUnless(AVAILABLE, "Optional offsite backup dependencies unavailable")
class OffsiteTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.folder = self.root / "vault"
        self.folder.mkdir()
        self.key = os.urandom(32)
        dbfile = self.root / "source.sqlite"
        with closing(sqlite3.connect(dbfile)) as db, db:
            db.execute("CREATE TABLE versions(owner,revision,payload)")
            db.execute("CREATE TABLE version_times(owner,revision,saved_at)")
            for i in (1, 2):
                data = dict(items=[], logs=[], timer=None, dark=False,
                            pools=["private-offsite-fixture"], dirs=[str(i)])
                db.execute("INSERT INTO versions VALUES ('one',?,?)", (i, json.dumps(data)))
                db.execute("INSERT INTO version_times VALUES ('one',?,?)", (i, i * 1000))
        self.assertEqual(archive(dbfile, self.root), 2)
        self.original = next(self.root.glob("daily-*.sqlite"))
        self.data = self.original.read_bytes()
        self.stamp = datetime.now(timezone.utc) - timedelta(minutes=5)

    def packet(self, seconds=0, data=None):
        stamp = self.stamp + timedelta(seconds=seconds)
        name = stamp.strftime("daily-%Y%m%dT%H%M%S%fZ.sqlite")
        raw = self.data if data is None else data
        return f"{name} {len(raw)}\n".encode() + raw

    def ingest(self, seconds=0, packet=None, key=None, keep=2):
        if key is None:
            key = self.key
        with tempfile.TemporaryDirectory(dir=self.folder) as scratch:
            stream = io.BytesIO(packet or self.packet(seconds))
            encrypted = offsite.receive(stream, Path(scratch), key, 36)
            self.assertNotIn(b"private-offsite-fixture", encrypted.read_bytes())
            name, count = offsite.publish(encrypted, self.folder, key, keep)
            self.assertEqual(count, 2)
            return self.folder / name

    def test_portable_recovery_kit_no_windows_login(self):
        import recovery_kit as kit

        archive = self.ingest()
        dest = self.root / "fresh.sqlite"
        portable = self.root / "offline.tik"
        secret = "only a temporary exercise password"
        output = io.StringIO()

        def run(action, value=secret, extra=None):
            argv = ["kit", action, "--kit", str(portable), "--archive", str(archive)]
            if action == "restore":
                argv.extend(["--dest", str(dest)])
            with patch.object(sys, "argv", argv), patch.object(sys, "stdout", output), \
                    patch.object(sys.stdin, "isatty", return_value=True), \
                    patch.object(kit, "getpass", side_effect=[value, extra or value]):
                return kit.main()

        with patch.dict(os.environ, USERPROFILE=str(self.root)), \
                patch.object(kit, "windows_key", return_value=self.key) as local:
            self.assertEqual(run("export", "short"), 1)
            self.assertEqual(run("export", extra="different"), 1)
            local.assert_not_called()
            self.assertFalse(portable.exists())
            self.assertEqual(run("export"), 0)
            local.assert_called_once()
            content = portable.read_bytes()
            self.assertNotIn(self.key, content)
            self.assertNotIn(secret.encode(), content)
            self.assertEqual(run("export"), 1)
            self.assertEqual(portable.read_bytes(), content)
        with patch.object(kit, "windows_key", side_effect=AssertionError) as local:
            self.assertEqual(run("verify"), 0)
            self.assertEqual(run("restore", secret + "wrong"), 1)
            self.assertFalse(dest.exists())
            portable.write_bytes(content[:-16])
            self.assertEqual(run("restore"), 1)
            self.assertFalse(dest.exists())
            portable.write_bytes(content)
            self.assertEqual(run("restore"), 0)
            self.assertEqual(run("restore"), 1)
            self.assertEqual(dest.read_bytes(), self.data)
            local.assert_not_called()
        self.assertNotIn(secret, output.getvalue())
        self.assertNotIn(self.key.hex(), output.getvalue())

    def test_recovery_kit_refuses_redirects_and_wrong_archive(self):
        import recovery_kit as kit
        with patch.object(sys.stdin, "isatty", return_value=False), \
                patch.object(kit, "getpass") as prompt:
            with self.assertRaises(RuntimeError):
                kit.password_prompt()
            prompt.assert_not_called()
        path = self.root / "offline.tik"
        with self.assertRaises(InvalidTag):
            kit.create_kit(path, self.ingest(), os.urandom(32), os.urandom(32))
        self.assertFalse(path.exists())

    @unittest.skipUnless(sys.platform == "win32" and importlib.util.find_spec("win32crypt"),
                         "Windows recovery requires pywin32")
    def test_windows_restored_workspace_serves_with_fresh_credentials(self):
        # A synthetic vault, a new database directory and two sets of random
        # fixture credentials. Never use the interactive user's actual vault.
        import win32crypt
        from test_workspace import Server

        script = Path(__file__).with_name("windows_backup.py")

        def run(*args):
            return subprocess.run(
                [sys.executable, "-E", "-s", "-B", str(script), *map(str, args),
                 "--folder", str(self.folder)],
                capture_output=True, check=False, timeout=30,
            )

        self.assertEqual(run("init").returncode, 0)
        protected = (self.folder / "key.dpapi").read_bytes()
        _, key = win32crypt.CryptUnprotectData(protected, None, None, None, 1)
        self.assertEqual(len(key), 32)
        self.assertEqual(run("init").returncode, 1)
        self.assertEqual((self.folder / "key.dpapi").read_bytes(), protected)
        encrypted = self.ingest(key=key)
        self.assertEqual(run("verify", "--archive", encrypted).returncode, 0)
        clean = self.root / "replacement"
        clean.mkdir()
        restored = clean / "workspace.db"
        args = ("restore", "--archive", encrypted, "--dest", restored)
        self.assertEqual(run(*args).returncode, 0)
        self.assertEqual(run(*args).returncode, 1)
        self.assertEqual(restored.read_bytes(), self.data)
        with Server(clean) as server:
            code, head = server.call(server.keys[0])
            self.assertEqual(code, 200)
            self.assertEqual(head["revision"], 2)
            self.assertEqual(head["data"]["dirs"], ["2"])
            head["data"]["dirs"].append("post-restore")
            code, updated = server.call(server.keys[1], head)
            self.assertEqual(code, 200)
            self.assertEqual(updated["revision"], 3)
            previous_login = server.keys[0]
        with Server(clean) as restarted:
            self.assertEqual(restarted.call(previous_login)[0], 401)
            self.assertEqual(restarted.call(restarted.keys[0]), (200, updated))

    @unittest.skipUnless(shutil.which("sh"), "Remote shell fixture requires sh")
    def test_remote_script_only_returns_latest_archive(self):
        self.assertGreater(self.original.stat().st_size, 0)
        (self.root / "daily-19990101T000000000000Z.sqlite").write_bytes(b"old")
        script = offsite.REMOTE.replace("/var/backups/timeisle", ".")
        result = subprocess.run(["sh", "-c", script], cwd=self.root, capture_output=True, check=True)
        self.assertEqual(result.stdout, f"{self.original.name} {len(self.data)}\n".encode() + self.data)

    def test_restore_rejects_leftover_sqlite_sidecars(self):
        backup = self.ingest()
        dest = self.root / "already-used.sqlite"
        for suffix in ("-wal", "-shm", "-journal"):
            sidecar = Path(str(dest) + suffix)
            sidecar.write_bytes(b"existing")
            with self.assertRaises(FileExistsError):
                offsite.restore(backup, self.key, dest)
            self.assertFalse(dest.exists())
            self.assertEqual(sidecar.read_bytes(), b"existing")
            sidecar.unlink()

    def test_isolated_restore_and_no_overwrite(self):
        backup = self.ingest()
        original_ciphertext = backup.read_bytes()
        self.assertEqual(self.ingest().read_bytes(), original_ciphertext)
        dest = self.root / "isolated.sqlite"
        self.assertEqual(offsite.restore(backup, self.key), (backup.name, 2))
        self.assertFalse(dest.exists())
        self.assertEqual(offsite.restore(backup, self.key, dest), (backup.name, 2))
        self.assertEqual(dest.read_bytes(), self.data)
        self.assertEqual(verify_backup(dest), 2)
        with self.assertRaises(FileExistsError):
            offsite.restore(backup, self.key, dest)
        self.assertEqual(dest.read_bytes(), self.data)

    def test_encrypted_backup_keeps_independent_historical_original(self):
        import originals
        from test_file_parts import payload

        raw = b"%PDF-1.7\n" + bytes(range(256)) * 1024
        key = hashlib.sha256(raw).hexdigest()
        ref = dict(name="旧版原件.pdf", size=len(raw), sha256=key)
        with closing(sqlite3.connect(self.original)) as db, db:
            originals.init(db)
            data = payload([ref])["data"]
            db.execute("UPDATE versions SET payload=? WHERE revision=1", (json.dumps(data),))
            db.execute("INSERT INTO originals VALUES('one',?,?)", (key, raw))
            db.execute("INSERT INTO version_originals VALUES('one',1,?)", (key,))
        backup = self.ingest(packet=self.packet(data=self.original.read_bytes()))
        dest = self.root / "originals.sqlite"
        self.assertEqual(offsite.restore(backup, self.key, dest), (backup.name, 2))
        self.assertEqual(verify_backup(dest), 2)
        with closing(sqlite3.connect(dest)) as db:
            self.assertEqual(db.execute("SELECT digest,body FROM originals").fetchone(), (key, raw))

    def test_encrypted_backup_preserves_attachment_history(self):
        from test_file_parts import file, payload

        attachment = file("课程.pdf", b"%PDF-1.7\n" + bytes(range(256)) * 1000)
        data = payload([attachment])["data"]
        with closing(sqlite3.connect(self.original)) as db, db:
            db.execute("UPDATE versions SET payload=? WHERE revision=1", (json.dumps(data),))
        backup = self.ingest(packet=self.packet(data=self.original.read_bytes()))
        dest = self.root / "files.sqlite"
        self.assertEqual(offsite.restore(backup, self.key, dest), (backup.name, 2))
        self.assertEqual(verify_backup(dest), 2)
        with closing(sqlite3.connect(dest)) as db:
            raw = db.execute("SELECT payload FROM versions WHERE revision=1").fetchone()[0]
            self.assertEqual(json.loads(raw), data)

    def test_wrong_key_or_damaged_snapshot_never_writes_plaintext(self):
        backup = self.ingest()
        dest = self.root / "never.sqlite"
        with self.assertRaises(InvalidTag):
            offsite.restore(backup, os.urandom(32), dest)
        raw = bytearray(backup.read_bytes())
        raw[-80] ^= 1
        backup.write_bytes(raw)
        with self.assertRaises(InvalidTag):
            offsite.restore(backup, self.key, dest)
        self.assertFalse(dest.exists())

    def test_failed_or_stale_transfer_does_not_rotate(self):
        kept = self.ingest()
        for packet in (self.packet(5)[:-1], self.packet(5) + b"\n", self.packet(-48 * 3600),
                       self.packet(4, b"not a workspace"), self.packet(-40), b"../../invalid\n"):
            with self.subTest(packet_length=len(packet)):
                with self.assertRaises((EOFError, ValueError)):
                    self.ingest(packet=packet, keep=1)
                self.assertEqual(list(self.folder.iterdir()), [kept])
        with self.assertRaises(InvalidTag):
            self.ingest(seconds=5, key=os.urandom(32), keep=1)
        self.assertEqual(list(self.folder.iterdir()), [kept])
        unrelated = self.folder / "notes.tib"
        unrelated.write_bytes(b"preserve")
        two, three = self.ingest(1), self.ingest(2)
        self.assertCountEqual(self.folder.iterdir(), [unrelated, two, three])

    def test_rejects_invalid_model_even_when_sqlite_is_valid(self):
        with closing(sqlite3.connect(self.original)) as db, db:
            db.execute("UPDATE versions SET payload = '{}'")
        with self.assertRaises(ValueError):
            self.ingest(packet=self.packet(1, self.original.read_bytes()))
        self.assertFalse(list(self.folder.iterdir()))

    def test_pull_cli_status_and_transport_failure(self):
        argv = ["offsite_backup.py", "pull", "--host", "test.invalid", "--folder", str(self.folder)]
        for rc in (3, 0):
            with patch.object(sys, "argv", argv), patch.object(sys, "stdin") as incoming, \
                    patch.object(sys, "stdout", new_callable=io.StringIO) as stdout, \
                    patch("offsite_backup.subprocess.Popen") as ssh:
                incoming.buffer = io.BytesIO(self.key)
                child = ssh.return_value.__enter__.return_value
                child.stdout = io.BytesIO(self.packet())
                child.wait.return_value = rc
                self.assertEqual(offsite.main(), int(bool(rc)))
                report = json.loads((self.folder / "status.json").read_text())
                self.assertEqual(report["ok"], rc == 0)
                self.assertEqual(json.loads(stdout.getvalue()), report)
                self.assertNotIn("private-offsite-fixture", stdout.getvalue())
                self.assertEqual(len(list(self.folder.glob("*.tib"))), int(rc == 0))
        backup = next(self.folder.glob("*.tib"))
        script = Path(__file__).with_name("offsite_backup.py")
        verify = [sys.executable, "-B", str(script), "verify", "--archive", str(backup)]
        result = subprocess.run(verify, input=self.key, capture_output=True, check=True)
        self.assertEqual(json.loads(result.stdout)["versions"], 2)
        result = subprocess.run(verify, input=b"too short", capture_output=True)
        self.assertEqual(result.returncode, 1)
        self.assertFalse(json.loads(result.stdout)["ok"])


if __name__ == "__main__":
    unittest.main()
