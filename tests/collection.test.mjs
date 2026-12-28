import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import { bookmarkKey, duplicateOf } from "../apps/client/src/library.ts";
import { actionFor, organize } from "../apps/client/src/inbox.ts";
import {
  parseLink,
  quickLink,
  similarIdea,
  inspectLinks,
  collectLinks,
  connections,
} from "../apps/client/src/collection.ts";
import { backup, parseBackup } from "../apps/client/src/backup.ts";
import { recycle, restore } from "../apps/client/src/trash.ts";

test("I01 快捷收藏只识别单个有效链接或标题与链接，保留原稿和标签", () => {
  const url = "https://example.org/path?q=1#topic";
  assert.deepEqual(parseLink("  学习资料   " + url), {
    url,
    title: "学习资料",
  });
  assert.deepEqual(parseLink("[学习资料](" + url + ")"), {
    url,
    title: "学习资料",
  });
  assert.deepEqual(parseLink(url), { url, title: url });
  for (const line of [
    "http://",
    "https://user:pwd@example.org",
    "javascript:alert(1)",
    "file:///tmp/a",
    url + " " + url,
    url + " 注释",
    "https://bad host/path",
    "普通文字",
  ])
    assert.equal(parseLink(line), undefined);
  const draft = make("收件箱", "学习资料 " + url, {
    note: "读第三章",
    tags: ["阅读"],
  });
  assert.deepEqual(quickLink(draft), {
    ...draft,
    kind: "资料库",
    title: "学习资料",
    url,
  });
  assert.equal(draft.kind, "收件箱");
  assert.equal(quickLink({ ...draft, kind: "待办" }), undefined);
  assert.equal(quickLink({ ...draft, title: "阅读", note: url }).url, url);
});
test("I03a 比较时忽略推广参数，区分页码、签名和章节，保留原链接", () => {
  const url =
    "https://EXAMPLE.org:443/books?part=2&utm_source=wechat&key=Ab%20C#chapter";
  const other = "https://example.org/books?part=2&key=Ab%20C#chapter";
  assert.equal(bookmarkKey(url), bookmarkKey(other));
  for (const changed of [
    other.replace("2", "3"),
    other.replace("Ab", "ab"),
    other.replace("#chapter", "#2"),
  ])
    assert.notEqual(bookmarkKey(url), bookmarkKey(changed));
  const old = make("资料库", "旧收藏", { note: other });
  assert.equal(duplicateOf(make("资料库", "新收藏", { url }), [old]), old);
  assert.equal(old.note, other);
});
test("I03a 预览区分库内与同批重复，单独报告无效行，选中项才保存", async () => {
  const library = make("资料库", "已有", { url: "https://example.org/a" });
  const { suggestions, invalid } = inspectLinks(
    [
      "https://example.org/a?utm_medium=x",
      "[教程](https://example.org/b?utm_source=wx)",
      "",
      "文本",
      "https://example.org/b",
      "https://example.org/b#3",
    ].join("\n"),
    [library],
  );
  assert.deepEqual(invalid, [4]);
  assert.equal(suggestions[0].existing, library);
  assert.equal(suggestions[2].repeat, 2);
  const rows = collectLinks(
    suggestions.filter((s) => !s.existing && !s.repeat),
    " 绘画 ",
    "#水彩,#水彩 #晚上",
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].url, "https://example.org/b?utm_source=wx");
  assert.ok(
    rows.every((r) => r.kind === "资料库" && !r.done && r.category === "绘画"),
  );
  assert.deepEqual(rows[0].tags, ["水彩", "晚上"]);
  const { data } = await parseBackup(
    await backup({ ...seed(), items: rows, logs: [] }),
  );
  assert.deepEqual(data.items, rows);
});
test("I01 同名灵感只提示，不改写已归档或已有内容", () => {
  const idea = make("灵感", "钢琴 ABC", { note: "原文" });
  const draft = make("收件箱", "  钢琴   ａｂｃ ");
  assert.equal(similarIdea(draft, [idea]), idea);
  assert.equal(similarIdea(draft, [{ ...idea, archived: true }]), undefined);
  assert.equal(similarIdea({ ...draft, kind: "待办" }, [idea]), undefined);
  assert.equal(idea.note, "原文");
});
test("I02 关联可双向浏览，保留多个行动和项目，重复边与悬空引用不计数", () => {
  const source = make("灵感", "录音", { tags: ["吉他"] });
  const project = actionFor(source, "项目");
  const task = { ...actionFor(source, "待办"), project: project.id };
  const second = actionFor(source, "待办");
  const note = make("笔记", "准备", { links: [source.id, "missing"] });
  source.links = [note.id, task.id];
  const d = {
    ...seed(),
    items: [source, task, second, project, note],
    logs: [],
  };
  const graph = connections(d.items);
  assert.equal(graph.get(source.id).size, 4);
  assert.equal(graph.get(task.id).get(source.id).reason, "原始来源");
  assert.equal(graph.get(project.id).get(task.id).reason, "项目内容");
  assert.equal(graph.get(note.id).size, 1);
  const removed = recycle(d, [source, task], []);
  assert.ok(!connections(removed.items).has(source.id));
  const one = restore(removed, [removed.trash[1]]).data;
  const restored = restore(one, one.trash).data;
  assert.equal(connections(restored.items).get(source.id).size, 4);
  assert.deepEqual(task.tags, source.tags);
});
test("I02 收件箱有效来源进入资料库，普通文字保留为灵感", () => {
  for (const [title, kind] of [
    ["https://example.org", "资料库"],
    ["钢琴", "灵感"],
    ["https://user:pass@example.org", "灵感"],
  ]) {
    const original = make("收件箱", title);
    const value = organize([original], [{ original, to: "待办" }]);
    assert.equal(value.items[1].kind, kind);
    assert.equal(value.items[0].source, original.id);
  }
});

