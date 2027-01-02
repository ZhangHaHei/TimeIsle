"""Opt-in private workspace transport. No public registration or default accounts."""
import base64
import hashlib
import json
import os
import sqlite3
import time
import unicodedata
from contextlib import closing
from datetime import date as calendar_date, datetime as local_datetime
from pathlib import Path
from urllib.parse import urlsplit
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from starlette.concurrency import run_in_threadpool

import image_parts
import originals
from pairing import Registry

LIMIT = image_parts.LIMIT
ARCHIVE_BUDGET = 480 * 1024 * 1024
bearer = HTTPBearer(auto_error=False)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Step(Strict):
    text: str = Field(min_length=1)
    done: bool


class Attachment(Strict):
    name: str = Field(min_length=1, max_length=120)
    body: str = Field(min_length=4, max_length=image_parts.ENCODED_LIMIT)

    @model_validator(mode="after")
    def validate_file(self):
        ext = originals.extension(self.name)
        raw = base64.b64decode(self.body, validate=True)
        if (not 0 < len(raw) <= image_parts.FILE_LIMIT
                or base64.b64encode(raw).decode("ascii") != self.body):
            raise ValueError("invalid attachment encoding or size")
        originals.validate_bytes(ext, raw)
        return self


def check_day(value):
    if value and calendar_date.fromisoformat(value).isoformat() != value:
        raise ValueError("invalid calendar day")


def check_reminder(value):
    if value:
        parsed = local_datetime.strptime(value, "%Y-%m-%dT%H:%M")
        if parsed.isoformat(timespec="minutes") != value:
            raise ValueError("invalid reminder")


class CycleBase(Strict):
    date: str = Field(min_length=10)
    due: str
    remind: str

    @model_validator(mode="after")
    def times(self):
        check_day(self.date)
        check_day(self.due)
        check_reminder(self.remind)
        return self


def valid_habit_unit(metric, unit):
    if not 1 <= len(unit) <= 10 or unit != unit.strip() or any(
            unicodedata.category(c) == "Cc" for c in unit):
        return False
    return metric == "quantity" or unit == {"days": "天", "minutes": "分钟", "count": "次"}[metric]


class Habit(Strict):
    metric: Literal["days", "count", "minutes", "quantity"]
    period: Literal["day", "week", "month"]
    target: int = Field(ge=1, le=1000000)
    unit: str
    task: str

    @model_validator(mode="after")
    def goal(self):
        if not valid_habit_unit(self.metric, self.unit) or (self.metric == "quantity" and self.task):
            raise ValueError("invalid habit unit or task")
        if self.metric == "days" and self.target > {"day": 1, "week": 7, "month": 31}[self.period]:
            raise ValueError("invalid habit day target")
        return self


class HabitEntry(Strict):
    day: str = Field(min_length=10)
    metric: Literal["count", "minutes", "quantity"]
    unit: str
    value: int = Field(ge=1, le=1000000)


class HabitPause(Strict):
    start: int = Field(gt=0, le=8640000000000000)
    end: int = Field(ge=0, le=8640000000000000)


class ReadingPosition(Strict):
    unit: Literal["page", "chapter", "episode", "time"]
    value: int = Field(ge=0, le=9999999)
    total: int = Field(ge=0, le=9999999)

    @model_validator(mode="after")
    def bounds(self):
        if (self.unit != "time" and not self.value) or (self.total and self.value > self.total):
            raise ValueError("invalid reading position")
        return self


class StudyPlan(Strict):
    recommend: bool
    pool: str
    dir: str
    min: int = Field(ge=1, le=1440)

    @model_validator(mode="after")
    def complete(self):
        if self.recommend and not (self.pool.strip() and self.dir.strip()):
            raise ValueError("recommendation needs pool and direction")
        return self


class ReadingCopy(Strict):
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,80}$")
    at: int = Field(gt=0, le=8640000000000000)
    text: str = Field(min_length=1, max_length=100000)

    @model_validator(mode="after")
    def content(self):
        if not self.text.strip():
            raise ValueError("blank reading text")
        return self


