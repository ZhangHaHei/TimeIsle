import test from "node:test";
import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import {
  backup,
  parseBackup,
  fitsAttachments,
  checked,
  LIMIT,
} from "../apps/client/src/backup.ts";
import {
  buildIndex,
  lookup,
  initialFilters,
} from "../apps/client/src/search.ts";
import { findItems } from "../apps/client/src/library.ts";
import { organize } from "../apps/client/src/inbox.ts";
import { complete } from "../apps/client/src/planning.ts";
import { recycle, restore } from "../apps/client/src/trash.ts";
import {
  fileMedia,
  partSize,
  packImages,
  receiveImages,
  sendImages,
} from "../apps/client/src/imageParts.ts";
import {
  reconcile,
  exchange,
  incompatible,
  syncOnce,
} from "../apps/client/src/sync.ts";
const text = (name, value) => ({
  name,
  body: Buffer.from(value).toString("base64"),
});
const pdf = text(
  "琴谱-简版.PDF",
  "%PDF-1.4\n" + "X".repeat(partSize) + "\n%%EOF",
);
const memo = text("乐曲笔记.md", "内容不参与索引");
const item = make("收件箱", "周末练习", { files: [pdf, memo] });
const data = {
  items: [item],
  logs: [],
  dirs: [],
  pools: [],
  dark: false,
  timer: null,
};
const base = { ...data, items: [{ ...item, files: undefined }] };
const endpoint = "https://test.invalid";
const point = { space: "work", revision: 1 };
test("LIB-002 文件收件转行动时保留唯一来源，周期不复制原件，备份和回收站往返", async () => {
  const result = organize(data.items, [{ original: item, to: "待办" }]);
  const [todo, source] = result.items;
  assert.equal(source.kind, "资料库");
  assert.equal(todo.source, source.id);
  assert.ok(!todo.files);
  assert.deepEqual(source.files, item.files);
  const task = { ...todo, files: [memo], date: "2026-12-27", cadence: "daily" };
  const [next, done] = complete([task, source], task, task.date);
  assert.equal(next.source, source.id);
  assert.equal(next.series, task.id);
  assert.ok(!next.files);
  assert.deepEqual(done.files, [memo]);
  const value = { ...data, items: result.items };
  const bin = recycle(value, [source], []);
  assert.ok(!(await backup(bin)).includes(memo.body));
  const restored = restore(bin, bin.trash).data;
  const copy = (await parseBackup(await backup(restored))).data;
  assert.deepEqual(
    copy.items.find((i) => i.id === todo.source).files,
    item.files,
  );
  assert.throws(() =>
    checked({
      ...data,
      items: [{ ...item, files: [{ ...pdf, name: "../x.pdf" }] }],
    }),
  );
  assert.throws(() => checked({ ...data, items: [{ ...item, files: null }] }));
  assert.doesNotThrow(() => checked(base));
});
test("按文件名及含附件筛选，搜索索引不含文档内容或编码", () => {
  assert.deepEqual(findItems([item], "简版.pdf"), [item]);
  const index = buildIndex([item, make("灵感", "别的条目")], []);
  assert.deepEqual(
    lookup(
      index,
      { ...initialFilters, query: "乐曲笔记", shortcut: "含附件" },
      [],
      "2026-12-27",
    ).map((h) => h.record),
    [item],
  );
  assert.ok(!index[0].text.includes(memo.body.toLowerCase()));
  assert.ok(!index[0].text.includes("内容不参与索引"));
});
test("附件与其他字段独立合并，文件冲突显示名称和大小，保留两端下载内容", () => {
  const other = {
    ...data,
    items: [{ ...item, files: [text("课件.txt", "新版本")] }],
  };
  const plan = reconcile(data, other, base);
  assert.equal(plan.conflicts.length, 1);
  assert.match(plan.conflicts[0].local, /乐曲笔记.md/);
  assert.match(plan.conflicts[0].remote, /课件.txt/);
  assert.ok(!plan.conflicts[0].local.includes(memo.body));
  assert.deepEqual(plan.conflicts[0].files.local, item.files);
  assert.deepEqual(plan.conflicts[0].files.remote, other.items[0].files);
  const both = reconcile(
    data,
    { ...base, items: [{ ...base.items[0], title: "周日练习" }] },
    base,
  );
  assert.equal(both.conflicts.length, 0);
  assert.equal(both.data.items[0].title, "周日练习");
  assert.deepEqual(both.data.items[0].files, item.files);
});
test("保存文件前按整个 UTF-8 快照检查容量，超限仍可清理", () => {
  assert.ok(fitsAttachments(base, data));
  const huge = { ...item, note: "字".repeat(Math.ceil(LIMIT / 3)) };
  assert.equal(fitsAttachments(base, { ...data, items: [huge] }), false);
  assert.equal(fitsAttachments(data, { ...data, dirs: [huge.note] }), false);
  assert.ok(
    fitsAttachments(
      { ...data, items: [huge] },
      { ...data, items: [{ ...huge, files: [memo] }] },
    ),
  );
});
test("S04a 附件按内容切片，重试只补缺片，下载篡改或非法引用不能进入快照", async () => {
  const mixed = {
    ...data,
    items: [
      item,
      make("笔记", "另一处", { files: [{ ...pdf, name: "副本.pdf" }] }),
    ],
  };
  const packed = await packImages(mixed);
  assert.equal(packed.parts.size, 3);
  assert.ok(!JSON.stringify(packed.data).includes(pdf.body));
  const [a, b, c] = packed.parts.keys();
  const stored = [];
  await sendImages(packed.parts, async (op) => {
    if (op.action === "missing") return { missing: [c] };
    stored.push(...Object.keys(op.parts));
    return { stored };
  });
  assert.deepEqual(stored, [c]);
  const local = { ...base, items: [{ ...item, files: [pdf] }] };
  const value = await receiveImages(
    structuredClone(packed.data),
    local,
    async (op) => {
      assert.deepEqual(op.hashes, [c]);
      return { parts: { [c]: packed.parts.get(c) } };
    },
  );
  assert.deepEqual(checked(value), mixed);
  await assert.rejects(
    receiveImages(structuredClone(packed.data), undefined, async () => ({
      parts: { [a]: packed.parts.get(b) },
    })),
    /校验/,
  );
  for (const body of [
    [],
    [{ sha: a, extra: 1 }],
    [memo.body],
    [{ sha: "broken" }],
    Array(23).fill({ sha: a }),
  ]) {
    const bad = structuredClone(packed.data);
    bad.items[0].files[0].body = body;
    await assert.rejects(
      receiveImages(bad, undefined, () =>
        assert.fail("invalid reference reached network"),
      ),
      /校验/,
    );
  }
});
test("旧服务在暂存前阻止上传，支持附件的自动同步在仅改标题时不重传原件", async (t) => {
  const old = { ...point, schema: 2, tagsSupported: true, incremental: true };
  assert.equal(incompatible(data, old), true);
  assert.equal(incompatible(base, old), false);
  const current = {
    ...data,
    items: [{ ...item, title: "新标题" }],
    local: { sync: { ...point, endpoint, base: data } },
  };
  const packed = await packImages(data);
  const calls = [];
  const headers = { "X-TimeIsle-Schema": "2", "X-TimeIsle-Files": "1" };
  t.mock.method(globalThis, "fetch", async (_, init) => {
    assert.equal(init.headers.Accept, fileMedia);
    const op = init.body && JSON.parse(init.body);
    calls.push(op?.action || init.method);
    if (op?.action === "missing")
      return Response.json({ ...point, missing: [] }, { headers });
    if (init.method === "PUT") {
      assert.ok(init.body.length < 2048);
      assert.equal(op.parts, "image-v1");
      return Response.json({ ...op, revision: 2 }, { headers });
    }
    return Response.json(
      { ...point, data: packed.data, parts: "image-v1" },
      { headers },
    );
  });
  await assert.rejects(
    exchange(endpoint, "device", { ...old, data }),
    /阻止上传/,
  );
  assert.deepEqual(calls, []);
  const next = await syncOnce(current, "device", new AbortController().signal);
  assert.equal(next.local.sync.revision, 2);
  assert.deepEqual(calls, ["GET", "missing", "PUT"]);
});

