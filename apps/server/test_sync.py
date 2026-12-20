"""Two isolated SQLite replicas, a loopback HTTP server, and no user data."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
from pathlib import Path
import socket
import sqlite3
import tempfile
from threading import Thread
from time import monotonic, sleep
import unittest
from urllib.error import HTTPError
from urllib.request import build_opener, ProxyHandler, Request
import uuid

import uvicorn

from sync_probe import create_probe


class Device:
    def __init__(self, endpoint, root, name):
        self.endpoint = endpoint
        self.name = name
        self.path = root / (name + ".sqlite")
        with closing(sqlite3.connect(self.path)) as db:
            db.executescript(
                """
              CREATE TABLE IF NOT EXISTS outbox(op TEXT PRIMARY KEY, payload TEXT);
              CREATE TABLE IF NOT EXISTS replica(entity TEXT,id TEXT,payload TEXT,
                                                  PRIMARY KEY(entity,id));
            """
            )

    def queue(self, key, version, entity="note", **patch):
        op = dict(op_id=str(uuid.uuid4()), entity=entity, id=key, base_version=version, patch=patch)
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("INSERT INTO outbox VALUES(?,?)", (op["op_id"], json.dumps(op)))
        return op

    def request(self, path, ops=None):
        client = build_opener(ProxyHandler({}))
        data = (
            None
            if ops is None
            else json.dumps({"device_id": self.name, "operations": ops}).encode()
        )
        request = Request(self.endpoint + path, data, headers={"Content-Type": "application/json"})
        with client.open(request, timeout=5) as response:
            return json.load(response)

    def push(self, lose_reply=False):
        with closing(sqlite3.connect(self.path)) as db, db:
            ops = [
                json.loads(r[0]) for r in db.execute("SELECT payload FROM outbox ORDER BY rowid")
            ]
            receipts = self.request("push", ops)["receipts"]
            if not lose_reply:
                for reply in receipts:
                    if reply["status"] in {"accepted", "conflict", "already_finished"}:
                        db.execute("DELETE FROM outbox WHERE op=?", (reply["op_id"],))
            return receipts

    def pull(self):
        with closing(sqlite3.connect(self.path)) as db:
            while True:
                cursor = db.execute("PRAGMA user_version").fetchone()[0]
                reset = False
                try:
                    page = self.request(f"pull?cursor={cursor}&limit=4")
                except HTTPError as error:
                    if error.code != 410:
                        raise
                    reset = True
                    page = self.request("snapshot")
                with db:
                    if reset:
                        db.execute("DELETE FROM replica")
                    for item in page["items"]:
                        db.execute(
                            "INSERT OR REPLACE INTO replica VALUES(?,?,?)",
                            (item["entity"], item["id"], json.dumps(item)),
                        )
                    db.execute("PRAGMA user_version = " + str(int(page["next_cursor"])))
                if not page["items"] or reset:
                    return {
                        (r[0], r[1]): json.loads(r[2])["data"]
                        for r in db.execute("SELECT * FROM replica")
                    }


class SyncTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.sock = socket.socket()
        self.sock.bind(("127.0.0.1", 0))
        port = self.sock.getsockname()[1]
        self.api = f"http://127.0.0.1:{port}/api/v1/sync/"
        self.phone = Device(self.api, self.root, "phone")
        self.pc = Device(self.api, self.root, "pc")
        app = create_probe(self.root / "probe.sqlite", retention=16)
        self.server = uvicorn.Server(
            uvicorn.Config(app, log_level="error", lifespan="off", ws="none", loop="asyncio")
        )
        self.thread = Thread(target=self.server.run, kwargs={"sockets": [self.sock]}, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)
        deadline = monotonic() + 5
        while not self.server.started:
            if monotonic() > deadline:
                self.fail("Server failed to start")
            sleep(0.01)

    def stop(self):
        self.server.should_exit = True
        self.thread.join(timeout=5)
        self.sock.close()

    def test_s01_offline_restart_lost_receipt_and_pagination(self):
        for device, count in [(self.phone, 10), (self.pc, 5)]:
            for index in range(count):
                device.queue(device.name + str(index), 0, title="灵感")
        original = self.phone.push(lose_reply=True)
        self.pc.push()
        restarted = Device(self.api, self.root, "phone")
        self.assertEqual(original, restarted.push())
        notes = restarted.pull()
        self.assertEqual(len(notes), 15)
        self.assertEqual(notes, self.pc.pull())
        self.assertEqual(15, self.pc.request("snapshot")["next_cursor"])

    def test_s02_conflicts_merge_and_expired_cursor(self):
        self.phone.queue("n", 0, title="练琴", body="第一段")
        self.phone.push()
        self.pc.queue("n", 1, body="左手")
        self.pc.push()
        self.phone.queue("n", 1, title="慢练")
        self.phone.queue("n", 1, body="右手")
        accepted, conflict = self.phone.push()
        self.assertEqual(accepted["event"]["data"], {"title": "慢练", "body": "左手"})
        copy = conflict["event"]["data"]
        self.assertEqual(copy["attempt"]["patch"]["body"], "右手")
        self.assertEqual(copy["current"]["data"]["body"], "左手")
        self.pc.queue("n", 3, deleted=True)
        self.pc.push()
        self.phone.queue("n", 3, body="恢复副本")
        self.assertEqual(self.phone.push()[0]["status"], "conflict")
        self.phone.queue("draft", 0, title="未发送")
        for index in range(17):
            self.pc.queue(str(index), 0, title="增量")
        self.pc.push()
        with self.assertRaises(HTTPError) as result:
            self.phone.request("pull?cursor=0")
        self.assertEqual(result.exception.code, 410)
        notes = self.phone.pull()
        self.assertTrue(notes["note", "n"]["deleted"])
        self.assertEqual(2, sum(k[0] == "conflict" for k in notes))
        self.phone.push()
        self.assertEqual(self.pc.pull(), self.phone.pull())
        self.assertEqual(self.pc.pull()["note", "draft"]["title"], "未发送")

    def test_s03_concurrent_finish_and_offline_overlap(self):
        for device, action, at, version in [
            (self.pc, "start", 0, 0),
            (self.phone, "pause", 1200, 1),
            (self.phone, "resume", 1800, 2),
        ]:
            device.queue("piano", version, "timer", action=action, at=at)
            self.assertEqual(device.push()[0]["status"], "accepted")
        for device in (self.pc, self.phone):
            device.queue("piano", 3, "timer", action="finish", at=3600)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda d: d.push()[0], (self.phone, self.pc)))
        self.assertEqual({r["status"] for r in results}, {"accepted", "already_finished"})
        self.assertEqual(results[0]["event"], results[1]["event"])
        self.phone.queue("other", 0, "timer", action="start", at=2000)
        self.assertEqual(self.phone.push()[0]["status"], "conflict")
        items = self.pc.pull()
        self.assertEqual(items, self.phone.pull())
        self.assertEqual([3000], [v["seconds"] for k, v in items.items() if k[0] == "timer"])

    def test_s03_pause_gap_and_overlapping_offline_interval(self):
        for version, action, at in [
            (0, "start", 0),
            (1, "pause", 1200),
            (2, "resume", 1800),
            (3, "finish", 3600),
        ]:
            self.pc.queue("piano", version, "timer", action=action, at=at)
        self.pc.push()
        self.phone.queue("gap", 0, "timer", action="import", start=1200, at=1800)
        self.phone.queue("overlap", 0, "timer", action="import", start=1500, at=2100)
        accepted, candidate = self.phone.push()
        self.assertEqual(accepted["event"]["data"]["seconds"], 600)
        self.assertEqual(candidate["status"], "conflict")
        self.assertEqual(
            candidate["event"]["data"]["attempt"]["patch"],
            {"action": "import", "start": 1500, "at": 2100},
        )
        items = self.pc.pull()
        self.assertEqual(3600, sum(v["seconds"] for k, v in items.items() if k[0] == "timer"))
        self.assertEqual(items, self.phone.pull())

    def test_reused_id_and_invalid_order(self):
        op = self.pc.queue("n", 0, title="original")
        self.pc.push()
        with self.assertRaises(HTTPError) as result:
            self.pc.request("push", [{**op, "patch": {"title": "changed"}}])
        self.assertEqual(result.exception.code, 409)
        self.pc.queue("test", 0, "timer", action="start", at=10)
        self.pc.queue("test", 1, "timer", action="pause", at=8)
        self.assertEqual([r["status"] for r in self.pc.push()], ["accepted", "invalid_time"])
        self.assertEqual(self.pc.pull()["timer", "test"]["state"], "running")
