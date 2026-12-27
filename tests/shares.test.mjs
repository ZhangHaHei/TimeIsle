import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { delivered, planShare } from "../apps/client/src/shares.ts";
import { make } from "../apps/client/src/model.ts";
import {
  originalChanges,
  originalLimit,
  useOriginalStore,
} from "../apps/client/src/files.ts";
import { backup, parseBackup } from "../apps/client/src/backup.ts";
import { recycle } from "../apps/client/src/trash.ts";
import { organize } from "../apps/client/src/inbox.ts";

const base = {
  items: [],
  logs: [],
  dirs: [],
  pools: [],
  timer: null,
  dark: false,
};
const source = "9b05593c-a061-4a2a-ad6d-a36db0d273c7";
const original = "分享的文字";
const sha256 = createHash("sha256").update(original).digest("hex");
const file = { name: "想法.md", size: Buffer.byteLength(original), sha256 };
const batch = [
  source,
  { title: "周末看看", note: "https://example.org", files: [file] },
];

test("P02 同一批只收一次，主动再次分享会单独收件，分流后仍能从待办回到原始附件", () => {
  const data = planShare(base, batch);
  assert.equal(data.items.length, 1);
  const item = data.items[0];
  assert.equal(item.kind, "收件箱");
  assert.equal(item.note, batch[1].note);
  assert.equal(planShare(data, batch), null);
  const repeat = planShare(data, ["45678", batch[1]]);
  assert.equal(repeat.items.length, 2);
  assert.deepEqual(originalChanges(repeat).keep, [sha256]);
  const bin = recycle(data, [item], []);
  assert.equal(delivered(bin, source), true);
  assert.equal(planShare(bin, batch), null);
  const [todo, ref] = organize(data.items, [
    { original: item, to: "待办" },
  ]).items;
  assert.equal(todo.source, ref.id);
  assert.equal(todo.files, undefined);
  assert.deepEqual(ref.files, [file]);
});

test("P02 容量不足、缺件、重复或非法文件名拒绝整批，已存的同内容原件不重复占用", () => {
  const full = {
    ...base,
    items: [
      make("资料库", "满载", {
        files: ["a", "b"].map((x) => ({
          ...file,
          sha256: x.repeat(64),
          size: originalLimit,
        })),
      }),
    ],
  };
  assert.throws(() => planShare(full, batch), /容量/);
  assert.equal(full.items.length, 1);
  const files = [full.items[0].files[0]];
  assert.equal(
    planShare(full, [source, { ...batch[1], files }]).items.length,
    2,
  );
  for (const broken of [
    null,
    [],
    [file, file],
    [file, { ...file, name: "../bad.txt" }],
    [{ name: "x.md", body: "eA==" }],
  ]) {
    assert.throws(
      () => planShare(base, [source, broken && { ...batch[1], files: broken }]),
      /原件/,
    );
  }
  assert.equal(base.items.length, 0);
});
test("P02 原件保留到本机保存成功，紧急导出可以从私有队列取回，工作区无本机路径", async (t) => {
  const data = planShare(base, structuredClone(batch));
  const changes = originalChanges(data);
  assert.deepEqual(changes.queued, { [sha256]: source });
  assert.equal(changes.writes.size, 0);
  assert.equal(JSON.stringify(data.items[0].files).includes(source), false);
  t.after(() => useOriginalStore(undefined));
  useOriginalStore(async (key, id) => {
    assert.equal(key, sha256);
    assert.equal(id, source);
    return new Blob([original]);
  });
  const copy = (await parseBackup(await backup(data))).data;
  assert.deepEqual(copy.items[0].files, [file]);
  assert.equal(await originalChanges(copy).writes.get(sha256).text(), original);
  changes.release();
  assert.deepEqual(originalChanges(data).queued, {});
});
test("P02 继续支持旧单图及文字分享，外部字段不能把文字变成待办", () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const data = planShare(base, [
    source,
    { title: "链接", note: "链接", kind: "待办", image, done: true },
  ]);
  assert.equal(data.items[0].image, image);
  assert.equal(data.items[0].kind, "收件箱");
  assert.equal(data.items[0].done, false);
  const text = planShare(base, [
    source,
    { title: "网址", note: "https://example.org" },
  ]);
  assert.equal(text.items[0].files, undefined);
});
