"""Independent device grants. No bearer secrets or sessions in workspace backups."""
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import re
import secrets
import sqlite3
import time

from fastapi import FastAPI, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool


STATUS_TTL_SECONDS = 5 * 60


def fingerprint(value: str) -> str:
    return sha256(value.encode()).hexdigest()


class Registry:
    def __init__(self, path: Path, tokens: dict[str, str]):
        self.path = path
        self.issuers = {fingerprint(key): name for key, name in tokens.items()}
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(
                """
                CREATE TABLE IF NOT EXISTS invitations (
                    issuer TEXT PRIMARY KEY, invite TEXT UNIQUE, expires INTEGER,
                    claimant TEXT UNIQUE, code TEXT, label TEXT
                );
                CREATE TABLE IF NOT EXISTS devices (
                    id TEXT PRIMARY KEY, issuer TEXT, owner TEXT, label TEXT,
                    digest TEXT UNIQUE, created INTEGER
                );
                CREATE TABLE IF NOT EXISTS activity (
                    device_id TEXT PRIMARY KEY,
                    seen INTEGER NOT NULL
                );
                CREATE TRIGGER IF NOT EXISTS clear_activity AFTER DELETE ON devices
                BEGIN DELETE FROM activity WHERE device_id=OLD.id; END;
                CREATE TABLE IF NOT EXISTS device_sync (
                    device_id TEXT PRIMARY KEY,
                    state TEXT NOT NULL, pending INTEGER NOT NULL, received INTEGER NOT NULL
                );
                CREATE TRIGGER IF NOT EXISTS clear_device_sync AFTER DELETE ON devices
                BEGIN DELETE FROM device_sync WHERE device_id=OLD.id; END;
            """
            )

    def lookup(self, key: str, *, touch=False):
        digest = fingerprint(key)
        if digest in self.issuers:
            return self.issuers[digest]
        with closing(sqlite3.connect(self.path)) as db, db:
            row = db.execute(
                """SELECT issuer,owner,id,seen FROM devices
                   LEFT JOIN activity ON device_id=id WHERE digest=?""", (digest,)
            ).fetchone()
            if not row or self.issuers.get(row[0]) != row[1]:
                return None
            now = int(time.time())
            if touch and (row[3] is None or now - row[3] >= 15):
                # A concurrent revocation must not recreate the activity row.
                try:
                    db.execute("PRAGMA busy_timeout=100")
                    db.execute(
                        """INSERT OR REPLACE INTO activity
                           SELECT id,? FROM devices WHERE id=? AND digest=?""",
                        (now, row[2], digest),
                    )
                    db.commit()
                except sqlite3.OperationalError:
                    # Activity is advisory. Don't fail sync on a busy activity table.
                    db.rollback()
            return row[1]

    def report_sync(self, digest: str, body: dict):
        # A grant, never a client-provided ID, identifies the reporting device.
        # Serialize the check and upsert with revocation. No workspace access or
        # activity timestamp is implied by an advisory status report.
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT id, issuer, owner FROM devices WHERE digest=?", (digest,)
            ).fetchone()
            if not row or self.issuers.get(row[1]) != row[2]:
                raise HTTPException(403)
            state, pending = body.get("state"), body.get("pending")
            if (
                set(body) != {"state", "pending"}
                or state not in ("synced", "pending", "paused", "retry")
                or type(pending) is not int
                or not 0 <= pending <= 2_147_483_647
                or (state == "synced" and pending != 0)
                or (state == "pending" and pending == 0)
            ):
                raise HTTPException(400)
            db.execute(
                "INSERT OR REPLACE INTO device_sync VALUES (?, ?, ?, ?)",
                (row[0], state, pending, int(time.time())),
            )
            return {"ok": True}

    def dispatch(self, action: str, key: str, body: dict):
        now = int(time.time())
        issuer = fingerprint(key)
        owner = self.issuers.get(issuer)
        if action == "status":
            return self.report_sync(issuer, body)
        if action == "poll":
            if not key:
                raise HTTPException(401)
            if self.lookup(key):
                return {"approved": True}
            with closing(sqlite3.connect(self.path)) as db:
                row = db.execute(
                    "SELECT issuer FROM invitations WHERE claimant=? AND expires>?", (issuer, now)
                ).fetchone()
            if row and row[0] in self.issuers:
                return {"approved": False}
            raise HTTPException(410)
        if action != "claim" and not owner:
            raise HTTPException(403)
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            now = int(time.time())
            db.execute("DELETE FROM invitations WHERE expires<=?", (now,))
            if action == "create":
                invite = secrets.token_urlsafe(32)
                db.execute(
                    "INSERT OR REPLACE INTO invitations (issuer,invite,expires) VALUES(?,?,?)",
                    (issuer, fingerprint(invite), now + 180),
                )
                return {"invite": invite, "ttl": 180}
            if action in ("claim", "approve", "cancel"):
                invite = body.get("invite")
                if not isinstance(invite, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", invite):
                    raise HTTPException(400)
                digest = fingerprint(invite)
                row = db.execute(
                    "SELECT issuer,claimant,code,label,expires FROM invitations WHERE invite=?",
                    (digest,),
                ).fetchone()
                if not row or row[0] not in self.issuers:
                    raise HTTPException(410)
                if action == "claim":
                    label = body.get("label")
                    if (
                        not isinstance(label, str)
                        or not label.strip()
                        or len(label) > 40
                        or not label.isprintable()
                    ):
                        raise HTTPException(400)
                    if row[1]:
                        raise HTTPException(410)
                    device = "ti_paired_" + secrets.token_urlsafe(36)
                    code = f"{secrets.randbelow(1000000):06d}"
                    db.execute(
                        "UPDATE invitations SET claimant=?,code=?,label=? WHERE invite=?",
                        (fingerprint(device), code, label.strip(), digest),
                    )
                    return {"code": code, "token": device, "ttl": row[4] - now}
                if row[0] != issuer:
                    raise HTTPException(403)
                if action == "approve":
                    code = body.get("code")
                    if (
                        not row[1]
                        or not isinstance(code, str)
                        or not re.fullmatch("[0-9]{6}", code)
                        or not secrets.compare_digest(code, row[2])
                    ):
                        raise HTTPException(409)
                    db.execute(
                        "INSERT INTO devices VALUES(?,?,?,?,?,?)",
                        (secrets.token_urlsafe(16), issuer, owner, row[3], row[1], now),
                    )
                db.execute("DELETE FROM invitations WHERE issuer=?", (issuer,))
                return {"ok": True}
            if action == "list":
                rows = db.execute(
                    """SELECT id,label,created,seen,state,pending,received FROM devices
                       LEFT JOIN activity ON activity.device_id=devices.id
                       LEFT JOIN device_sync ON device_sync.device_id=devices.id
                       WHERE owner=? ORDER BY created DESC""",
                    (owner,),
                ).fetchall()
                devices = []
                for ident, label, created, seen, state, pending, received in rows:
                    device = dict(id=ident, label=label, created=created)
                    if body.get("overview") == "1":
                        device["lastSeen"] = seen
                        device["sync"] = None if received is None else dict(
                            state=state, pending=pending, receivedAt=received,
                            stale=not 0 <= now - received < STATUS_TTL_SECONDS,
                        )
                    devices.append(device)
                return {"devices": devices}
            if action == "revoke":
                ident = body.get("id")
                if not isinstance(ident, str):
                    raise HTTPException(400)
                if not db.execute(
                    "DELETE FROM devices WHERE owner=? AND id=?", (owner, ident)
                ).rowcount:
                    raise HTTPException(404)
                return {"ok": True}
            raise HTTPException(404)

    def install(self, api: FastAPI, overview):
        @api.post("/api/v1/devices/{action}")
        async def devices(action: str, request: Request, response: Response):
            response.headers["Cache-Control"] = "no-store"
            scheme, _, key = request.headers.get("authorization", "").partition(" ")
            if scheme.lower() != "bearer" or not key.isascii():
                key = ""
            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                raise HTTPException(415)
            payload = bytearray()
            async for chunk in request.stream():
                if len(payload) + len(chunk) > 2048:
                    raise HTTPException(413)
                payload.extend(chunk)
            try:
                body = json.loads(payload)
            except (ValueError, RecursionError):
                raise HTTPException(400) from None
            if not isinstance(body, dict):
                raise HTTPException(400)
            result = await run_in_threadpool(self.dispatch, action, key, body)
            if action == "list" and body.get("overview") == "1":
                result["overview"] = await run_in_threadpool(overview, self.issuers[fingerprint(key)])
            return result
