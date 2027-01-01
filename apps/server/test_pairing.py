from concurrent.futures import ThreadPoolExecutor
import json
import sqlite3
from contextlib import closing
import tempfile
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

from test_workspace import Server
from workspace import create_app


def call(s, action, token="", **body):
    req = Request(
        s.url + "/api/v1/devices/" + action,
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        data=json.dumps(body).encode(),
    )
    try:
        with build_opener(ProxyHandler({})).open(req, timeout=5) as r:
            assert r.headers["Cache-Control"] == "no-store"
            return r.status, json.load(r)
    except HTTPError as e:
        return e.code, json.load(e)


class PairingTest(unittest.TestCase):
    def test_pair_approve_restart_revoke(self):
        with tempfile.TemporaryDirectory() as root:
            with Server(root) as s:
                a, b, c = s.keys
                self.assertEqual(call(s, "create")[0], 403)
                ticket = call(s, "create", a)[1]["invite"]
                with ThreadPoolExecutor(2) as pool:
                    attempts = list(
                        pool.map(lambda n: call(s, "claim", label=n, invite=ticket), ["甲", "乙"])
                    )
                self.assertEqual(sorted(r[0] for r in attempts), [200, 410])
                claim = next(value for status, value in attempts if status == 200)
                token = claim["token"]
                self.assertEqual(s.call(token)[0], 401)
                self.assertFalse(call(s, "poll", token)[1]["approved"])
                for other in [b, c]:
                    self.assertEqual(
                        call(s, "approve", other, invite=ticket, code=claim["code"])[0], 403
                    )
                bad = str((int(claim["code"]) + 1) % 1000000).zfill(6)
                self.assertEqual(call(s, "approve", a, invite=ticket, code=bad)[0], 409)
                self.assertEqual(call(s, "approve", a, invite=ticket, code=claim["code"])[0], 200)
                self.assertEqual(call(s, "approve", a, invite=ticket, code=claim["code"])[0], 410)
                self.assertTrue(call(s, "poll", token)[1]["approved"])
                self.assertEqual(call(s, "list", token, overview="1")[0], 403)
                self.assertIsNone(call(s, "list", a, overview="1")[1]["devices"][0]["lastSeen"])
                self.assertEqual(s.call(token)[1]["space"], "one")
                self.assertGreater(call(s, "list", b, overview="1")[1]["devices"][0]["lastSeen"], 0)
                self.assertNotIn("lastSeen", call(s, "list", a)[1]["devices"][0])
                self.assertEqual(call(s, "create", token)[0], 403)
                self.assertEqual(call(s, "list", c)[1]["devices"], [])
                ident = call(s, "list", a)[1]["devices"][0]["id"]
                self.assertEqual(call(s, "revoke", c, id=ident)[0], 404)
                for f in [s.path, s.path.with_name(s.path.name + ".devices.sqlite")]:
                    self.assertNotIn(token.encode(), f.read_bytes())
            server = Server(root)
            server.api = create_app(server.path, {"one": [a, b]}, [])
            with server:
                self.assertEqual(server.call(token)[0], 200)
                self.assertEqual(call(server, "revoke", b, id=ident)[0], 200)
                with closing(sqlite3.connect(str(server.path) + ".devices.sqlite")) as db:
                    self.assertEqual(db.execute("SELECT * FROM activity").fetchall(), [])
                self.assertEqual(server.call(token)[0], 401)
                self.assertEqual(call(server, "poll", token)[0], 410)
                self.assertEqual(server.call(a)[0], 200)

    def test_device_sync_is_scoped_and_independent_of_workspace_requests(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            a, b, c = s.keys
            report = dict(state="pending", pending=4)
            grants = []
            for admin in (a, b, c):
                invite = call(s, "create", admin)[1]["invite"]
                claim = call(s, "claim", invite=invite, label="同名设备")[1]
                token = claim["token"]
                self.assertEqual(call(s, "status", token, **report)[0], 403)
                self.assertEqual(call(s, "approve", admin, invite=invite, code=claim["code"])[0], 200)
                grants.append(token)
            for token in ("", "unknown", a, b, c):
                self.assertEqual(call(s, "status", token, **report)[0], 403)
            for token in grants:
                self.assertEqual(call(s, "list", token, overview="1")[0], 403)
            first, second, foreign = grants
            before = call(s, "list", a, overview="1")[1]
            self.assertEqual([d["sync"] for d in before["devices"]], [None, None])
            start = int(time.time())
            self.assertEqual(call(s, "status", first, **report), (200, {"ok": True}))
            self.assertEqual(call(s, "status", foreign, state="paused", pending=8)[0], 200)
            own = call(s, "list", b, overview="1")[1]
            self.assertEqual(own["overview"], before["overview"])
            self.assertEqual([d["lastSeen"] for d in own["devices"]], [None, None])
            reported, = [d for d in own["devices"] if d["sync"] is not None]
            current = reported["sync"]
            received = current.pop("receivedAt")
            self.assertLessEqual(start, received)
            self.assertLessEqual(received, int(time.time()))
            self.assertEqual(current, dict(**report, stale=False))
            self.assertTrue(all("sync" not in d for d in call(s, "list", a)[1]["devices"]))
            self.assertEqual(call(s, "list", c, overview="1")[1]["devices"][0]["sync"]["pending"], 8)
            self.assertEqual(call(s, "status", second, state="retry", pending=0)[0], 200)
            self.assertEqual(call(s, "status", first, state="synced", pending=0)[0], 200)
            devices = call(s, "list", a, overview="1")[1]["devices"]
            self.assertCountEqual([d["sync"]["state"] for d in devices], ["synced", "retry"])
            self.assertEqual(next(d for d in devices if d["id"] == reported["id"])["sync"]["state"], "synced")

    def test_device_sync_rejects_free_text_other_devices_and_inconsistent_counts(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            admin = s.keys[0]
            invite = call(s, "create", admin)[1]["invite"]
            claim = call(s, "claim", invite=invite, label="测试平板")[1]
            self.assertEqual(call(s, "approve", admin, invite=invite, code=claim["code"])[0], 200)
            token = claim["token"]
            report = dict(state="paused", pending=3)
            self.assertEqual(call(s, "status", token, **report)[0], 200)
            invalid = [
                {}, {"state": "paused"}, {"pending": 0},
                dict(report, id="other"), dict(report, space="two"),
                dict(report, receivedAt=1), dict(report, error="private content"),
                dict(report, state="private content"), dict(report, state=["paused"]),
                dict(report, state="synced"), dict(state="pending", pending=0),
            ] + [dict(report, pending=n) for n in (True, False, None, "2", 0.5, -1, 2**31, 2**70)]
            for payload in invalid:
                status, error = call(s, "status", token, **payload)
                self.assertEqual(status, 400)
                self.assertNotIn("private content", str(error))
            current = call(s, "list", admin, overview="1")[1]["devices"][0]["sync"]
            self.assertEqual(current["state"], "paused")
            self.assertEqual(current["pending"], 3)

    def test_device_sync_age_restart_and_revocation(self):
        with tempfile.TemporaryDirectory() as root:
            with Server(root) as s:
                a, b, _ = s.keys
                invite = call(s, "create", a)[1]["invite"]
                claim = call(s, "claim", invite=invite, label="授权手机")[1]
                token = claim["token"]
                self.assertEqual(call(s, "approve", a, invite=invite, code=claim["code"])[0], 200)
                report = dict(state="synced", pending=0)
                self.assertEqual(call(s, "status", token, **report)[0], 200)
                registry = str(s.path) + ".devices.sqlite"
                with closing(sqlite3.connect(registry)) as db, db:
                    db.execute("UPDATE device_sync SET received=received-300")
            server = Server(root)
            server.api = create_app(server.path, {"one": [a, b]}, [])
            with server:
                device = call(server, "list", b, overview="1")[1]["devices"][0]
                self.assertTrue(device["sync"]["stale"])
                self.assertEqual(call(server, "status", token, **report)[0], 200)
                self.assertFalse(call(server, "list", b, overview="1")[1]["devices"][0]["sync"]["stale"])
            server = Server(root)
            # The issuer was removed. A different administrator still owns the same workspace.
            server.api = create_app(server.path, {"one": [b]}, [])
            with server:
                self.assertEqual(call(server, "status", token, **report)[0], 403)
                self.assertEqual(call(server, "revoke", b, id=device["id"])[0], 200)
            server = Server(root)
            server.api = create_app(server.path, {"one": [a, b]}, [])
            with server:
                self.assertEqual(call(server, "status", token, **report)[0], 403)
                self.assertEqual(call(server, "list", a, overview="1")[1]["devices"], [])
                with closing(sqlite3.connect(registry)) as db:
                    self.assertEqual(db.execute("SELECT * FROM device_sync").fetchall(), [])

    def test_overview(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            a, b, c = s.keys
            self.assertNotIn("overview", call(s, "list", a)[1])
            self.assertEqual(call(s, "list", a, overview="1")[1]["overview"]["revision"], 0)
            items = [
                dict(id=str(n), kind=kind, title="private content", note="", date="", min=0,
                     dir="", pool="", done=n == 1, repeat=False, energy=0, project="",
                     created="", archived=n == 4)
                for n, kind in enumerate(["待办", "待办", "灵感", "收件箱", "收件箱"])
            ]
            data = dict(items=items, logs=[], timer=None, pools=[], dirs=[], dark=False)
            self.assertEqual(s.call(a, dict(space="one", revision=0, data=data))[0], 200)
            summary = call(s, "list", b, overview="1")[1]["overview"]
            self.assertNotIn("private content", str(summary))
            self.assertGreater(summary.pop("updatedAt"), 0)
            self.assertEqual(summary, dict(revision=1, versions=1, inbox=1, ideas=1,
                                           pending=1, logs=0, backup=None))
            self.assertEqual(call(s, "list", c, overview="1")[1]["overview"]["revision"], 0)

    def test_cancel_expiry_reissue(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            a = s.keys[0]
            first = call(s, "create", a)[1]["invite"]
            second = call(s, "create", a)[1]["invite"]
            self.assertEqual(call(s, "claim", label="手机", invite=first)[0], 410)
            self.assertEqual(call(s, "cancel", a, invite=second)[0], 200)
            self.assertEqual(call(s, "claim", label="手机", invite=second)[0], 410)
            third = call(s, "create", a)[1]["invite"]
            with closing(sqlite3.connect(str(s.path) + ".devices.sqlite")) as db, db:
                db.execute("UPDATE invitations SET expires=0")
            self.assertEqual(call(s, "claim", label="手机", invite=third)[0], 410)
