import test from "node:test";
import assert from "node:assert/strict";
import {
  createCipheriv,
  createDecipheriv,
  pbkdf2Sync,
  randomBytes,
} from "node:crypto";
import {
  createDiary,
  diaryBackupLimit,
  diaryKey,
  importDiary,
  sealDiary,
  unlockDiary,
} from "../apps/client/src/diaryVault.ts";

// Interoperability fixture built separately with Node's classic crypto API.
const metadata = {
  format: "TimeIsleDiary",
  version: 1,
  kdf: "PBKDF2-SHA256",
  iterations: 600000,
  cipher: "AES-256-GCM",
};
const aad = Buffer.from(JSON.stringify(metadata));
const password = "  合成日记测试用的长口令🌱  ";
const salt = randomBytes(16);
const key = pbkdf2Sync(password, salt, 600000, 32, "sha256");
const row = {
  day: "2024-02-29",
  text: "  合成内容 🌱\n第二行，不修剪。  ",
  updated: 1709164800000,
};
function fixture(entries) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const bytes = Buffer.concat([
    cipher.update(JSON.stringify(entries), "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return JSON.stringify({
    ...metadata,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    ciphertext: bytes.toString("base64"),
  });
}
function decode(raw) {
  const file = JSON.parse(raw);
  const bytes = Buffer.from(file.ciphertext, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(file.iv, "base64"),
  );
  decipher.setAAD(aad);
  decipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(
    Buffer.concat([
      decipher.update(bytes.subarray(0, -16)),
      decipher.final(),
    ]).toString("utf8"),
  );
}
const raw = fixture([row]);
test("A08d 日记文件双向互操作，日期、更新时间、正文均不出现在密文之外", async (t) => {
  assert.equal(diaryKey, "private-diary-v1");
  assert.equal(diaryBackupLimit, 16 * 1024 * 1024);
  const derive = crypto.subtle.deriveKey.bind(crypto.subtle);
  let source, derived;
  t.mock.method(crypto.subtle, "deriveKey", async (...args) => {
    source = args[1];
    derived = await derive(...args);
    return derived;
  });
  const session = await unlockDiary(raw, password);
  assert.equal(source.extractable, false);
  assert.equal(derived.extractable, false);
  assert.equal(derived.algorithm.name, "AES-GCM");
  assert.equal(derived.algorithm.length, 256);
  assert.deepEqual(session.entries, [row]);
  assert.equal(session.raw, raw);
  const entries = [
    row,
    { day: "2026-12-31", text: "并发编辑的草稿", updated: 1800000000000 },
  ];
  const [draft, second] = await Promise.all([
    sealDiary(session, entries),
    sealDiary(session, entries),
  ]);
  assert.deepEqual(decode(draft), entries);
  const file = JSON.parse(draft);
  assert.equal(file.salt, salt.toString("base64"));
  assert.equal(Buffer.from(file.iv, "base64").length, 12);
  assert.notEqual(file.iv, JSON.parse(raw).iv);
  assert.notEqual(file.iv, JSON.parse(second).iv);
  for (const plain of [
    password,
    row.day,
    String(row.updated),
    "合成内容",
    "并发编辑的草稿",
    "updated",
  ])
    assert.ok(!draft.includes(plain));
  assert.deepEqual(session.entries, [row]);
  assert.equal(session.raw, raw);
  assert.deepEqual(decode(await sealDiary(session, [])), []);
  await assert.rejects(
    sealDiary({ ...session, raw: second }, entries),
    /重新解锁/,
  );
});

test("A08d 错误密码、内容受损、非法参数和旧版备份均不能导入", async () => {
  const file = JSON.parse(raw);
  const body = Buffer.from(file.ciphertext, "base64");
  body[0] ^= 1;
  await assert.rejects(unlockDiary(raw, password.trim()), /密码不正确或.*损坏/);
  await assert.rejects(
    importDiary(
      JSON.stringify({ ...file, ciphertext: body.toString("base64") }),
      password,
    ),
    /密码不正确或.*损坏/,
  );
  for (const change of [
    { version: 2 },
    { format: "TimeIsle" },
    { iterations: 1 },
    { cipher: "AES-CBC" },
    { kdf: "other" },
    { salt: "!" },
    { iv: "AAAA" },
    { ciphertext: file.ciphertext + " " },
    { unknown: true },
  ])
    await assert.rejects(
      unlockDiary(JSON.stringify({ ...file, ...change }), password),
      /格式无效/,
    );
  for (const invalid of ["", " ", "{", "null", "[]"])
    await assert.rejects(unlockDiary(invalid, password), /格式无效/);
  await assert.rejects(
    unlockDiary("a".repeat(diaryBackupLimit + 1), password),
    /16 MiB/,
  );
  await assert.rejects(
    unlockDiary("字".repeat(6 * 1024 * 1024), password),
    /16 MiB/,
  );
});

test("A08d 解锁和封存共用严格条目验证，拒绝非法日历日、重复日期、额外字段和异常时间", async () => {
  const session = await unlockDiary(raw, password);
  const duplicate = [row, { ...row, text: "相同日期" }];
  await assert.rejects(unlockDiary(fixture(duplicate), password), /重复日期/);
  await assert.rejects(
    unlockDiary(fixture([{ ...row, day: "2025-02-29" }]), password),
    /日期无效/,
  );
  await assert.rejects(sealDiary(session, duplicate), /重复日期/);
  for (const day of [
    "2024-2-29",
    "2024-00-01",
    "2024-02-30",
    "0000-01-01",
    "2026-12-31T12:00:00",
  ]) {
    await assert.rejects(sealDiary(session, [{ ...row, day }]), /日期无效/);
  }
  for (const updated of [-1, NaN, "1", 1.5, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(
      sealDiary(session, [{ ...row, updated }]),
      /更新时间无效/,
    );
  }
  for (const malformed of [
    null,
    {},
    [null],
    [{ ...row, extra: true }],
    [{ text: "缺字段" }],
  ]) {
    await assert.rejects(sealDiary(session, malformed), /格式无效/);
  }
  const text = "🌱".repeat(15000);
  assert.equal(
    decode(await sealDiary(session, [{ ...row, text }]))[0].text,
    text,
  );
  for (const invalid of ["  ", text + "a", 1, null]) {
    await assert.rejects(
      sealDiary(session, [{ ...row, text: invalid }]),
      /30000/,
    );
  }
  const large = Array.from({ length: 145 }, (_, i) => ({
    day: 2000 + i + "-01-01",
    text: "笔".repeat(30000),
    updated: 0,
  }));
  await assert.rejects(sealDiary(session, large), /16 MiB/);
});

test("A08d 密码长度按字符计算，不裁剪或替换输入", async () => {
  for (const bad of [
    "🌱".repeat(11),
    "a".repeat(257),
    " ".repeat(20),
    "a".repeat(12) + "\ud800",
  ]) {
    await assert.rejects(createDiary(bad), /12 到 256/);
  }
  for (const ok of ["🌱".repeat(12), "a".repeat(256)]) {
    await assert.rejects(unlockDiary(raw, ok), /密码不正确/);
  }
});