class StudyMark(ReadingCopy):
    text: str = Field(min_length=1, max_length=2000)
    type: Literal["note", "question", "resolved"]
    position: ReadingPosition | None = None

    @model_validator(mode="after")
    def anchor(self):
        if "position" in self.model_fields_set and not self.position:
            raise ValueError("empty reading position")
        return self


class Item(Strict):
    completedAt: int = Field(default=0, ge=0, le=8640000000000000)
    id: str = Field(min_length=1)
    kind: Literal["收件箱", "灵感", "资料库", "笔记", "待办", "项目", "愿望", "习惯"]
    title: str = Field(min_length=1)
    note: str
    date: str
    min: float = Field(ge=0)
    dir: str
    pool: str
    done: bool
    repeat: bool
    energy: float = Field(ge=0)
    devices: list[Literal["手机", "电脑", "平板", "耳机", "相机", "乐器"]] = []
    project: str
    created: str
    image: str | None = None
    files: list[Attachment | originals.Reference] = Field(default_factory=list, min_length=1, max_length=8)
    focused: bool = False
    watched: bool = False
    stage: Literal["构思", "准备", "进行", "完成", "放弃", "归档"] = "进行"
    paused: bool = False
    resumeWhen: str = ""
    goal: str = ""
    nextTask: str = ""
    progressMode: Literal["tasks", "amount", "notes"] = "tasks"
    amount: float = Field(default=0, ge=0)
    target: float = Field(default=0, ge=0)
    priority: int = Field(default=0, ge=0, le=2)
    due: str = ""
    cadence: Literal["daily", "weekly", "monthly", "weekdays", "custom", "interval",
                     "monthEnd", "lastWeekday"] | None = None
    weekdays: list[int] = Field(default_factory=list, min_length=1, max_length=7)
    intervalDays: int = Field(default=0, ge=1, le=365)
    repeatEvery: int = Field(default=1, ge=2, le=365)
    cycleBase: CycleBase | None = None
    skipped: bool = False
    snoozedUntil: int = Field(default=0, gt=0, le=8640000000000000)
    series: str | None = None
    monthDay: int | None = Field(default=None, ge=1, le=31)
    steps: list[Step] = []
    archived: bool = False
    acknowledged: bool = False
    remind: str = ""
    source: str | None = None
    url: str = ""
    category: str = ""
    tags: list[str] = Field(default_factory=list, max_length=12)
    reading: bool = False
    study: StudyPlan | None = None
    position: ReadingPosition | None = None
    studyMarks: list[StudyMark] = []
    readingCopies: list[ReadingCopy] = []
    links: list[str] = []
    habit: Habit | None = None
    habitEntries: list[HabitEntry] = []
    habitPauses: list[HabitPause] = []
    checks: list[str] | None = None
    demo: bool | None = None


    @model_validator(mode="after")
    def scheduling(self):
        if len({f.sha256 if isinstance(f, originals.Reference) else
                hashlib.sha256(base64.b64decode(f.body)).hexdigest()
                for f in self.files}) != len(self.files):
            raise ValueError("duplicate attachment")
        tags = [unicodedata.normalize("NFKC", tag).lower() for tag in self.tags]
        if (any(not tag or len(tag) > 24 for tag in self.tags)
                or len(set(tags)) != len(tags)
                or any(c.isspace() or c in ",、#" or unicodedata.category(c) == "Cc"
                       for tag in tags for c in tag)):
            raise ValueError("invalid tags")
        if self.url:
            link = urlsplit(self.url)
            if (link.scheme not in ("https", "http") or not link.hostname or
                    link.username or link.password or any(c.isspace() for c in self.url)):
                raise ValueError("invalid resource URL")
            # Parse the optional port so malformed values fail validation.
            _ = link.port
        if self.id in self.links or "" in self.links or len(set(self.links)) != len(self.links):
            raise ValueError("invalid related items")
        if len(set(self.devices)) != len(self.devices):
            raise ValueError("duplicate device")
        if self.model_fields_set.intersection({"study", "position", "studyMarks", "readingCopies"}):
            if self.kind != "资料库" or any(k in self.model_fields_set and getattr(self, k) is None
                                         for k in ("study", "position")):
                raise ValueError("invalid study material")
            for rows, limit in ((self.studyMarks, 500), (self.readingCopies, 10)):
                if len(rows) > limit or len({row.id for row in rows}) != len(rows):
                    raise ValueError("too many or duplicate reading entries")
        if self.model_fields_set.intersection({"habit", "habitEntries", "habitPauses"}):
            if self.kind != "习惯" or not self.habit:
                raise ValueError("missing habit goal")
            seen = set()
            for entry in self.habitEntries:
                check_day(entry.day)
                key = (entry.day, entry.metric, entry.unit)
                if key in seen or not valid_habit_unit(entry.metric, entry.unit):
                    raise ValueError("invalid habit entry")
                seen.add(key)
            last = 0
            for pause in self.habitPauses:
                if pause.start < last or (pause.end and pause.end < pause.start):
                    raise ValueError("invalid habit break")
                last = pause.end or 8640000000000001
        for day in (self.date, self.due):
            check_day(day)
        if self.cadence and (self.repeat or not self.date or self.kind != "待办"):
            raise ValueError("recurrence requires a scheduled task, not free practice")
        check_reminder(self.remind)
        if (self.cadence == "custom") != bool(self.weekdays) or (
                len(set(self.weekdays)) != len(self.weekdays) or any(not 1 <= n <= 7 for n in self.weekdays)):
            raise ValueError("invalid repeat weekdays")
        if (self.cadence == "interval") != bool(self.intervalDays):
            raise ValueError("invalid recurrence interval")
        if "repeatEvery" in self.model_fields_set and self.cadence not in (
                "custom", "monthly", "monthEnd", "lastWeekday"):
            raise ValueError("repeatEvery requires a week or month rule")
        if "cycleBase" in self.model_fields_set and not (self.cycleBase and self.cadence):
            raise ValueError("invalid original schedule")
        if "skipped" in self.model_fields_set and (
                not self.skipped or not self.cadence or self.done or "completedAt" in self.model_fields_set):
            raise ValueError("skipped occurrence must not count as completed")
        if self.snoozedUntil and (self.kind != "待办" or not self.remind or self.done or
                                  self.skipped or self.acknowledged):
            raise ValueError("invalid reminder deferral")
        return self


