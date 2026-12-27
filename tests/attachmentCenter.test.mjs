import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addFiles,
  fileInventory,
  groupOriginals,
} from "../apps/client/src/files.ts";
import {
  category,
  initialFileFilters,
  moveFile,
  selectFiles,
  statusOf,
  syncedFiles,
  verifyStored,
} from "../apps/client/src/attachmentCenter.ts";

const files = Object.freeze(
  (
    await addFiles(
      [],
      [
        new File(["正文"], "第10课.MD"),
        new File(["%PDF-1.7\n"], "第2课.pdf"),
        new File(["A"], "第1课.txt"),
      ],
    )
  ).files,
);
const [note, pdf, txt] = files;
const alias = { ...pdf, name: "另一份.pdf" };
const items = [
  { id: "a", kind: "资料库", title: "A组 讲义", files },
  { id: "b", kind: "笔记", title: "B组 备查", files: [alias] },
];
const { rows } = fileInventory(items);
const sizes = new Map(files.map((f) => [f.sha256, f.size]));
const synced = syncedFiles({ items: [items[1]] });
const status = (f) => statusOf(f, synced, sizes, true);

test("S04d 组合过滤附件类型、来源、状态和文件名，不修改原始清单", () => {
  assert.deepEqual(
    [".PNG", ".jpeg", ".PDF", ".DOCX", ".Xlsx", ".pptx", ".md", ".TXT"].map(
      (ext) => category({ name: "a" + ext }),
    ),
    ["图片", "图片", "PDF", "Word", "Excel", "PowerPoint", "Markdown", "文本"],
  );
  const select = (patch) =>
    selectFiles(rows, { ...initialFileFilters, ...patch }, status).map(
      (r) => r.file,
    );
  assert.deepEqual(
    select({
      query: "Ａ组",
      category: "PDF",
      kind: "资料库",
      status: "已同步",
    }),
    [pdf],
  );
  assert.deepEqual(select({ query: "pdf", kind: "笔记" }), [alias]);
  assert.deepEqual(select({ category: "Markdown", status: "已同步" }), []);
  assert.deepEqual(select({ order: "name", kind: "资料库" }), [txt, pdf, note]);
  assert.deepEqual(select({ order: "source" }), [...files, alias]);
  assert.deepEqual(select({ order: "small" }), [txt, note, pdf, alias]);
  assert.deepEqual(
    rows.map((r) => r.file),
    [pdf, alias, note, txt],
  );
});
test("S04d 已同步按原件判定，名称、顺序无关，缺件和检查异常优先显示", () => {
  assert.equal(status(pdf), "已同步");
  assert.equal(status({ ...note, name: alias.name }), "待上传");
  assert.equal(statusOf(note, undefined, sizes, true), "仅本机");
  assert.equal(statusOf(pdf, synced, null, true), "检查中");
  assert.equal(statusOf(pdf, synced, sizes, false), "待保存");
  for (const [value, expected] of [
    [undefined, "缺件"],
    [pdf.size - 1, "损坏"],
    ["检查失败", "检查失败"],
  ]) {
    assert.equal(
      statusOf(pdf, synced, new Map([[pdf.sha256, value]]), true),
      expected,
    );
  }
  const old = { name: "讲义.md", body: btoa("demo") };
  assert.equal(
    statusOf(old, syncedFiles({ items: [{ files: [old] }] }), null, true),
    "已同步",
  );
  assert.equal(statusOf(old, synced, null, true), "待上传");
});
test("S04d 手动排序保留对象、同名原件与草稿，边界及非法下标不改变数组", () => {
  const original = Object.freeze([note, { ...txt, name: note.name }, pdf]);
  const moved = moveFile(original, 1, 0);
  assert.equal(moved[0], original[1]);
  assert.equal(moved[1], note);
  assert.deepEqual(moveFile(moved, 0, 1), original);
  for (const [from, to] of [
    [-1, 0],
    [0, -1],
    [1, 3],
    [0, 0],
    [1, 1.5],
    [4, 1],
  ])
    assert.equal(moveFile(original, from, to), original);
});
test("S04d 每份原件仅核验一次，识别等长损坏、读取异常和缺件，可取消", async () => {
  const groups = groupOriginals(items);
  const progress = [];
  const normal = await verifyStored(groups, new AbortController().signal, (n) =>
    progress.push(n),
  );
  assert.deepEqual(normal, sizes);
  assert.deepEqual(progress, [1, 2, 3]);
  const bad = await verifyStored(
    groups,
    new AbortController().signal,
    () => {},
    async ([f]) => {
      if (f === pdf) return new Blob(["%PDF-1.5\n"]);
      if (f === note) throw Error("暂时无法读取");
    },
  );
  assert.equal(bad.get(pdf.sha256), "损坏");
  assert.equal(bad.get(note.sha256), "检查失败");
  assert.equal(bad.get(txt.sha256), "缺件");
  const stop = new AbortController();
  let reads = 0;
  assert.equal(
    await verifyStored(
      groups,
      stop.signal,
      () => stop.abort(),
      async () => {
        reads++;
        return undefined;
      },
    ),
    undefined,
  );
  assert.equal(reads, 1);
});
