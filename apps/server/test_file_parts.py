"""Attachment validation, HTTP compatibility and recovery on disposable workspaces."""
import base64
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch
from urllib.request import ProxyHandler, Request, build_opener

from copy_workspace import copy_workspace
from image_parts import FILE_LIMIT, FILE_MEDIA, MEDIA, SIZE, digest, pack
from test_workspace import Server
from verify_backup import verify_backup
from workspace import Attachment, Item


ROW = dict(id="reference", title="电路", kind="资料库", note="", date="", min=0,
           dir="", pool="", done=False, repeat=False, energy=1, project="", created="2026-12-21")
FULL = "application/json, " + FILE_MEDIA


def file(name, content):
    return {"name": name, "body": base64.b64encode(content).decode("ascii")}


def payload(files, revision=0):
    item = dict(ROW, files=files) if files else ROW
    data = dict(items=[item], logs=[], timer=None, pools=[], dirs=[], dark=False)
    return dict(space="one", revision=revision, data=data)


class AttachmentValidation(unittest.TestCase):
    def test_supported_files_and_boundaries(self):
        for name, data in (
            ("电路.PDF", b"%PDF-1.7"), ("课件.png", b"\x89PNG\r\n\x1a\n"),
            ("练习.JPG", b"\xff\xd8\xff"), ("笔记.jpeg", b"\xff\xd8\xff"),
            ("草图.webp", b"RIFFxxxxWEBP"), ("文章.md", "正文".encode()),
            ("📎" * 116 + ".txt", b"x" * FILE_LIMIT),
            *((f"演示.{ext}", b"PK\x03\x04") for ext in ("docx", "xlsx", "pptx")),
        ):
            obj = file(name, data)
            self.assertEqual(Attachment.model_validate(obj).model_dump(), obj)
        files = [file(f"{n}.txt", str(n).encode()) for n in range(9)]
        self.assertEqual(len(Item(**ROW, files=files[:8]).files), 8)
        for bad in (None, [], files, [files[0], dict(files[0], name="另存.txt")]):
            with self.assertRaises(ValueError):
                Item(**ROW, files=bad)
        with self.assertRaises(ValueError):
            Attachment.model_validate(file("超限.txt", b"x" * (FILE_LIMIT + 1)))
        self.assertNotIn("files", Item(**ROW).model_dump(exclude_unset=True))

    def test_names_encodings_and_signatures(self):
        for name in ("a.txt ", " a.txt", "a.txt\n", "a\0.txt", "a\x85.txt", "a\u202e.txt",
                     "a\ufeff.txt", "COM¹.txt", "con .old.txt", "lpt2.txt", "conout$.txt",
                     ".txt", " .. .txt", "../a.txt", "a\\b.txt", "a:b.txt", "a?.txt", "a",
                     "bad.exe", "a" * 117 + ".txt"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                Attachment.model_validate(file(name, b"ok"))
        for bad in (file("a.pdf", b"oops"), file("a.webp", b"RIFFxxxx"),
                    file("a.xlsx", b"PK"), file("a.md", b"\xff"), file("a.txt", b"\0"),
                    {"body": "YQ==", "name": "a.txt", "path": "not-allowed"}):
            with self.assertRaises(ValueError):
                Attachment.model_validate(bad)
        for body in ("", "YQ==\n", "YR==", "YQ====", "!!!!", "xxxxÿ"):
            with self.assertRaises(ValueError):
                Attachment(name="a.txt", body=body)


class AttachmentHTTP(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.server = self.enterContext(Server(folder))
        self.a, self.b, self.other = self.server.keys
        self.file = file("课程.pdf", b"%PDF-1.7\n" + b"1" * SIZE)

    def parts(self, action, revision=0, key=None, space="one", accept=FILE_MEDIA, **fields):
        op = dict(action=action, revision=revision, space=space, **fields)
        return self.server.call(key or self.a, op, "/parts", accept)

    def test_legacy_protection_and_capability(self):
        request = Request(self.server.url + "/api/v1/workspace", headers={
            "Origin": "https://tauri.localhost", "Authorization": "Bearer " + self.a,
            "Accept": FILE_MEDIA,
        })
        with build_opener(ProxyHandler({})).open(request, timeout=4) as r:
            self.assertEqual(r.headers["X-TimeIsle-Files"], "1")
            self.assertIn("X-TimeIsle-Files", r.headers["Access-Control-Expose-Headers"])
        data = payload([self.file])
        call = self.server.call
        self.assertEqual(call(self.a, data, accept=MEDIA)[0], 426)
        self.assertEqual(call(self.a, data, accept=FULL), (200, dict(data, revision=1)))
        for old in ("application/json", MEDIA):
            self.assertEqual(call(self.b, accept=old)[0], 426)
            self.assertEqual(call(self.b, payload([], 1), accept=old)[0], 426)
            self.assertEqual(call(self.b, suffix="/history/1", accept=old)[0], 426)
        self.assertEqual(call(self.b, accept=FULL)[1], dict(data, revision=1))
        self.assertEqual(call(self.b, payload([], 1), accept=FILE_MEDIA)[0], 200)
        self.assertEqual(call(self.a), (200, payload([], 2)))
        self.assertEqual(call(self.b, suffix="/history/1", accept=FULL)[1], dict(data, revision=1))
        self.assertEqual(call(self.other, suffix="/history/1", accept=FULL)[0], 404)

    def test_resume_dedup_history_and_backup(self):
        data = payload([self.file])
        data["data"]["items"].append(dict(ROW, id="duplicate", files=[self.file]))
        manifest, parts = pack(data["data"])
        commit = dict(data, data=manifest, parts="image-v1")
        keys = list(parts)
        self.assertEqual(len(keys), 2)
        self.assertEqual(self.parts("stage", parts={keys[0]: parts[keys[0]]})[0], 200)
        self.assertEqual(self.server.call(self.a, commit, accept=FILE_MEDIA)[0], 409)
        self.assertEqual(self.server.call(self.a)[1]["revision"], 0)
        self.assertEqual(self.parts("missing", key=self.b, hashes=keys)[1]["missing"], keys[1:])
        self.assertCountEqual(
            self.parts("missing", key=self.other, space="two", hashes=keys)[1]["missing"], keys)
        self.assertEqual(self.parts("stage", parts={keys[1]: parts[keys[1]]})[0], 200)
        self.assertEqual(self.server.call(self.b, commit, accept=FILE_MEDIA), (200, dict(commit, revision=1)))
        self.assertEqual(self.parts("missing", 1, hashes=keys)[1]["missing"], [])
        self.assertEqual(self.parts("read", 1, hashes=keys, accept=MEDIA)[0], 426)
        self.assertEqual(self.parts("read", 1, hashes=keys, key=self.other)[0], 409)
        self.assertEqual(self.server.call(self.a, payload([], 1), accept=FILE_MEDIA)[0], 200)
        self.assertEqual(self.parts("read", 2, hashes=keys)[0], 404)
        self.assertEqual(self.parts("read", 1, key=self.b, hashes=keys)[1]["parts"], parts)
        marker = file("未提交.txt", "未提交".encode())["body"]
        self.assertEqual(self.parts("stage", 2, parts={digest(marker): marker})[0], 200)
        backup = self.server.path.with_name("copy.db")
        self.assertEqual(copy_workspace(self.server.path, backup), 2)
        self.assertEqual(verify_backup(backup), 2)
        with closing(sqlite3.connect(backup)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM incoming_parts").fetchone()[0], 0)
            raw = db.execute("SELECT payload FROM versions WHERE revision=1").fetchone()[0]
            self.assertEqual(json.loads(raw), data["data"])

    def test_malformed_file_manifest_rolls_back_staged_parts(self):
        valid = file("first.txt", b"hello")
        parts = {digest(valid["body"]): valid["body"]}
        token = {"sha": next(iter(parts))}
        self.assertEqual(self.parts("stage", parts=parts)[0], 200)
        for body in ([], ["a"], [token] * 23, [dict(token, extra=1)], [token, token], [None]):
            bad = payload([dict(valid, body=body)])
            self.assertEqual(self.server.call(self.a, dict(bad, parts="image-v1"), accept=FILE_MEDIA)[0], 422)
        wrong_type = payload([{"name": "a.pdf", "body": [token]}])
        self.assertEqual(self.server.call(self.a, dict(wrong_type, parts="image-v1"), accept=FILE_MEDIA)[0], 422)
        self.assertEqual(self.parts("missing", hashes=list(parts))[1]["missing"], [])
        self.assertEqual(self.server.call(self.a)[1]["revision"], 0)

    def test_manifest_accounts_for_every_reference(self):
        data = payload([self.file])
        data["data"]["items"].append(dict(ROW, id="duplicate", files=[self.file]))
        manifest, parts = pack(data["data"])
        commit = dict(data, data=manifest, parts="image-v1")
        self.assertEqual(self.parts("stage", parts=parts)[0], 200)
        with patch("image_parts.LIMIT", len(self.file["body"]) + 1024):
            self.assertEqual(self.server.call(self.a, commit, accept=FILE_MEDIA)[0], 413)
        self.assertEqual(self.server.call(self.a)[1]["revision"], 0)
        self.assertEqual(self.parts("missing", hashes=list(parts))[1]["missing"], [])
