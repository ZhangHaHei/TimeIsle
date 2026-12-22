"""An optional transfer format. Only complete, ordinary snapshots enter versions."""
import hashlib
import json
import re
import sqlite3
import time
from contextlib import closing
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

MEDIA = "application/vnd.timeisle.image-parts-v1+json"
SIZE = 256 * 1024
LIMIT = 32 * 1024 * 1024
IMAGE = re.compile(r"data:image/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}")
HASH = re.compile("[0-9a-f]{64}")


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS incoming_parts (
        owner TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
        received INTEGER NOT NULL, PRIMARY KEY(owner,digest))""")


def digest(body):
    return hashlib.sha256(body.encode("ascii")).hexdigest()


def pack(data):
    parts = {}

    def split(text):
        if not text or "data:image/" not in text:
            return text
        result, cursor = [], 0
        for match in IMAGE.finditer(text):
            if cursor < match.start():
                result.append(text[cursor:match.start()])
            for offset in range(match.start(), match.end(), SIZE):
                body = text[offset:min(offset + SIZE, match.end())]
                key = digest(body)
                parts[key] = body
                result.append({"sha": key})
            cursor = match.end()
        if not result:
            return text
        if cursor < len(text):
            result.append(text[cursor:])
        return result

    if not data:
        return data, parts
    items = []
    for item in data["items"]:
        row = dict(item)
        for field in ("note", "image"):
            if field in row:
                row[field] = split(row[field])
        items.append(row)
    return {**data, "items": items}, parts


def response(head, compact):
    if not compact:
        return head
    data, parts = pack(head["data"])
    if len(parts) > 2048:
        return head
    return {**head, "data": data, "parts": "image-v1"}


def current(db, name):
    row = db.execute("SELECT revision,payload FROM versions WHERE owner=? "
                     "ORDER BY revision DESC LIMIT 1", (name,)).fetchone()
    return row or (0, "null")


def purge(db):
    db.execute("DELETE FROM incoming_parts WHERE received<=?", (int(time.time()) - 86400,))


class Transfer(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    space: str
    revision: int = Field(ge=0, le=9007199254740991)
    action: Literal["missing", "stage", "read"]
    hashes: list[str] = Field(default_factory=list, max_length=2048)
    parts: dict[str, str] = Field(default_factory=dict, max_length=4)


def transfer(path, name, op):
    if op.space != name:
        raise HTTPException(409, "revision_changed")
    keys = set(op.hashes)
    if any(not HASH.fullmatch(k) for k in keys):
        raise HTTPException(422, "invalid_digest")
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        if op.action == "read":
            if not 0 < len(keys) <= 8:
                raise HTTPException(422, "invalid_batch")
            row = db.execute("SELECT payload FROM versions WHERE owner=? AND revision=?",
                             (name, op.revision)).fetchone()
            if not row:
                raise HTTPException(409, "revision_changed")
            parts = pack(json.loads(row[0]))[1]
            if not keys <= parts.keys():
                raise HTTPException(404, "unknown_part")
            return {"parts": {key: parts[key] for key in keys}}
        db.execute("BEGIN IMMEDIATE")
        number = db.execute("SELECT COALESCE(MAX(revision),0) FROM versions WHERE owner=?",
                            (name,)).fetchone()[0]
        if number != op.revision:
            raise HTTPException(409, "revision_changed")
        purge(db)
        if op.action == "missing":
            known = set(pack(json.loads(current(db, name)[1]))[1])
            known.update(k for k, in db.execute(
                "SELECT digest FROM incoming_parts WHERE owner=?", (name,)))
            return {"missing": sorted(keys - known)}
        if not op.parts:
            raise HTTPException(422, "empty_batch")
        for key, body in op.parts.items():
            if (not 0 < len(body) <= SIZE or not body.isascii() or digest(body) != key
                    or not re.fullmatch(r"[A-Za-z0-9+/;,:=]+", body)):
                raise HTTPException(422, "invalid_part")
            db.execute("INSERT OR REPLACE INTO incoming_parts VALUES(?,?,?,?)",
                       (name, key, body, int(time.time())))
        count, size = db.execute("SELECT count(*),sum(length(body)) FROM incoming_parts "
                                 "WHERE owner=?", (name,)).fetchone()
        if count > 4096 or size > 2 * LIMIT:
            raise HTTPException(413, "staging_full")
        return {"stored": sorted(op.parts)}


def unpack(db, name, raw, payload):
    # Never pass client references through to the normal workspace or backups.
    if payload.pop("parts") != "image-v1" or not isinstance(payload.get("data"), dict):
        raise HTTPException(422, "invalid_manifest")
    if not isinstance(payload["data"].get("items"), list):
        raise HTTPException(422, "invalid_manifest")
    purge(db)
    known = pack(json.loads(raw))[1]
    used = set()
    total = 0
    for item in payload["data"]["items"]:
        if not isinstance(item, dict):
            raise HTTPException(422, "invalid_manifest")
        for field in ("note", "image"):
            if not isinstance(item.get(field), list):
                continue
            values = []
            for v in item[field]:
                if isinstance(v, str):
                    text = v
                elif (isinstance(v, dict) and list(v) == ["sha"] and isinstance(v["sha"], str)
                      and HASH.fullmatch(v["sha"])):
                    key = v["sha"]
                    if key not in known:
                        row = db.execute("SELECT body FROM incoming_parts WHERE owner=? AND digest=?",
                                         (name, key)).fetchone()
                        if not row or digest(row[0]) != key:
                            raise HTTPException(409, "missing_part")
                        known[key] = row[0]
                        used.add(key)
                    text = known[key]
                else:
                    raise HTTPException(422, "invalid_manifest")
                total += len(text)
                if total > LIMIT:
                    raise HTTPException(413, "workspace_too_large")
                values.append(text)
            item[field] = "".join(values)
    db.executemany("DELETE FROM incoming_parts WHERE owner=? AND digest=?",
                   [(name, key) for key in used])
    return payload