import {
  newCapture,
  captureItems,
  inspectCapture,
} from "../apps/client/src/batchCapture.ts";

test("批量收件比较混合文本、归档记录和网址，保留签名、片段及原始行号", () => {
  const url = "https://example.org/book?sig=A&utm_source=one#p4";
  const items = [
    make("灵感", "ABC 明天", { archived: true }),
    make("资料库", "教材", { url }),
  ];
  const draft = newCapture(
    "  ＡＢＣ  明天\r\n \r\n[教材](https://example.org/book?sig=A#p4)\n笔记 " +
      url.replace("sig=A", "sig=B") +
      "\n练习\n练习 \nhttps://u:p@example.org",
    "#木工 木工 读书",
  );
  const rows = inspectCapture(draft, items);
  assert.deepEqual(
    rows.map((r) => r.selected),
    [false, false, true, true, false, false],
  );
  assert.equal(rows[4].repeat, 5);
  assert.ok(rows[5].review);
  draft.choices.set(0, true);
  const batch = captureItems(draft, items);
  assert.deepEqual(
    batch.map((v) => v.title),
    ["ＡＢＣ  明天", "笔记", "练习"],
  );
  assert.equal(batch[1].note, url.replace("sig=A", "sig=B"));
  assert.deepEqual(batch[0].tags, ["木工", "读书"]);
  assert.ok(batch.every((v) => v.kind === "收件箱" && !v.done));
});
test("整段收件保留中间空行和链接文本，标签过长时整批不写入", () => {
  const draft = newCapture(
    "\n标题\r\n第一段\r\n\r\nhttps://example.org/1\n第二段",
  );
  draft.split = false;
  const [row] = captureItems(draft, []);
  assert.equal(row.title, "标题");
  assert.equal(row.note, "第一段\n\nhttps://example.org/1\n第二段");
  draft.tags = "字".repeat(25);
  assert.throws(() => captureItems(draft, []), /24/);
});
