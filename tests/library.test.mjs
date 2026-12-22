import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import {
  editableItem,
  originalUrl,
  webUrl,
  duplicateOf,
  compactSource,
  markdownFile,
  readingState,
  relatedItems,
  findItems,
} from "../apps/client/src/library.ts";
import { backup, parseBackup, checked } from "../apps/client/src/backup.ts";
import { organize, undoOrganization } from "../apps/client/src/inbox.ts";
import { reconcile } from "../apps/client/src/sync.ts";
const original = make("资料库", "水彩", {
  url: "https://Example.org:443/lesson",
  note: "先画远山",
  reading: true,
  category: "绘画",
});
const note = make("笔记", "色卡", {
  source: original.id,
  note: "## 叠色\n\n~~~ts\nconst Blue = 3\n~~~\n\n|群青|赭石|\n|---|---|",
});
test("I03 兼容旧资料，按规范化链接提示重复，保留查询与锚点", () => {
  const legacy = make("资料库", "教程", { note: "https://example.org/lesson" });
  assert.equal(originalUrl(legacy), originalUrl(original));
  assert.equal(editableItem(legacy).url, legacy.note);
  assert.equal(editableItem(legacy).note, "");
  assert.equal(duplicateOf(legacy, [original]), original);
  assert.equal(duplicateOf(original, [original]), undefined);
  assert.equal(
    duplicateOf({ ...legacy, url: legacy.note + "?part=1#intro" }, [original]),
    undefined,
  );
  for (const input of [
    "file:///tmp/secret",
    "javascript:alert(1)",
    "data:text/html,foo",
    "https://user:pass@example.org/",
    "https://",
    "https://example.org/a b",
  ])
    assert.equal(webUrl(input), "");
  assert.equal(readingState(legacy), "未读");
  assert.equal(readingState(original), "在读");
  assert.equal(readingState({ ...original, done: true }), "已读");
});
test("I03 中文、全角英文、来源与正文组合搜索，关联双向可见", () => {
  const idea = make("灵感", "颜料实验", { links: [note.id] });
  const items = [idea, original, note];
  assert.deepEqual(findItems(items, "水彩 群青 ＢＬＵＥ"), [note]);
  assert.deepEqual(findItems(items, "绘画 lesson"), [original]);
  assert.deepEqual(relatedItems(note, items), [idea]);
  assert.deepEqual(relatedItems(idea, items), [note]);
  assert.deepEqual(relatedItems(original, items), [note]);
});
test("I03 多图与代码原文往返，保存备份后附件和分类完整", async () => {
  const image = "data:image/png;base64,YWJj";
  const text = note.note + "\n![1](" + image + ")\n![2](" + image + ")";
  const md = compactSource(text);
  assert.ok(!md.text.includes("base64"));
  assert.equal(md.restore(md.text), text);
  const d = { ...seed(), items: [original, { ...note, note: text }], logs: [] };
  const { data } = await parseBackup(await backup(d));
  assert.deepEqual(data.items, d.items);
  assert.equal(markdownFile(data.items[1]), text);
  assert.ok(markdownFile({ ...note, image }).includes(image));
  for (const invalid of [
    { url: "file:///x" },
    { links: [note.id, note.id] },
    { reading: 1 },
    { category: 3 },
  ])
    assert.throws(() =>
      checked({ ...d, items: [{ ...original, ...invalid }] }),
    );
});
test("关联新增待办后阻止撤销，分类和正文可独立同步", () => {
  const inbox = make("收件箱", "练习");
  const result = organize([inbox], [{ original: inbox, to: "待办" }]);
  const linked = { ...note, links: [result.items[0].id] };
  assert.equal(
    undoOrganization(
      { ...seed(), items: [...result.items, linked] },
      result.undo,
    ),
    null,
  );
  const base = { ...seed(), items: [original] };
  const merged = reconcile(
    { ...base, items: [{ ...original, category: "练习" }] },
    { ...base, items: [{ ...original, note: "新批注" }] },
    base,
  );
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.data.items[0].category, "练习");
  assert.equal(merged.data.items[0].note, "新批注");
});
