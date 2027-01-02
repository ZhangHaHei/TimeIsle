"""Run the workspace API against real HTTP and temporary account databases."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import secrets
import socket
import sqlite3
import tempfile
from threading import Thread
from time import monotonic, sleep
import unittest
from urllib.error import HTTPError
from urllib.request import Request, ProxyHandler, build_opener

import uvicorn

from workspace import create_app
from copy_workspace import copy_workspace
from archive_workspace import archive, scheduled
from workspace import backup_status
import time
from unittest.mock import patch
from verify_backup import verify_backup


class Server:
    def __init__(self, folder):
        self.keys = [secrets.token_urlsafe(32) for _ in range(3)]
        self.path = Path(folder) / "workspace.db"
        self.api = create_app(
            self.path,
            {"one": self.keys[:2], "two": self.keys[2:]},
            ["http://tauri.localhost", "https://tauri.localhost"],
        )
        self.sock = socket.socket()
        self.sock.bind(("127.0.0.1", 0))
        self.url = "http://127.0.0.1:" + str(self.sock.getsockname()[1])

    def __enter__(self):
        self.server = uvicorn.Server(
            uvicorn.Config(self.api, log_level="error", lifespan="off", ws="none", loop="asyncio")
        )
        self.thread = Thread(target=self.server.run, kwargs={"sockets": [self.sock]}, daemon=True)
        self.thread.start()
        deadline = monotonic() + 5
        while not self.server.started:
            if monotonic() > deadline:
                raise RuntimeError("Server failed to start")
            sleep(0.01)
        return self

    def __exit__(self, *args):
        self.server.should_exit = True
        self.thread.join(timeout=5)
        self.sock.close()

    def call(self, key, write=None, suffix="", accept="application/json"):
        req = Request(
            self.url + "/api/v1/workspace" + suffix,
            headers={"Authorization": "Bearer " + key, "Content-Type": "application/json",
                     "Accept": accept},
            method="POST" if suffix == "/parts" else "PUT" if write else "GET",
            data=json.dumps(write).encode() if write else None,
        )
        try:
            with build_opener(ProxyHandler({})).open(req, timeout=4) as r:
                return r.status, json.load(r)
        except HTTPError as error:
            return error.code, json.load(error)


class WorkspaceTest(unittest.TestCase):
    def test_ordered_record_delta_is_revision_scoped_and_history_stays_complete(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            key, other = s.keys[0], s.keys[2]
            def item(name):
                return dict(id=name, kind="笔记", title=name, note="完整正文", date="", min=0,
                            dir="", pool="", done=False, repeat=False, energy=1, project="",
                            created="2026-12-28")
            payload = dict(items=[item("a"), item("b"), item("c")], logs=[], timer=None,
                           dirs=[], pools=[], dark=False)
            self.assertEqual(s.call(key, dict(space="one", revision=0, data=payload))[0], 200)
            private = dict(payload, items=[item("private")])
            self.assertEqual(s.call(other, dict(space="two", revision=0, data=private))[0], 200)
            edit = dict(item("a"), title="已修改")
            body = dict(space="one", revision=1, records="id-v1",
                        data=dict(payload, items=["c", edit, item("d")]))
            for rows in (["private"], ["a", "a"], [edit, "a"], ["missing"], [None]):
                bad = dict(body, data=dict(payload, items=rows))
                self.assertEqual(s.call(key, bad)[0], 422)
            for bad in (dict(body, records="v99"), dict(body, parts="image-v1"),
                        dict(body, data=dict(payload, logs=["a"]))):
                self.assertEqual(s.call(key, bad)[0], 422)
            self.assertEqual(s.call(key, dict(body, space="two"))[0], 409)
            self.assertEqual(s.call(key)[1]["data"], payload)
            result = s.call(key, body)
            expected = dict(payload, items=[item("c"), edit, item("d")])
            self.assertEqual(result, (200, dict(space="one", revision=2, data=expected)))
            self.assertEqual(s.call(key, body)[0], 409)
            self.assertEqual(s.call(key, dict(body, revision=2)), result)
            self.assertEqual(s.call(key, suffix="/history/1")[1]["data"], payload)
            self.assertEqual(s.call(key, suffix="/history/2")[1]["data"], expected)
            self.assertEqual(s.call(other)[1]["data"], private)

    def test_record_download_owner_history_order_and_parts(self):
        import image_parts
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            key, second, other = s.keys
            def item(ident, note):
                return dict(id=ident, kind="笔记", title=ident, note=note, date="", min=0,
                            dir="", pool="", done=False, repeat=False, energy=1, project="",
                            created="2026-12-28")
            row = item("same", "共享编号，独立内容" * 100)
            private = item("same", "空间二的私有正文" * 100)
            attachment = item("file", "data:image/png;base64,YQ==")
            log = dict(id="same", tid="", title="计时", dir="", time=1000, sec=20,
                       note="时间原文", next="", more=False)
            first = dict(items=[row, item("old", "旧行"), attachment], logs=[log],
                         timer=None, dirs=[], pools=[], dark=False)
            next_data = dict(first, items=[item("new", "新行"), attachment, row],
                             logs=[dict(log, id="new-log"), log])
            self.assertEqual(s.call(key, dict(space="one", revision=0, data=first))[0], 200)
            self.assertEqual(s.call(key, dict(space="one", revision=1, data=next_data))[0], 200)
            self.assertEqual(s.call(other, dict(space="two", revision=0,
                                             data=dict(first, items=[private])))[0], 200)
            code, delta = s.call(second, suffix="?recordsFrom=1", accept=image_parts.FILE_MEDIA)
            self.assertEqual(code, 200)
            self.assertEqual((delta["space"], delta["revision"], delta["baseRevision"]), ("one", 2, 1))
            self.assertEqual((delta["parts"], delta["records"]), ("image-v1", "id-v1"))
            self.assertEqual(delta["data"]["items"][0], next_data["items"][0])
            self.assertIsInstance(delta["data"]["items"][1]["note"], list)
            self.assertEqual(delta["data"]["items"][2], "same")
            self.assertEqual(delta["data"]["logs"], [dict(log, id="new-log"), "same"])
            self.assertNotIn("空间二", json.dumps(delta, ensure_ascii=False))
            self.assertRegex(delta["sha256"], r"^[a-f0-9]{64}$")
            for hint in ("", "0", "-1", "x", "3", "9"*80):
                self.assertEqual(s.call(key, suffix="?recordsFrom=" + hint), s.call(key))
            self.assertEqual(s.call("invalid", suffix="?recordsFrom=1")[0], 401)
            self.assertEqual(s.call(other, suffix="?recordsFrom=2"), s.call(other))
            self.assertEqual(s.call(second, suffix="/history/1?recordsFrom=1")[1]["data"], first)
            # The older version is unavailable for this owner even though the
            # other owner's row with the same number and ID is still present.
            for rev in range(2, 11):
                changed = dict(next_data, pools=[str(rev)])
                self.assertEqual(s.call(key, dict(space="one", revision=rev, data=changed))[0], 200)
            self.assertEqual(s.call(second, suffix="?recordsFrom=1"), s.call(second))
            self.assertEqual(s.call(second, suffix="/history/1")[0], 404)
            self.assertEqual(s.call(other, suffix="?recordsFrom=1")[1]["data"]["items"], ["same"])

    def test_timer_race_and_finished_session(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            items = [dict(id=name, kind="待办", title=name, note="", date="", min=15,
                          dir="", pool="", done=False, repeat=False, energy=0, project="",
                          created="2026-12-23") for name in ("a", "b")]
            data = dict(items=items, logs=[], timer=None, pools=[], dirs=[], dark=False)
            a, b = s.keys[:2]
            self.assertEqual(s.call(a, dict(space="one", revision=0, data=data))[0], 200)

            def start(i):
                active = dict(id=items[i]["id"], begin=1000, start=1000, ms=0, spans=[])
                return s.call(s.keys[i], dict(space="one", revision=1, data=dict(data, timer=active)))

            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(start, (0, 1)))
            self.assertEqual(sorted(code for code, _ in results), [200, 409])
            winner = next(head for code, head in results if code == 200)
            self.assertEqual(s.call(b)[1], winner)
            name = winner["data"]["timer"]["id"]
            log = dict(id=f"session-1000-{name}", tid=name, title=name, time=1000,
                       dir="", sec=2, note="结束", next="", more=False)
            winner["data"]["logs"] = [log]
            self.assertEqual(s.call(a, winner)[0], 422)
            winner["data"]["timer"] = None
            self.assertEqual(s.call(a, winner)[0], 200)
            self.assertEqual(s.call(b, winner)[0], 409)
            self.assertEqual(s.call(b)[1]["data"]["logs"], [log])


    def test_tags_round_trip_and_backup(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            a, b, _ = s.keys
            item = dict(id="n", kind="笔记", title="练习", note="", date="", min=0,
                        dir="", pool="", done=False, repeat=False, energy=0, project="",
                        created="2026-12-23")
            data = dict(items=[item], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            for tags in [[""], ["无 效"], ["A", "Ａ"], ["#词"], ["长" * 25], list(map(str, range(13)))]:
                item["tags"] = tags
                self.assertEqual(s.call(a, payload)[0], 422)
            item["tags"] = ["乐器", "PCB"]
            self.assertEqual(s.call(a, payload)[0], 200)
            self.assertEqual(s.call(b)[1]["data"], data)
            self.assertEqual(archive(s.path, s.path.parent), 1)

    def test_backup_report(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            folder = s.path.parent / "backups"
            folder.mkdir()
            report = s.path.parent / "last.json"
            now = int(time.time())
            self.assertIsNone(backup_status(report, now))
            report.write_text("{", encoding="utf-8")
            self.assertIsNone(backup_status(report, now))
            data = dict(items=[], logs=[], timer=None, pools=[], dirs=[], dark=False)
            self.assertEqual(s.call(s.keys[0], dict(space="one", revision=0, data=data))[0], 200)
            self.assertEqual(scheduled(s.path, folder, report), 1)
            status = backup_status(report, int(time.time()))
            self.assertTrue(status["ok"])
            self.assertFalse(status["stale"])
            self.assertTrue(backup_status(report, status["checkedAt"] + 36 * 3600 + 1)["stale"])
            with patch("archive_workspace.verify_backup", return_value=0):
                with self.assertRaises(ValueError):
                    scheduled(s.path, folder, report)
            self.assertEqual(len(list(folder.glob("daily-*.sqlite"))), 1)
            self.assertFalse(backup_status(report, int(time.time()))["ok"])
            self.assertEqual(set(json.loads(report.read_text())), {"ok", "checkedAt"})

    def test_history_is_private_bounded_and_read_only(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            a, b, c = s.keys
            self.assertEqual(s.call("missing", suffix="/history")[0], 401)
            self.assertEqual(s.call("missing", suffix="/history/3")[0], 401)
            for i in range(12):
                data = dict(items=[], logs=[], timer=None, pools=[], dirs=[f"方向{i}"], dark=False)
                self.assertEqual(s.call(a, dict(space="one", revision=i, data=data))[0], 200)
            latest = s.call(b)[1]
            self.assertEqual(s.call(a, latest), (200, latest))
            versions = s.call(b, suffix="/history")[1]["versions"]
            self.assertEqual([v["revision"] for v in versions], list(range(12, 2, -1)))
            self.assertTrue(all(v["savedAt"] > 0 and v["bytes"] > 0 for v in versions))
            self.assertEqual(s.call(c, suffix="/history")[1]["versions"], [])
            self.assertEqual(s.call(c, suffix="/history/3")[0], 404)
            self.assertEqual(s.call(b, suffix="/history/2")[0], 404)
            self.assertEqual(s.call(b, suffix="/history/3")[1]["data"]["dirs"], ["方向2"])
            self.assertEqual(s.call(a)[1], latest)
            db = sqlite3.connect(s.path)
            try:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM version_times").fetchone()[0], 10)
                db.execute("DELETE FROM version_times WHERE revision=3")
                db.commit()
            finally:
                db.close()
            self.assertIsNone(s.call(a, suffix="/history")[1]["versions"][-1]["savedAt"])

    def test_restore_rejects_valid_json_with_invalid_links(self):
        with tempfile.TemporaryDirectory() as root:
            with Server(root) as s:
                data = dict(items=[], logs=[], timer=None, pools=[], dirs=[], dark=False)
                self.assertEqual(200, s.call(s.keys[0], dict(space="one", revision=0, data=data))[0])
                data["timer"] = dict(id="missing", begin=1, start=1, ms=0)
                db = sqlite3.connect(s.path)
                try:
                    db.execute("UPDATE versions SET payload=?", (json.dumps(data),))
                    db.commit()
                finally:
                    db.close()
                with self.assertRaisesRegex(ValueError, "Incompatible snapshot"):
                    verify_backup(s.path)

    def test_scheduled_archive_and_restore(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            with Server(root) as s:
                data = dict(items=[], logs=[], timer=None, pools=[], dirs=["测试方向"], dark=False)
                self.assertEqual(200, s.call(s.keys[0], dict(space="one", revision=0, data=data))[0])
                manual = folder / "manual.sqlite"
                self.assertEqual(copy_workspace(s.path, manual), 1)
                for _ in range(15):
                    self.assertEqual(archive(s.path, folder), 1)
                snapshots = sorted(folder.glob("daily-*.sqlite"))
                self.assertEqual(len(snapshots), 14)
                self.assertEqual(verify_backup(snapshots[-1]), 1)
                self.assertTrue(manual.exists())
                with tempfile.TemporaryDirectory() as restored:
                    copy_workspace(snapshots[-1], Path(restored) / "workspace.db")
                    with Server(restored) as duplicate:
                        self.assertEqual(duplicate.call(duplicate.keys[0])[1]["data"], data)

    def test_compare_and_swap_and_isolation(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as s:
            a, b, c = s.keys
            self.assertEqual(401, s.call("revoked")[0])
            data = dict(items=[], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            self.assertEqual(409, s.call(c, payload)[0])
            self.assertEqual(422, s.call(a, {**payload, "data": {**data, "local": {}}})[0])
            with ThreadPoolExecutor(max_workers=2) as pool:
                outcomes = list(pool.map(lambda k: s.call(k, payload)[0], [a, b]))
            self.assertEqual(sorted(outcomes), [200, 409])
            self.assertEqual(s.call("revoked", suffix="/revision")[0], 401)
            self.assertEqual(s.call(b, suffix="/revision"), (200, {"space": "one", "revision": 1}))
            self.assertEqual(s.call(c, suffix="/revision"), (200, {"space": "two", "revision": 0}))
            saved = s.call(b)[1]
            self.assertEqual(saved["revision"], 1)
            self.assertEqual(s.call(a, saved)[1], saved)
            self.assertIsNone(s.call(c)[1]["data"])
            self.assertEqual(409, s.call(b, payload)[0])

    def test_library_roundtrip(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            resource = dict(id="r", title="教程", kind="资料库", note="批注", date="",
                            min=0, dir="", pool="", done=False, repeat=False, energy=1,
                            project="", created="2026-12-21", reading=True, category="水彩",
                            url="https://example.org/lesson")
            note = dict(id="n", title="练习", kind="笔记", note="## 色卡", date="",
                        min=0, dir="", pool="", done=False, repeat=False, energy=1,
                        project="", created="2026-12-21", links=["r"])
            data = dict(items=[resource, note], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            for entry, field, invalid in [(resource, "url", "file:///x"), (note, "links", ["n"]),
                                          (note, "links", ["r", "r"]), (resource, "reading", 1)]:
                old = entry[field]
                entry[field] = invalid
                self.assertEqual(server.call(server.keys[0], payload)[0], 422)
                entry[field] = old
            self.assertEqual(server.call(server.keys[0], payload)[0], 200)
            self.assertEqual(server.call(server.keys[1])[1]["data"], data)

    def test_direction_growth_roundtrip(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            outcome = dict(id="a", day="2026-02-30", text="首次录制")
            goal = dict(dir="钢琴", target=120, next="第二段", outcomes=[outcome])
            data = dict(items=[], logs=[], timer=None, pools=[], dirs=["钢琴", "木工"],
                        dark=False, growth=[goal, dict(dir="木工", next="", outcomes=[])])
            payload = dict(space="one", revision=0, data=data)
            self.assertEqual(server.call(server.keys[0], payload)[0], 422)
            outcome["day"] = "2026-02-28"
            goal["target"] = 0
            self.assertEqual(server.call(server.keys[0], payload)[0], 422)
            goal["target"] = 120
            self.assertEqual(server.call(server.keys[0], payload)[0], 200)
            self.assertEqual(server.call(server.keys[1])[1]["data"], data)

    def test_devices_and_focus_intervals(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            task = dict(id="t", kind="待办", title="剪片", note="", date="", min=25,
                        dir="剪辑", pool="项目", energy=2, repeat=False, done=False,
                        project="", created="2026-04-30", devices=["手机", "耳机"])
            log = dict(id="l", tid="t", title="剪片", dir="剪辑", note="", next="", more=False,
                       time=1000, sec=2, savedAt=4000, manual=True,
                       spans=[dict(start=1000, end=3000)])
            timer = dict(id="t", begin=5000, start=12000, ms=2000,
                         spans=[dict(start=5000, end=6000), dict(start=8000, end=9000)])
            data = dict(items=[task], logs=[log], timer=timer, pools=["项目"], dirs=["剪辑"], dark=False)
            payload = dict(space="one", revision=0, data=data)
            for entry, field, invalid in [(log, "sec", 3), (timer, "ms", 1999),
                                          (timer, "start", 8000), (task, "devices", ["手机", "手机"])]:
                original = entry[field]
                entry[field] = invalid
                self.assertEqual(server.call(server.keys[0], payload)[0], 422)
                entry[field] = original
            self.assertEqual(server.call(server.keys[0], payload)[0], 200)
            self.assertEqual(server.call(server.keys[1])[1]["data"], data)

    def test_day_and_project_snapshots(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            task = dict(id="task", title="打样", kind="待办", note="", date="2026-12-28",
                        min=15, dir="", pool="", done=False, repeat=False, energy=1,
                        project="p", created="2026-12-21", focused=True)
            project = dict(task, kind="项目", title="机器人", id="p", project="", date="",
                           stage="准备", paused=True, resumeWhen="样品到货", watched=True,
                           nextTask="task", goal="交付", progressMode="amount", amount=2, target=5)
            del project["focused"]
            log = dict(id="1", tid="task", title="打样", dir="", time=1, sec=20, note="",
                       next="", more=True, project="p", projectTitle="机器人")
            payload = dict(space="one", revision=0, data=dict(
                items=[project, task], logs=[log], timer=None, pools=[], dirs=[], dark=False))
            project["amount"] = -1
            self.assertEqual(server.call(server.keys[0], payload)[0], 422)
            project["amount"] = 2
            self.assertEqual(server.call(server.keys[0], payload)[0], 200)
            self.assertEqual(server.call(server.keys[1])[1]["data"], payload["data"])

    def test_recurrence_does_not_corrupt_snapshot(self):
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            item = dict(id="task", title="练琴", kind="待办", note="", date="2026-12-28",
                        min=15, dir="", pool="", done=False, repeat=True, energy=1,
                        project="", created="2026-12-21", cadence="weekly", priority=2,
                        remind="2026-12-28T08:00", steps=[dict(text="复习", done=False)])
            data = dict(items=[item], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            self.assertEqual(server.call(server.keys[0], payload)[0], 422)
            item["repeat"] = False
            self.assertEqual(server.call(server.keys[0], payload)[0], 200)
            self.assertEqual(server.call(server.keys[1])[1]["data"], data)

    def test_advanced_schedule_negotiation_and_validation(self):
        import image_parts
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            device, other, _ = server.keys
            task = dict(id="t", title="练琴", kind="待办", note="", date="2026-12-28",
                        min=15, dir="", pool="", done=False, repeat=False, energy=1, project="",
                        created="2026-12-21", remind="2026-12-28T08:00", cadence="weekdays")
            data = dict(items=[task], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            accept = image_parts.PLAN_MEDIA
            for patch in (dict(cadence="custom", weekdays=[1, 1]), dict(weekdays=[1]),
                          dict(cadence="custom", weekdays=[0, 2]), dict(cadence="interval"),
                          dict(cadence="interval", intervalDays=366), dict(skipped=True, done=True),
                          dict(cycleBase=dict(date="2026-02-30", due="", remind="")),
                          dict(acknowledged=True, snoozedUntil=123)):
                data["items"] = [{**task, **patch}]
                self.assertEqual(server.call(device, payload, accept=accept)[0], 422)
            data["items"] = [
                dict(task, cadence="custom", weekdays=[1, 5], snoozedUntil=1800000000000),
                dict(task, id="previous", skipped=True),
                dict(task, id="next", cadence="interval", intervalDays=3,
                     cycleBase=dict(date="2026-12-27", due="", remind="2026-12-27T08:00")),
            ]
            self.assertEqual(server.call(device, payload, accept=accept)[0], 200)
            self.assertEqual(server.call(other, accept=accept)[1]["data"], data)
            self.assertEqual(server.call(other)[0], 426)
            self.assertEqual(server.call(other, suffix="/history/1")[0], 426)
            payload["revision"] = 1
            data["items"] = []
            self.assertEqual(server.call(other, payload)[0], 426)
            self.assertEqual(server.call(device, accept=accept)[1]["revision"], 1)

    def test_extended_periods_validate_and_protect_old_readers_and_writers(self):
        import image_parts
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            a, b, _ = server.keys
            old = image_parts.PLAN_MEDIA
            accept = old + ", " + image_parts.EXTENDED_PLAN_MEDIA
            task = dict(id="p", title="对账", kind="待办", note="", date="2027-01-31",
                        min=15, dir="", pool="", done=False, repeat=False, energy=1,
                        project="", created="2027-01-02", cadence="monthly")
            data = dict(items=[task], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            for invalid in (dict(cadence="daily", repeatEvery=2), dict(cadence="custom", repeatEvery=2),
                            dict(cadence="interval", intervalDays=3, repeatEvery=3),
                            *(dict(repeatEvery=v) for v in (0, 1, 366, 2.5, "2", None, True))):
                data["items"] = [dict(task, **invalid)]
                self.assertEqual(server.call(a, payload, accept=accept)[0], 422)
            data["items"] = [task]
            self.assertEqual(server.call(a, payload, accept=old)[0], 200)
            payload["revision"] = 1
            data["items"] = [dict(task, repeatEvery=2),
                             dict(task, id="q", cadence="custom", weekdays=[1, 3], repeatEvery=2),
                             dict(task, id="r", cadence="monthEnd"),
                             dict(task, id="s", cadence="lastWeekday", repeatEvery=365)]
            self.assertEqual(server.call(a, payload, accept=old)[0], 426)
            self.assertEqual(server.call(a, payload, accept=accept)[0], 200)
            self.assertEqual(server.call(b, accept=accept)[1]["data"], data)
            self.assertEqual(server.call(b, accept=old)[0], 426)
            self.assertEqual(server.call(b, suffix="/history/2", accept=old)[0], 426)
            self.assertEqual(server.call(b, suffix="/history/1", accept=old)[0], 200)
            payload.update(revision=2, data=dict(data, items=[task]))
            self.assertEqual(server.call(b, payload, accept=old)[0], 426)
            self.assertEqual(server.call(a, accept=accept)[1]["revision"], 2)

    def test_focus_rounds_sync_protection_and_restored_archive(self):
        import image_parts
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            a, b, _ = server.keys
            item = dict(id="read", title="阅读", kind="待办", note="", date="", min=10, dir="", pool="",
                        done=False, repeat=False, energy=1, project="", created="2026-12-21")
            f = dict(mode="pomodoro", base=0, minutes=1, rest=5, round=1)
            t = dict(id="read", begin=1000, start=1000, ms=0, spans=[], focus=f)
            data = dict(items=[item], logs=[], timer=t, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            old = ", ".join([image_parts.PLAN_MEDIA, image_parts.STUDY_MEDIA, image_parts.FILE_MEDIA])
            accept = old + ", " + image_parts.FOCUS_MEDIA
            for bad in (None, dict(f, base=1), dict(f, round=0), dict(f, minutes=0), dict(f, minutes=1441),
                        dict(f, rest=0), dict(f, rest=61), dict(f, mode="countdown"),
                        dict(f, finishedAt=61000), dict(f, overtime=True), dict(f, mode="unknown")):
                data["timer"] = dict(t, focus=bad)
                self.assertEqual(server.call(a, payload, accept=accept)[0], 422)
            data["timer"] = t
            self.assertEqual(server.call(a, payload, accept=accept)[0], 200)
            self.assertEqual(server.call(b, accept=old)[0], 426)
            self.assertEqual(server.call(b, suffix="/history/1", accept=old)[0], 426)
            self.assertEqual(server.call(b, accept=accept)[1]["data"], data)
            payload["revision"] = 1
            data["timer"] = None
            self.assertEqual(server.call(b, payload, accept=old)[0], 426)
            finished = dict(t, start=0, ms=60000, spans=[dict(start=1000, end=61000)])
            for invalid in (f, dict(f, finishedAt=61001)):
                data["timer"] = dict(finished, focus=invalid)
                self.assertEqual(server.call(a, payload, accept=accept)[0], 422)
            data["timer"] = dict(finished, focus=dict(f, finishedAt=61000))
            self.assertEqual(server.call(b, payload, accept=accept)[0], 200)
            self.assertEqual(archive(server.path, server.path.parent), 2)
            saved = next(server.path.parent.glob("daily-*.sqlite"))
            with tempfile.TemporaryDirectory() as restored:
                copy_workspace(saved, Path(restored) / "workspace.db")
                with Server(restored) as duplicate:
                    self.assertEqual(duplicate.call(duplicate.keys[0], accept=accept)[1]["data"], data)
            payload["revision"] = 2
            data["timer"] = None
            self.assertEqual(server.call(b, payload, accept=accept)[0], 200)
            self.assertEqual(server.call(a, accept=old)[0], 200)

            payload["revision"] = 3
            overtime = dict(f, mode="countdown", rest=0, overtime=True)
            data["timer"] = dict(t, focus=overtime, start=0, ms=90000, spans=[dict(start=1000, end=91000)])
            self.assertEqual(server.call(a, payload, accept=accept)[0], 200)
            self.assertEqual(server.call(b, accept=accept)[1]["data"], data)
            self.assertEqual(server.call(b, accept=old)[0], 426)

    def test_study_positions_marks_copies_and_negotiation(self):
        import image_parts
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            device, other, _ = server.keys
            accept = ", ".join([image_parts.FILE_MEDIA, image_parts.PLAN_MEDIA, image_parts.STUDY_MEDIA])
            pos = dict(unit="page", value=18, total=100)
            plan = dict(recommend=True, dir="读书", pool="学习充电", min=15)
            copy = dict(id="c1", at=123, text="一段离线正文")
            mark = dict(copy, type="question", position=pos)
            item = dict(id="r", title="示例资料", kind="资料库", note="", date="", min=0, dir="", pool="",
                        done=False, repeat=False, energy=1, project="", created="2026-12-21", study=plan,
                        position=pos, studyMarks=[mark], readingCopies=[copy])
            data = dict(items=[item], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            for bad in (dict(kind="笔记"), dict(position=None), dict(position=dict(pos, value=0)),
                        dict(position=dict(pos, total=17)), dict(study=dict(plan, min=0)),
                        dict(study=dict(plan, dir=" ")), dict(studyMarks=[mark, mark]),
                        dict(studyMarks=[dict(mark, position=None)]), dict(studyMarks=[dict(mark, type="html")]),
                        dict(readingCopies=[dict(copy, text=" ")]), dict(readingCopies=[dict(copy, text="x" * 100001)]),
                        dict(readingCopies=[dict(copy, id=str(j)) for j in range(11)])):
                data["items"] = [dict(item, **bad)]
                self.assertEqual(server.call(device, payload, accept=accept)[0], 422)
            data["items"] = [item]
            self.assertEqual(server.call(device, payload, accept=accept)[0], 200)
            code, result = server.call(other, accept=accept)
            self.assertEqual(code, 200)
            self.assertEqual(result["data"], data)
            self.assertEqual(result["parts"], "image-v1")
            self.assertEqual(archive(server.path, server.path.parent), 1)
            saved = next(server.path.parent.glob("daily-*.sqlite"))
            self.assertEqual(verify_backup(saved), 1)
            with tempfile.TemporaryDirectory() as restored:
                copy_workspace(saved, Path(restored) / "workspace.db")
                with Server(restored) as duplicate:
                    self.assertEqual(duplicate.call(duplicate.keys[0], accept=accept)[1]["data"], data)
            self.assertEqual(server.call(other, accept=image_parts.PLAN_MEDIA)[0], 426)
            self.assertEqual(server.call(other, suffix="/history/1")[0], 426)
            payload["revision"] = 1
            data["items"] = []
            self.assertEqual(server.call(other, payload, accept=image_parts.PLAN_MEDIA)[0], 426)
            self.assertEqual(server.call(device, accept=accept)[1]["revision"], 1)

    def test_habit_entries_and_pauses(self):
        import image_parts
        with tempfile.TemporaryDirectory() as root, Server(root) as server:
            task = dict(id="h", title="读书", kind="习惯", note="", date="", min=0, dir="", pool="",
                        done=False, repeat=False, energy=1, project="", created="2026-12-21")
            goal = dict(metric="quantity", period="week", unit="页", target=50, task="")
            entry = dict(day="2026-12-21", metric="quantity", unit="页", value=10)
            data = dict(items=[], logs=[], timer=None, pools=[], dirs=[], dark=False)
            payload = dict(space="one", revision=0, data=data)
            valid = dict(task, habit=goal, habitEntries=[entry], habitPauses=[dict(start=1000, end=0)])
            for bad in (dict(habitEntries=[entry, entry]), dict(habitEntries=[dict(entry, value=-1)]),
                        dict(habit=dict(goal, task="p")), dict(habit=dict(goal, metric="days", unit="天")),
                        dict(habitPauses=[dict(start=1000, end=0), dict(start=2000, end=0)])):
                data["items"] = [{**valid, **bad}]
                self.assertEqual(server.call(server.keys[0], payload, accept=image_parts.PLAN_MEDIA)[0], 422)
            data["items"] = [valid]
            self.assertEqual(server.call(server.keys[0], payload, accept=image_parts.PLAN_MEDIA)[0], 200)
            self.assertEqual(server.call(server.keys[1])[0], 426)
            self.assertEqual(server.call(server.keys[1], accept=image_parts.PLAN_MEDIA)[1]["data"], data)

    def test_restart_revocation_and_history_limit(self):
        import sqlite3
        from contextlib import closing

        with tempfile.TemporaryDirectory() as root:
            with Server(root) as server:
                device, other, _ = server.keys
                for i in range(12):
                    data = dict(items=[], logs=[], timer=None, pools=[], dirs=[str(i)], dark=False)
                    self.assertEqual(
                        server.call(device, dict(space="one", revision=i, data=data))[0], 200
                    )
            with closing(sqlite3.connect(server.path)) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM versions").fetchone()[0], 10)
            restarted = Server(root)
            restarted.api = create_app(server.path, {"one": [other]}, [])
            with restarted:
                self.assertEqual(restarted.call(device)[0], 401)
                self.assertEqual(restarted.call(other)[1]["revision"], 12)

    def test_live_copy_restores_to_a_new_file(self):
        with tempfile.TemporaryDirectory() as root:
            backup = Path(root) / "safe.sqlite"
            with Server(root) as server:
                key = server.keys[0]
                data = dict(items=[], logs=[], timer=None, dirs=["练琴"], pools=[], dark=True)
                saved = server.call(key, dict(space="one", revision=0, data=data))[1]
                self.assertEqual(copy_workspace(server.path, backup), 1)
                with self.assertRaises(ValueError):
                    copy_workspace(server.path, backup)
            fresh = Server(root)
            target = Path(root) / "restored.sqlite"
            self.assertEqual(copy_workspace(backup, target), 1)
            fresh.api = create_app(target, {"one": [key]}, [])
            with fresh:
                self.assertEqual(fresh.call(key)[1], saved)

    def test_configuration(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaises(ValueError):
                create_app(Path(root) / "unused", {"space": ["too-short"]}, [])