class Span(Strict):
    start: int = Field(ge=0)
    end: int = Field(gt=0, le=8640000000000000)


def check_spans(spans, begin, duration, *, seconds=False):
    last = begin
    total = 0
    for span in spans:
        if span.start < last or span.end <= span.start:
            raise ValueError("invalid interval")
        total += span.end - span.start
        last = span.end
    if (total // 1000 if seconds else total) != duration or (seconds and not duration):
        raise ValueError("duration mismatch")
    return last


class Log(Strict):
    spans: list[Span] = []
    manual: bool = False
    savedAt: int = Field(default=0, ge=0)
    id: str = Field(min_length=1)
    tid: str
    project: str = ""
    projectTitle: str = ""
    title: str
    dir: str
    time: int = Field(ge=0)
    sec: int = Field(ge=0)
    note: str
    next: str
    more: bool
    demo: bool | None = None


    @model_validator(mode="after")
    def validate_spans(self):
        if "spans" in self.model_fields_set:
            check_spans(self.spans, self.time, self.sec, seconds=True)
        return self


class FocusRound(Strict):
    mode: Literal["countdown", "pomodoro"]
    minutes: int = Field(ge=1, le=1440)
    rest: int = Field(ge=0, le=60)
    round: int = Field(ge=1, le=9007199254740991)
    base: int = Field(ge=0, le=9007199254740991)
    finishedAt: int = Field(default=0, gt=0, le=8640000000000000)
    overtime: bool = False


class Timer(Strict):
    focus: FocusRound | None = None
    spans: list[Span] = []
    id: str
    begin: int = Field(ge=0)
    start: int = Field(ge=0)
    ms: int = Field(ge=0)


    @model_validator(mode="after")
    def validate_spans(self):
        if "focus" in self.model_fields_set:
            f = self.focus
            if not f or (f.mode == "pomodoro") != bool(f.rest):
                raise ValueError("invalid timer mode or break")
            if "overtime" in f.model_fields_set and (not f.overtime or f.mode != "countdown" or f.finishedAt):
                raise ValueError("invalid overtime mode")
            target = f.base + f.minutes * 60000
            if (not f.base <= self.ms <= 9007199254740991 or target > 9007199254740991
                    or self.begin > 8640000000000000 or self.start > 8640000000000000
                    or (not f.overtime and (self.ms > target or (self.ms == target) != bool(f.finishedAt)))):
                raise ValueError("invalid focus duration")
            if f.finishedAt:
                if (self.start or f.finishedAt < self.begin + self.ms
                        or ("spans" in self.model_fields_set
                            and (not self.spans or self.spans[-1].end != f.finishedAt))):
                    raise ValueError("invalid focus completion")
            elif self.start and (self.start < self.begin or self.start + target - self.ms > 8640000000000000):
                raise ValueError("invalid focus start")
        if "spans" in self.model_fields_set:
            last = check_spans(self.spans, self.begin, self.ms)
            if self.start and self.start < last:
                raise ValueError("timer overlaps itself")
        return self


class Outcome(Strict):
    id: str = Field(min_length=1)
    day: str
    text: str

    @model_validator(mode="after")
    def validate_outcome(self):
        if not self.text.strip() or calendar_date.fromisoformat(self.day).isoformat() != self.day:
            raise ValueError("invalid outcome")
        return self


class Growth(Strict):
    dir: str
    target: int = Field(default=1, ge=1, le=9007199254740991)
    next: str
    outcomes: list[Outcome]


class Snapshot(Strict):
    growth: list[Growth] = []
    items: list[Item]
    logs: list[Log]
    timer: Timer | None
    dark: bool
    pools: list[str]
    dirs: list[str]

    @model_validator(mode="after")
    def validate_links(self):
        if any(g.dir not in self.dirs for g in self.growth):
            raise ValueError("unknown direction")
        if len(set(g.dir for g in self.growth)) != len(self.growth):
            raise ValueError("duplicate growth direction")
        for g in self.growth:
            if len(set(o.id for o in g.outcomes)) != len(g.outcomes):
                raise ValueError("duplicate outcome")
        for ids in ([i.id for i in self.items], [l.id for l in self.logs], self.pools, self.dirs):
            if len(set(ids)) != len(ids):
                raise ValueError("duplicate identifier")
        if self.timer and not any(i.id == self.timer.id and i.kind == "待办" and not i.skipped for i in self.items):
            raise ValueError("orphan timer")
        return self


def expand_records(envelope: dict, current: dict | None) -> None:
    """Resolve only top-level row IDs against the locked revision for this owner."""
    data = envelope.get("data")
    if (envelope.pop("records") != "id-v1" or "parts" in envelope
            or not current or not isinstance(data, dict)):
        raise ValueError("invalid record manifest")
    for field in ("items", "logs"):
        rows = data.get(field)
        if not isinstance(rows, list):
            raise ValueError("missing record list")
        known = {row["id"]: row for row in current[field]}
        if len(known) != len(current[field]):
            raise ValueError("ambiguous base")
        seen = set()
        for index, row in enumerate(rows):
            if isinstance(row, str):
                if row not in known:
                    raise ValueError("unknown record")
                row = rows[index] = known[row]
            key = row.get("id") if isinstance(row, dict) else None
            if not isinstance(key, str) or key in seen:
                raise ValueError("invalid or duplicate record")
            seen.add(key)


def record_download(head: dict, previous: dict, base: int) -> dict:
    """Compact the wire rows, retaining the ordinary image and file transport."""
    data = head["data"]
    reduced = dict(data)
    saved = 0
    for field in ("items", "logs"):
        rows = previous[field]
        known = {row["id"]: row for row in rows}
        if len(known) != len(rows):
            return head
        out = []
        for row in data[field]:
            key = row["id"]
            # Packed images are intentionally sent as ordinary part descriptors.
            # Only exact matches with the prior *unpacked* row may use a reference.
            if row == known.get(key):
                out.append(key)
                if saved < 160:
                    encoded = json.dumps(row, ensure_ascii=False, separators=(",", ":"))
                    saved += len(encoded.encode()) - len(json.dumps(key, ensure_ascii=False).encode())
            else:
                out.append(row)
        reduced[field] = out

    # The fields below add < 150 bytes, even for the largest supported revision.
    if saved < 160:
        return head
    # Item metrics may be 1.0 in Python but JSON.stringify encodes them as 1.
    # Any other disagreement in canonical encodings causes a full read on the client.
    items = [{k: int(v) if isinstance(v, float) and v.is_integer() else v
              for k, v in row.items()} for row in data["items"]]
    canonical = json.dumps({**head, "data": {**data, "items": items}}, sort_keys=True,
                           ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return {**head, "data": reduced, "records": "id-v1", "baseRevision": base,
            "sha256": hashlib.sha256(canonical.encode()).hexdigest()}


class Commit(Strict):
    space: str
    revision: int = Field(ge=0)
    data: Snapshot


def backup_status(report: Path | None, now: int):
    if report is None:
        return None
    try:
        data = json.loads(report.read_text(encoding="utf-8"))
        checked = data["checkedAt"]
        if type(checked) is int and 0 < checked <= now and type(data["ok"]) is bool:
            return {"checkedAt": checked, "ok": data["ok"], "stale": now - checked > 36 * 3600}
    except (OSError, KeyError, TypeError, ValueError, RecursionError):
        pass
    return None


def create_app(path: Path, devices: dict[str, list[str]], origins: list[str],
               report: Path | None = None):
    if not isinstance(devices, dict) or not devices:
        raise ValueError("Configure TIMEISLE_DEVICES before starting")
    tokens = {}
    for name, keys in devices.items():
        if not name or not isinstance(keys, list) or not keys:
            raise ValueError("Missing space or device")
        for key in keys:
            if (
                not isinstance(key, str)
                or not key.isascii()
                or len(key) < 32
                or not key.isprintable()
                or " " in key
                or key in tokens
            ):
                raise ValueError("Invalid or duplicate device token")
            tokens[key] = name

    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db:
        db.execute(
            """CREATE TABLE IF NOT EXISTS versions (
            owner TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY (owner, revision))"""
        )

        # Keep the three-column versions table usable by older releases.
        db.execute(
            """CREATE TABLE IF NOT EXISTS version_times (
            owner TEXT NOT NULL, revision INTEGER NOT NULL, saved_at INTEGER NOT NULL,
            PRIMARY KEY (owner, revision))"""
        )

        image_parts.init(db)
        originals.init(db)
        with db:
            image_parts.purge(db)

    registry = Registry(path.with_name(path.name + ".devices.sqlite"), tokens)
    api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    def overview(name):
        with closing(sqlite3.connect(path)) as db:
            row = db.execute(
                """SELECT revision, saved_at, payload,
                          (SELECT count(*) FROM versions WHERE owner=?)
                   FROM versions LEFT JOIN version_times USING(owner, revision)
                   WHERE owner=? ORDER BY revision DESC LIMIT 1""", (name, name)
            ).fetchone()
        revision, saved, payload, count = row or (0, None, None, 0)
        data = json.loads(payload) if payload else {"items": [], "logs": []}
        items = [i for i in data["items"] if not i.get("archived")]
        return {
            "revision": revision, "updatedAt": saved, "versions": count,
            "inbox": sum(i["kind"] == "收件箱" for i in items),
            "pending": sum(i["kind"] == "待办" and not i["done"] and not i.get("skipped") for i in items),
            "ideas": sum(i["kind"] == "灵感" for i in items),
            "logs": len(data["logs"]),
            "backup": backup_status(report, int(time.time())),
        }

    registry.install(api, overview)
    api.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["GET", "PUT", "POST"],
        allow_headers=["Authorization", "Content-Type"],
        expose_headers=["X-TimeIsle-Schema", "X-TimeIsle-Tags", "X-TimeIsle-Files", "X-TimeIsle-Originals",
                        "X-TimeIsle-Planning", "X-TimeIsle-Study", "X-TimeIsle-Focus", "X-TimeIsle-Version",
                        "X-TimeIsle-Records", "X-TimeIsle-Plan-Extended"],
    )

    def owner(response: Response, auth: HTTPAuthorizationCredentials | None = Depends(bearer)):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-TimeIsle-Schema"] = "2"
        response.headers["X-TimeIsle-Records"] = "1"
        response.headers["X-TimeIsle-Tags"] = "1"
        response.headers["X-TimeIsle-Files"] = "1"
        response.headers["X-TimeIsle-Originals"] = "1"
        response.headers["X-TimeIsle-Planning"] = "1"
        response.headers["X-TimeIsle-Plan-Extended"] = "1"
        response.headers["X-TimeIsle-Study"] = "1"
        response.headers["X-TimeIsle-Focus"] = "1"
        response.headers["X-TimeIsle-Version"] = "0.5.1"
        if auth and auth.credentials.isascii():
            name = registry.lookup(auth.credentials, touch=True)
            if name:
                return name
        raise HTTPException(401, "unauthorized")

    def transact(name: str, accept: str, body: bytearray | None = None, base: int = 0):
        with closing(sqlite3.connect(path, timeout=10)) as db, db:
            if body is not None:
                db.execute("BEGIN IMMEDIATE")
            revision, raw = image_parts.current(db, name)
            current = json.loads(raw)
            if body is not None:
                # Older clients must not silently replace a version containing attachments.
                image_parts.check_client(current, accept)
                try:
                    value = json.loads(body)
                    if not isinstance(value, dict):
                        raise ValueError("invalid commit")
                    used = set()
                    uploads = value.pop("originals", {})
                    if uploads:
                        image_parts.purge(db)
                    if "parts" in value or "records" in value:
                        if value.get("space") != name or value.get("revision") != revision:
                            raise HTTPException(409, "revision_changed")
                        if "records" in value:
                            expand_records(value, current)
                        else:
                            value = image_parts.unpack(db, name, current, value, used)
                    commit = Commit.model_validate(value)
                except (ValueError, RecursionError, OverflowError):
                    raise HTTPException(422, "invalid_workspace") from None
                if commit.space != name or commit.revision != revision:
                    raise HTTPException(409, "revision_changed")
                # A completed session cannot be active in the same revision.
                # Check only writes so older snapshots remain readable for repair.
                active = commit.data.timer
                if active and any(
                    not log.manual and log.tid == active.id and
                    (log.time == active.begin or log.id == f"session-{active.begin}-{active.id}")
                    for log in commit.data.logs
                ):
                    raise HTTPException(422, "session_already_finished")
                payload = commit.data.model_dump_json(exclude_unset=True)
                if len(payload.encode()) > LIMIT:
                    raise HTTPException(413, "workspace_too_large")
                updated = json.loads(payload)
                image_parts.check_client(updated, accept)
                if updated != current:
                    revision += 1
                    try:
                        originals.commit(db, name, revision, updated, current, uploads, used)
                    except (ValueError, OverflowError):
                        raise HTTPException(422, "invalid_original") from None
                    db.executemany("DELETE FROM incoming_parts WHERE owner=? AND digest=?",
                                   [(name, key) for key in used])
                    current = updated
                    db.execute("INSERT INTO versions VALUES(?,?,?)", (name, revision, payload))
                    db.execute(
                        "INSERT OR REPLACE INTO version_times VALUES(?,?,?)",
                        (name, revision, time.time_ns() // 1_000_000),
                    )
                    db.execute(
                        "DELETE FROM version_times WHERE owner=? AND revision<=?",
                        (name, revision - 10),
                    )
                    db.execute(
                        "DELETE FROM versions WHERE owner=? AND revision<=?", (name, revision - 10)
                    )
                    # Leave headroom below the 512 MiB encrypted archive ceiling.
                    total, = db.execute("""SELECT coalesce(sum(length(body)),0) +
                        (SELECT sum(length(cast(payload AS blob))) FROM versions) FROM originals""").fetchone()
                    if total > ARCHIVE_BUDGET:
                        raise HTTPException(413, "archive_capacity")
            prior = None
            if body is None and 0 < base <= revision:
                if base == revision:
                    prior = raw
                else:
                    row = db.execute("SELECT payload FROM versions WHERE owner=? AND revision=?",
                                     (name, base)).fetchone()
                    if row:
                        prior = row[0]
        head = image_parts.response(
            {"space": name, "revision": revision, "data": current}, accept
        )
        if prior is not None:
            try:
                previous = current if base == revision else json.loads(prior)
                return record_download(head, previous, base)
            except (ValueError, TypeError, KeyError, RecursionError, OverflowError):
                # Missing or unusable history must not block a valid ordinary read.
                pass
        return head

    @api.get("/api/v1/workspace/history")
    def history(name: str = Depends(owner)):
        with closing(sqlite3.connect(path, timeout=10)) as db:
            versions = [
                {"revision": number, "savedAt": saved, "bytes": size}
                for number, saved, size in db.execute(
                    """SELECT v.revision,t.saved_at,length(cast(v.payload as blob))
                    FROM versions v LEFT JOIN version_times t USING(owner,revision)
                    WHERE v.owner=? ORDER BY v.revision DESC LIMIT 10""",
                    (name,),
                )
            ]
        return {"space": name, "revision": versions[0]["revision"] if versions else 0,
                "versions": versions}

    @api.get("/api/v1/workspace/history/{number}")
    def historical(number: int, request: Request, name: str = Depends(owner)):
        if not 0 < number <= 9007199254740991:
            raise HTTPException(404, "version_unavailable")
        with closing(sqlite3.connect(path, timeout=10)) as db:
            row = db.execute(
                "SELECT payload FROM versions WHERE owner=? AND revision=?", (name, number)
            ).fetchone()
        if not row:
            raise HTTPException(404, "version_unavailable")
        return image_parts.response(
            {"space": name, "revision": number, "data": json.loads(row[0])},
            request.headers.get("accept", ""),
        )

    @api.get("/api/v1/workspace/revision")
    def revision(name: str = Depends(owner)):
        with closing(sqlite3.connect(path, timeout=10)) as db:
            number, = db.execute(
                "SELECT COALESCE(MAX(revision),0) FROM versions WHERE owner=?", (name,)
            ).fetchone()
        return {"space": name, "revision": number}

    @api.get("/api/v1/workspace")
    def read(request: Request, name: str = Depends(owner)):
        # Query only the revision. The owner always comes from the verified token.
        hint = request.query_params.get("recordsFrom", "")
        base = int(hint) if 0 < len(hint) <= 16 and hint.isascii() and hint.isdecimal() else 0
        return transact(name, request.headers.get("accept", ""), base=base)

    async def bounded(request: Request, limit: int):
        buffer = bytearray()
        async for chunk in request.stream():
            if len(buffer) + len(chunk) > limit:
                raise HTTPException(413, "workspace_too_large")
            buffer.extend(chunk)
        return buffer

    @api.post("/api/v1/workspace/parts")
    async def parts(request: Request, name: str = Depends(owner)):
        try:
            op = image_parts.Transfer.model_validate_json(await bounded(request, 5 * image_parts.SIZE))
        except ValidationError:
            raise HTTPException(422, "invalid_transfer") from None
        result = await run_in_threadpool(image_parts.transfer, path, name, op,
                                         request.headers.get("accept", ""))
        return {"space": name, "revision": op.revision, **result}

    @api.put("/api/v1/workspace")
    async def update(request: Request, name: str = Depends(owner)):
        return await run_in_threadpool(
            transact, name, request.headers.get("accept", ""),
            await bounded(request, LIMIT),
        )

    return api


def factory():
    devices = json.loads(os.environ["TIMEISLE_DEVICES"])
    allowed = os.getenv(
        "TIMEISLE_ORIGINS", "http://tauri.localhost,https://tauri.localhost,tauri://localhost"
    )
    origins = [origin.strip() for origin in allowed.split(",") if origin.strip()]
    if "*" in origins:
        raise ValueError("Configure explicit client origins")
    path = Path(os.environ["TIMEISLE_DB"]).resolve()
    web = Path(__file__).resolve().parents[1] / "client" / "dist"
    if path.is_relative_to(web):
        raise ValueError("Keep the database outside the public web folder")
    report = os.getenv("TIMEISLE_BACKUP_REPORT")
    app = create_app(path, devices, origins, Path(report) if report else None)
    if os.getenv("TIMEISLE_SERVE_WEB") == "1":
        from fastapi.staticfiles import StaticFiles

        app.mount("/", StaticFiles(directory=web, html=True))
    return app
