import test from "node:test";
import assert from "node:assert/strict";
import {
  addFiles,
  originalChanges,
  originalBlob,
  originalLimit,
  separateFiles,
  originalSize,
  validFiles,
} from "../apps/client/src/files.ts";
import {
  receiveOriginals,
  sendOriginals,
} from "../apps/client/src/originalTransfer.ts";
import { openWorkspace } from "../apps/client/src/storage.ts";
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

test("S04c 旧附件仅显式迁移，去重不丢文件名，保留旧备份与来源", async () => {
  const next = {
    ...data,
    items: [
      item,
      { ...item, id: "alias", files: [{ ...memo, name: "另存.txt" }] },
    ],
  };
  assert.equal(JSON.parse(await backup(next)).version, 1);
  const items = await separateFiles(
    (await parseBackup(await backup(next))).data.items,
  );
  assert.equal(items[1].files[0].name, "另存.txt");
  assert.equal(items[1].files[0].sha256, items[0].files[1].sha256);
  assert.equal(
    await (await originalBlob(items[1].files)).text(),
    "内容不参与索引",
  );
  assert.equal(originalChanges({ ...data, items }).writes.size, 2);
  assert.ok(item.files[0].body);
  assert.equal(
    incompatible(
      { ...data, items },
      { ...point, schema: 2, filesSupported: true },
    ),
    true,
  );
  assert.equal(
    incompatible(
      { ...data, items },
      { ...point, schema: 2, filesSupported: true, originalsSupported: true },
    ),
    false,
  );
});
test("S04c 备份按原件去重，拒绝缺件、多件、同长度损坏及无原件快照", async () => {
  const { files } = await addFiles([], [new File(["original"], "原件.md")]);
  const first = { ...item, files };
  const source = { ...data, items: [first, { ...first, id: "b" }] };
  const raw = await backup(source);
  const obj = JSON.parse(raw);
  const key = files[0].sha256;
  assert.equal(obj.version, 2);
  assert.deepEqual(Object.keys(obj.originals), [key]);
  const restored = (await parseBackup(raw)).data;
  assert.equal(
    await (await originalBlob(restored.items[1].files)).text(),
    "original",
  );
  for (const originals of [
    {},
    null,
    { ...obj.originals, x: "x" },
    { [key]: btoa("tampered") },
  ]) {
    await assert.rejects(
      parseBackup(JSON.stringify({ ...obj, originals })),
      /原件/,
    );
  }
  await assert.rejects(
    parseBackup(JSON.stringify({ ...obj, version: 1 })),
    /原件/,
  );
  await assert.rejects(parseBackup(JSON.stringify(obj.data)), /原件/);
  await assert.rejects(backup(obj.data), /缺少附件原件/);
});
test("S04c 引用上限按内容计算，单件 64 MiB，总量 128 MiB，拒绝冲突大小", () => {
  const file = { sha256: "a".repeat(64), size: originalLimit, name: "x.pdf" };
  assert.equal(validFiles([file]), true);
  assert.equal(validFiles([{ ...file, size: file.size + 1 }]), false);
  assert.equal(validFiles([{ ...file, body: "eA==" }]), false);
  assert.equal(validFiles([{ ...file, sha256: "Z".repeat(64) }]), false);
  const second = { ...file, sha256: "b".repeat(64) };
  const source = {
    ...data,
    items: [
      { ...item, files: [file, second] },
      { ...item, id: "b", files: [file] },
    ],
  };
  assert.equal(originalSize(source.items), 2 * originalLimit);
  assert.ok(fitsAttachments(base, source));
  for (const f of [
    { ...file, size: 1 },
    { ...file, sha256: "c".repeat(64), size: 1 },
  ]) {
    const invalid = {
      ...source,
      items: [source.items[0], { ...source.items[1], files: [f] }],
    };
    assert.equal(fitsAttachments(base, invalid), false);
    assert.throws(() => checked(invalid), /原件/);
  }
});
test("S04c 写失败保留原件重试，成功才释放，回收站、回退点和同步基线均可保留", async () => {
  const { files } = await addFiles([], [new File(["hello"], "a.txt")]);
  const ref = { ...item, files };
  const value = { ...data, items: [ref] };
  const key = files[0].sha256;
  let attempt = 0;
  const workspace = await openWorkspace(
    {
      name: "mock",
      load: async () => [1, JSON.stringify(base)],
      save: async (n, raw, changes) => {
        assert.equal(n, 1);
        assert.equal(await changes.writes.get(key).text(), "hello");
        if (!attempt++) throw Error("quota");
        return 2;
      },
    },
    () => null,
  );
  await assert.rejects(workspace.save(value), /quota/);
  assert.ok(workspace.pending());
  await workspace.save(value);
  assert.equal(originalChanges(value).writes.size, 0);
  for (const d of [
    recycle(value, [ref], []),
    { ...base, local: { recovery: value } },
    { ...base, local: { sync: { base: value } } },
  ]) {
    assert.deepEqual(originalChanges(d).keep, [key]);
  }
  assert.deepEqual(originalChanges(base).keep, []);
});

test("S04c 多个原件断点续传，失败前取回的完整原件不重传，标题改动不传字节", async () => {
  const { files } = await addFiles(
    [],
    [new File(["first"], "1.txt"), new File(["second"], "2.txt")],
  );
  const source = { ...data, items: [{ ...item, files }] };
  let attempts = 0;
  const reads = [];
  const post = async ({ action, file, offset }) => {
    assert.equal(action, "readFile");
    reads.push(file);
    const text = file === files[0].sha256 ? "first" : "second";
    if (++attempts === 2) throw Error("offline");
    return { offset, sha256: file, size: text.length, body: btoa(text) };
  };
  await assert.rejects(
    receiveOriginals(structuredClone(source), base, post),
    /offline/,
  );
  const result = structuredClone(source);
  await receiveOriginals(result, base, post);
  assert.deepEqual(reads, [files[0].sha256, files[1].sha256, files[1].sha256]);
  assert.equal(originalChanges(result).writes.size, 2);
  result.items[0].title = "只改标题";
  const manifest = await sendOriginals(result, async ({ action }) => {
    assert.equal(action, "checkFiles");
    return { missing: [] };
  });
  assert.deepEqual(manifest, {});
});