test("D03 合成旧库导入、添加附件再备份，保留一千篇笔记、五百份原件与三千次实践", async () => {
  const task = make("待办", "分段练习");
  const notes = Array.from({ length: 1000 }, (_, n) =>
    make("笔记", "第" + n + "节", { links: [task.id], note: "实践记录 " + n }),
  );
  const logs = Array.from({ length: 3000 }, (_, n) => ({
    id: "log-" + n,
    tid: task.id,
    dir: "钢琴",
    title: task.title,
    time: Date.UTC(2025, 0, 1) + n * 3600000,
    sec: 60 + (n % 1000),
    note: "第" + n + "次",
    next: "",
    more: true,
  }));
  const prior = { ...data, items: [task, ...notes], logs, dirs: ["钢琴"] };
  const loaded = (await parseBackup(JSON.stringify(prior))).data;
  const enriched = {
    ...loaded,
    items: loaded.items.map((entry, n) =>
      n % 2
        ? {
            ...entry,
            files: [text("批注-" + n + ".txt", "第" + n + "节".repeat(50))],
          }
        : entry,
    ),
  };
  const copy = (await parseBackup(await backup(enriched))).data;
  assert.equal(copy.items.filter((i) => i.kind === "笔记").length, 1000);
  assert.equal(copy.items.filter((i) => i.files).length, 500);
  assert.deepEqual(copy.items, enriched.items);
  assert.deepEqual(copy.logs, logs);
  const packed = await packImages(copy);
  assert.equal(packed.parts.size, 500);
  let requests = 0;
  const pulled = await receiveImages(
    packed.data,
    loaded,
    async ({ hashes }) => {
      requests++;
      return {
        parts: Object.fromEntries(hashes.map((h) => [h, packed.parts.get(h)])),
      };
    },
  );
  assert.equal(requests, 125);
  assert.deepEqual(checked(pulled), enriched);
});
