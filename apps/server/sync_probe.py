"""TASK-004 single-workspace experiment. Use only with synthetic fixtures."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel, Field


class Operation(BaseModel, extra="forbid"):
    op_id: str = Field(min_length=1, max_length=100)
    entity: Literal["task", "note", "timer"]
    id: str = Field(min_length=1, max_length=100)
    base_version: int = Field(ge=0)
    patch: dict[str, str | int | bool]


class Batch(BaseModel, extra="forbid"):
    device_id: str = Field(min_length=1, max_length=100)
    operations: list[Operation] = Field(min_length=1, max_length=100)


def latest(db, entity, key, version=None):
    row = db.execute(
        """SELECT payload FROM events WHERE entity=? AND id=?
           AND (? IS NULL OR version=?) ORDER BY version DESC LIMIT 1""",
        (entity, key, version, version),
    ).fetchone()
    return json.loads(row[0]) if row else {}


def append(db, entity, key, value):
    version = latest(db, entity, key).get("version", 0) + 1
    event = dict(entity=entity, id=key, version=version, data=value)
    db.execute(
        "INSERT INTO events(entity,id,version,payload) VALUES(?,?,?,?)",
        (entity, key, version, json.dumps(event)),
    )
    return event


def conflict(db, op, current, reason):
    # Store the attempted edit alongside the authoritative version for recovery.
    copy = append(
        db,
        "conflict",
        op.op_id,
        {
            "reason": reason,
            "current": current,
            "attempt": op.model_dump(),
            "base": latest(db, op.entity, op.id, op.base_version),
        },
    )
    return {"status": "conflict", "event": copy}


def latest_timers(db):
    rows = db.execute(
        """SELECT payload FROM events WHERE entity='timer'
                       AND cursor IN (SELECT max(cursor) FROM events
                       WHERE entity='timer' GROUP BY id)"""
    )
    for (raw,) in rows:
        yield json.loads(raw)


def overlaps(data, start, end):
    if data["state"] == "running" and data["at"] < end:
        return True
    return any(start < stop and begin < end for begin, stop in data["segments"])


def timer(db, op, current):
    action = op.patch.get("action")
    at = op.patch.get("at")
    data = current.get("data", {})
    state = data.get("state")
    if type(at) is not int or at < 0:
        return {"status": "invalid_time"}
    if state == "finished" and action == "finish":
        return {"status": "already_finished", "event": current}
    if op.base_version != current.get("version", 0):
        return conflict(db, op, current, "stale_timer")
    if at < data.get("at", 0):
        return {"status": "invalid_time"}
    if action == "import" and not current:
        # A completed offline interval is a candidate if any actual work overlaps.
        start = op.patch.get("start")
        if type(start) is not int or not 0 <= start < at:
            return {"status": "invalid_time"}
        for other in latest_timers(db):
            if overlaps(other["data"], start, at):
                return conflict(db, op, other, "overlapping_interval")
        value = dict(state="finished", seconds=at - start, at=at, segments=[[start, at]])
        return {"status": "accepted", "event": append(db, "timer", op.id, value)}
    if action == "start" and not current:
        # Retain overlapping offline starts as candidates, never count twice.
        for other in latest_timers(db):
            if other["data"]["state"] != "finished" or other["data"]["at"] > at:
                return conflict(db, op, other, "overlapping_timer")
        state = "running"
    elif action == "pause" and state == "running":
        state = "paused"
    elif action == "resume" and state == "paused":
        for other in latest_timers(db):
            if other["id"] != op.id and other["data"]["at"] > at:
                return conflict(db, op, other, "overlapping_timer")
        state = "running"
    elif action == "finish" and state in ("running", "paused"):
        state = "finished"
    else:
        return {"status": "invalid_transition"}
    segments = data.get("segments", [])
    if data.get("state") == "running":
        segments = [*segments, [data["at"], at]]
    seconds = sum(stop - begin for begin, stop in segments)
    value = dict(state=state, seconds=seconds, at=at, segments=segments)
    event = append(db, "timer", op.id, value)
    return {"status": "accepted", "event": event}


def apply(db, op):
    current = latest(db, op.entity, op.id)
    if op.entity == "timer":
        return timer(db, op, current)
    if not op.patch or not set(op.patch) <= {"title", "body", "deleted"}:
        return {"status": "invalid_patch"}
    if any(type(v) is not (bool if k == "deleted" else str) for k, v in op.patch.items()):
        return {"status": "invalid_patch"}
    data = current.get("data", {})
    if op.base_version != current.get("version", 0):
        base = latest(db, op.entity, op.id, op.base_version)
        overlap = any(
            data.get(k) != base.get("data", {}).get(k) and data.get(k) != value
            for k, value in op.patch.items()
        )
        if not base or overlap or "deleted" in op.patch or data.get("deleted"):
            return conflict(db, op, current, "concurrent_edit")
    if data.get("deleted") and op.patch.get("deleted") is not False:
        return conflict(db, op, current, "deleted")
    event = append(db, op.entity, op.id, {**data, **op.patch})
    return {"status": "accepted", "event": event}


def create_probe(path: Path, retention=1000):
    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    with closing(sqlite3.connect(path)) as db:
        db.executescript(
            """
          CREATE TABLE IF NOT EXISTS events(
            cursor INTEGER PRIMARY KEY AUTOINCREMENT, entity TEXT, id TEXT,
            version INTEGER, payload TEXT, UNIQUE(entity,id,version));
          CREATE TABLE IF NOT EXISTS receipts(
            op_id TEXT PRIMARY KEY, request TEXT, reply TEXT);
        """
        )

    @api.post("/api/v1/sync/push")
    def push(batch: Batch):
        replies = []
        for op in batch.operations:
            body = json.dumps([batch.device_id, op.model_dump()], sort_keys=True)
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute(
                    "SELECT request,reply FROM receipts WHERE op_id=?", (op.op_id,)
                ).fetchone()
                if row:
                    if row[0] != body:
                        raise HTTPException(409, "op_id_reused")
                    replies.append(json.loads(row[1]))
                else:
                    reply = {"op_id": op.op_id, **apply(db, op)}
                    db.execute(
                        "INSERT INTO receipts VALUES(?,?,?)", (op.op_id, body, json.dumps(reply))
                    )
                    replies.append(reply)
        return {"receipts": replies}

    @api.get("/api/v1/sync/pull")
    def pull(cursor: int = Query(ge=0), limit: int = Query(50, ge=1, le=200)):
        with closing(sqlite3.connect(path)) as db:
            db.execute("BEGIN")
            head = db.execute("SELECT COALESCE(max(cursor),0) FROM events").fetchone()[0]
            if cursor > head or cursor < head - retention:
                raise HTTPException(410, "snapshot_required")
            rows = db.execute(
                "SELECT cursor,payload FROM events WHERE cursor>? " "ORDER BY cursor LIMIT ?",
                (cursor, limit),
            ).fetchall()
            return {
                "items": [json.loads(r[1]) for r in rows],
                "next_cursor": rows[-1][0] if rows else cursor,
            }

    @api.get("/api/v1/sync/snapshot")
    def snapshot():
        with closing(sqlite3.connect(path)) as db:
            rows = db.execute(
                """SELECT cursor,payload FROM events WHERE cursor IN
                               (SELECT max(cursor) FROM events GROUP BY entity,id)
                               ORDER BY cursor"""
            ).fetchall()
            return {
                "items": [json.loads(r[1]) for r in rows],
                "next_cursor": rows[-1][0] if rows else 0,
            }

    return api
