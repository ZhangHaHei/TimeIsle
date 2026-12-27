"""Immutable attachment originals. Only verified references can enter a version."""
import base64
import hashlib
import json
import re

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

MEDIA = "application/vnd.timeisle.originals-v1+json"
MAX_FILE = 64 * 1024 * 1024
MAX_ACTIVE = 128 * 1024 * 1024
MAX_COUNT = 8192
BLOCK = 192 * 1024
HASH = re.compile("[0-9a-f]{64}")
UNSAFE = re.compile(r'[\x00-\x1f\x7f-\x9f<>:"/\\|?*\u061c\u200e\u200f\u202a-\u202e'
                    r'\u2066-\u2069\ud800-\udfff\ufeff]')
DEVICE = re.compile(r"con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]", re.I | re.ASCII)
SIGNATURES = {
    "pdf": b"%PDF-", "png": b"\x89PNG\r\n\x1a\n",
    "jpeg": b"\xff\xd8\xff", "jpg": b"\xff\xd8\xff",
    "docx": b"PK\x03\x04", "xlsx": b"PK\x03\x04", "pptx": b"PK\x03\x04",
    "webp": b"RIFF", "txt": b"", "md": b"",
}


def extension(name):
    stem, _, ext = name.rpartition(".")
    if (UNSAFE.search(name) or name.strip() != name or not stem.replace(".", "").strip()
            or DEVICE.fullmatch(stem.partition(".")[0].rstrip()) or ext.lower() not in SIGNATURES):
        raise ValueError("invalid attachment name")
    return ext.lower()


def validate_bytes(ext, raw):
    if not raw or not raw.startswith(SIGNATURES[ext]) or (ext == "webp" and raw[8:12] != b"WEBP"):
        raise ValueError("invalid attachment type")
    if ext in ("md", "txt") and "\0" in raw.decode("utf-8"):
        raise ValueError("invalid text attachment")


class Reference(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    name: str = Field(min_length=1, max_length=120)
    size: int = Field(ge=1, le=MAX_FILE)
    sha256: str = Field(pattern="^[0-9a-f]{64}$")

    @model_validator(mode="after")
    def validate_name(self):
        extension(self.name)
        return self


def init(db):
    db.execute("""CREATE TABLE IF NOT EXISTS originals (
        owner TEXT NOT NULL, digest TEXT NOT NULL, body BLOB NOT NULL,
        PRIMARY KEY(owner,digest))""")
    db.execute("""CREATE TABLE IF NOT EXISTS version_originals (
        owner TEXT NOT NULL, revision INTEGER NOT NULL, digest TEXT NOT NULL,
        PRIMARY KEY(owner,revision,digest))""")
    db.execute("CREATE INDEX IF NOT EXISTS original_refs ON version_originals(owner,digest)")


def references(data):
    result = {}
    total = 0
    for item in data["items"]:
        for f in item.get("files", []):
            if "sha256" not in f:
                continue
            key, size = f["sha256"], f["size"]
            if key not in result:
                total += size
                result[key] = (size, set())
            if size != result[key][0] or total > MAX_ACTIVE or len(result) > MAX_COUNT:
                raise ValueError("invalid original size or count")
            result[key][1].add(extension(f["name"]))
    return result


def missing(db, owner, keys):
    return sorted(k for k in keys if not db.execute(
        "SELECT 1 FROM originals WHERE owner=? AND digest=?", (owner, k)).fetchone())


def read_block(db, owner, revision, key, offset):
    # Never expose staged bytes, or a digest absent from this exact version.
    if not HASH.fullmatch(key) or offset % (4 * BLOCK):
        raise HTTPException(422, "invalid_original_range")
    row = db.execute("""SELECT length(body),substr(body,?,?) FROM originals
                     JOIN version_originals USING(owner,digest)
                     WHERE owner=? AND revision=? AND digest=?""",
                     (offset + 1, 4 * BLOCK, owner, revision, key)).fetchone()
    if not row or not row[1]:
        raise HTTPException(404, "unknown_original")
    return {"sha256": key, "offset": offset, "size": row[0],
            "body": base64.b64encode(row[1]).decode("ascii")}


def assemble(db, owner, size, keys, used):
    if keys is None:
        raise HTTPException(409, "missing_original")
    if not isinstance(keys, list) or len(keys) != (size + BLOCK - 1) // BLOCK:
        raise ValueError("invalid block count")
    data = bytearray()
    for key in keys:
        if not isinstance(key, str) or not HASH.fullmatch(key):
            raise ValueError("invalid block")
        row = db.execute("SELECT body FROM incoming_parts WHERE owner=? AND digest=?",
                         (owner, key)).fetchone()
        if not row or hashlib.sha256(row[0].encode("ascii")).hexdigest() != key:
            raise HTTPException(409, "missing_part")
        block = base64.b64decode(row[0], validate=True)
        if len(block) != min(BLOCK, size - len(data)) or base64.b64encode(block).decode() != row[0]:
            raise ValueError("invalid block encoding")
        data.extend(block)
        used.add(key)
    return data


def verify_bytes(key, spec, data):
    size, formats = spec
    if data is None or len(data) != size or hashlib.sha256(data).hexdigest() != key:
        raise ValueError("invalid or missing original")
    for ext in formats:
        validate_bytes(ext, data)


def commit(db, owner, revision, data, previous, uploads, used):
    refs = references(data)
    if not isinstance(uploads, dict) or not uploads.keys() <= refs.keys():
        raise ValueError("unexpected original")
    old = references(previous) if previous else {}
    for key, spec in refs.items():
        # A title edit should not load every unchanged file into memory.
        row = db.execute("SELECT length(body) FROM originals WHERE owner=? AND digest=?",
                         (owner, key)).fetchone()
        if row and row[0] == spec[0] and old.get(key) == spec:
            continue
        if row:
            raw = db.execute("SELECT body FROM originals WHERE owner=? AND digest=?",
                             (owner, key)).fetchone()[0]
            verify_bytes(key, spec, raw)
        else:
            raw = assemble(db, owner, spec[0], uploads.get(key), used)
            verify_bytes(key, spec, raw)
            db.execute("INSERT INTO originals VALUES(?,?,?)", (owner, key, raw))
        del raw
    db.executemany("INSERT INTO version_originals VALUES(?,?,?)",
                   [(owner, revision, k) for k in refs])
    db.execute("DELETE FROM version_originals WHERE owner=? AND revision<=?", (owner, revision - 10))
    db.execute("""DELETE FROM originals WHERE owner=? AND NOT EXISTS
                 (SELECT 1 FROM version_originals v WHERE v.owner=originals.owner
                  AND v.digest=originals.digest)""", (owner,))


def verify_archive(db):
    """Check every historical reference and each unique blob, including its type."""
    found = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='originals'").fetchone()
    expected = {}
    edges = set()
    for owner, rev, raw in db.execute("SELECT owner,revision,payload FROM versions"):
        for key, (size, formats) in references(json.loads(raw)).items():
            edges.add((owner, rev, key))
            saved = expected.setdefault((owner, key), (size, set()))
            if saved[0] != size:
                raise ValueError("inconsistent original size")
            saved[1].update(formats)
    if not found and not edges:
        return
    if not found or edges != set(db.execute("SELECT owner,revision,digest FROM version_originals")):
        raise ValueError("incorrect original references")
    for owner, key, data in db.execute("SELECT owner,digest,body FROM originals"):
        spec = expected.pop((owner, key), None)
        if not spec:
            raise ValueError("unreferenced original")
        verify_bytes(key, spec, data)
    if expected:
        raise ValueError("missing original")
