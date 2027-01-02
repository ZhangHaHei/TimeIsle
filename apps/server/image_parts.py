"""An optional transfer format. Only complete, ordinary snapshots enter versions."""
import hashlib
import json
import re
import sqlite3
import time
from contextlib import closing
from typing import Literal

from fastapi import HTTPException
import originals
from pydantic import BaseModel, ConfigDict, Field

MEDIA = "application/vnd.timeisle.image-parts-v1+json"
FOCUS_MEDIA = "application/vnd.timeisle.focus-v1+json"
STUDY_MEDIA = "application/vnd.timeisle.study-v1+json"
PLAN_MEDIA = "application/vnd.timeisle.plan-v1+json"
EXTENDED_PLAN_MEDIA = "application/vnd.timeisle.plan-v2+json"
FILE_MEDIA = "application/vnd.timeisle.file-parts-v1+json"
SIZE = 256 * 1024
LIMIT = 32 * 1024 * 1024
FILE_LIMIT = 4 * 1024 * 1024
ENCODED_LIMIT = ((FILE_LIMIT + 2) // 3) * 4
MAX_FILE_PARTS = (ENCODED_LIMIT + SIZE - 1) // SIZE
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

    def chunks(text):
        for start in range(0, len(text), SIZE):
            body = text[start:start + SIZE]
            key = digest(body)
            parts[key] = body
            yield {"sha": key}

    def split(text):
        if not text or "data:image/" not in text:
            return text
        result, cursor = [], 0
        for match in IMAGE.finditer(text):
            if cursor < match.start():
                result.append(text[cursor:match.start()])
            result.extend(chunks(match[0]))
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
        if "files" in row:
            row["files"] = [{**f, "body": list(chunks(f["body"]))} if "body" in f else f
                            for f in item["files"]]
        for field in ("note", "image"):
            if field in row:
                row[field] = split(row[field])
        items.append(row)
    return {**data, "items": items}, parts


def check_client(data, accept):
    media = {m.strip() for m in accept.split(",")}
    if data and FOCUS_MEDIA not in media and (data.get("timer") or {}).get("focus"):
        raise HTTPException(426, "focus_requires_upgrade")
    if data and STUDY_MEDIA not in media and any(
            any(k in i for k in ("position", "study", "studyMarks", "readingCopies"))
            for i in data["items"]):
        raise HTTPException(426, "study_requires_upgrade")
    if data and EXTENDED_PLAN_MEDIA not in media and any(
            i.get("cadence") in ("monthEnd", "lastWeekday") or "repeatEvery" in i
            for i in data["items"]):
        raise HTTPException(426, "extended_planning_requires_upgrade")
    if data and PLAN_MEDIA not in media and any(
            i.get("cadence") in ("custom", "interval", "weekdays")
            or any(k in i for k in ("weekdays", "intervalDays", "cycleBase", "skipped", "snoozedUntil",
                                      "habit", "habitEntries", "habitPauses"))
            for i in data["items"]):
        raise HTTPException(426, "planning_requires_upgrade")
    if data and any(i.get("files") for i in data["items"]):
        if originals.MEDIA in media:
            return
        if FILE_MEDIA not in media or any("sha256" in f for i in data["items"] for f in i.get("files", [])):
            raise HTTPException(426, "files_require_upgrade")


def response(head, accept):
    check_client(head["data"], accept)
    accept = ", ".join(m.strip() for m in accept.split(",") if m.strip() not in (PLAN_MEDIA, EXTENDED_PLAN_MEDIA, STUDY_MEDIA, FOCUS_MEDIA))
    if accept not in (MEDIA, FILE_MEDIA, originals.MEDIA, FILE_MEDIA + ", " + originals.MEDIA):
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
    action: Literal["missing", "stage", "read", "checkFiles", "missingBlocks", "readFile"]
    file: str = ""
    offset: int = Field(default=0, ge=0, lt=originals.MAX_FILE)
    hashes: list[str] = Field(default_factory=list, max_length=2048)
    parts: dict[str, str] = Field(default_factory=dict, max_length=4)


def transfer(path, name, op, accept):
    if op.space != name:
        raise HTTPException(409, "revision_changed")
    keys = set(op.hashes)
    if any(not HASH.fullmatch(k) for k in keys):
        raise HTTPException(422, "invalid_digest")
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        if op.action in ("checkFiles", "missingBlocks", "readFile") and originals.MEDIA not in (
                m.strip() for m in accept.split(",")):
            raise HTTPException(426, "files_require_upgrade")
        if op.action == "readFile":
            return originals.read_block(db, name, op.revision, op.file, op.offset)
        if op.action == "read":
            if not 0 < len(keys) <= 8:
                raise HTTPException(422, "invalid_batch")
            row = db.execute("SELECT payload FROM versions WHERE owner=? AND revision=?",
                             (name, op.revision)).fetchone()
            if not row:
                raise HTTPException(409, "revision_changed")
            data = json.loads(row[0])
            check_client(data, accept)
            parts = pack(data)[1]
            if not keys <= parts.keys():
                raise HTTPException(404, "unknown_part")
            return {"parts": {key: parts[key] for key in keys}}
        db.execute("BEGIN IMMEDIATE")
        number = db.execute("SELECT COALESCE(MAX(revision),0) FROM versions WHERE owner=?",
                            (name,)).fetchone()[0]
        if number != op.revision:
            raise HTTPException(409, "revision_changed")
        purge(db)
        if op.action == "checkFiles":
            return {"missing": originals.missing(db, name, keys)}
        if op.action == "missingBlocks":
            known = {k for k, in db.execute("SELECT digest FROM incoming_parts WHERE owner=?", (name,))}
            return {"missing": sorted(keys - known)}
        if op.action == "missing":
            data = json.loads(current(db, name)[1])
            check_client(data, accept)
            known = set(pack(data)[1])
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
        if count > originals.MAX_COUNT + 4096 or size > 224 * 1024 * 1024:
            raise HTTPException(413, "staging_full")
        return {"stored": sorted(op.parts)}


def unpack(db, name, current_data, payload, used):
    # Never pass client references through to the normal workspace or backups.
    if payload.pop("parts") != "image-v1" or not isinstance(payload.get("data"), dict):
        raise HTTPException(422, "invalid_manifest")
    if not isinstance(payload["data"].get("items"), list):
        raise HTTPException(422, "invalid_manifest")
    purge(db)
    known = pack(current_data)[1]
    total = 0

    def join(tokens, *, file=False):
        nonlocal total
        values = []
        for index, v in enumerate(tokens):
            if not file and isinstance(v, str):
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
            if file and index < len(tokens) - 1 and len(text) != SIZE:
                raise HTTPException(422, "invalid_manifest")
            total += len(text)
            if total > LIMIT:
                raise HTTPException(413, "workspace_too_large")
            values.append(text)
        return "".join(values)

    for item in payload["data"]["items"]:
        if not isinstance(item, dict):
            raise HTTPException(422, "invalid_manifest")
        files = item.get("files", [])
        if not isinstance(files, list) or len(files) > 8:
            raise HTTPException(422, "invalid_manifest")
        for f in files:
            if isinstance(f, dict) and "sha256" in f and "body" not in f:
                continue
            if (not isinstance(f, dict) or not isinstance(f.get("body"), list)
                    or not 1 <= len(f["body"]) <= MAX_FILE_PARTS):
                raise HTTPException(422, "invalid_manifest")
            f["body"] = join(f["body"], file=True)
        for field in ("note", "image"):
            if isinstance(item.get(field), list):
                item[field] = join(item[field])
    return payload
