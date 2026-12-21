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
            """
            )

    def lookup(self, key: str):
        digest = fingerprint(key)
        if digest in self.issuers:
            return self.issuers[digest]
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute(
                "SELECT issuer,owner FROM devices WHERE digest=?", (digest,)
            ).fetchone()
        if row and self.issuers.get(row[0]) == row[1]:
            return row[1]
        return None

    def dispatch(self, action: str, key: str, body: dict):
        now = int(time.time())
        issuer = fingerprint(key)
        owner = self.issuers.get(issuer)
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
                    "SELECT id,label,created FROM devices WHERE owner=? ORDER BY created DESC",
                    (owner,),
                ).fetchall()
                return {"devices": [dict(id=i, label=label, created=t) for i, label, t in rows]}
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

    def install(self, api: FastAPI):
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
            return await run_in_threadpool(self.dispatch, action, key, body)
