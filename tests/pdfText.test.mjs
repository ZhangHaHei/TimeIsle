import test from "node:test";
import assert from "node:assert/strict";
import {
  fileSize,
  hashBytes,
  useOriginalStore,
} from "../apps/client/src/files.ts";
import {
  pdfLimits,
  pdfBytes,
  findPages,
  highlight,
  pageBuffer,
} from "../apps/client/src/pdfText.ts";
const bytes = Buffer.from("%PDF-1.7\nsynthetic");
const sample = { name: "reference.PDF", body: bytes.toString("base64") };
test("I03d 本机内嵌和独立原件均支持验证，云端、超限与非文档不读取", async (t) => {
  assert.equal(fileSize(sample), bytes.length);
  assert.deepEqual(await pdfBytes(sample, {}), new Uint8Array(bytes));
  const blob = new Blob([bytes]);
  const original = {
    name: sample.name,
    sha256: await hashBytes(await blob.arrayBuffer()),
    size: blob.size,
  };
  const calls = [];
  useOriginalStore(async (hash) => {
    calls.push(hash);
    return blob;
  });
  t.after(() => useOriginalStore(undefined));
  await assert.rejects(
    pdfBytes(original, { [original.sha256]: 2 }),
    /仅在云端/,
  );
  await assert.rejects(
    pdfBytes({ ...original, size: pdfLimits.bytes + 1 }, {}),
    /16 MiB/,
  );
  await assert.rejects(
    pdfBytes({ ...original, name: "x.txt" }, {}),
    /请选择 PDF/,
  );
  await assert.rejects(
    pdfBytes({ ...sample, body: btoa("not a pdf") }, {}),
    /无法识别/,
  );
  assert.equal(calls.length, 0);
  assert.deepEqual(await pdfBytes(original, {}), new Uint8Array(bytes));
  await assert.rejects(
    pdfBytes({ ...original, sha256: "1".repeat(64) }, {}),
    /校验失败/,
  );
  assert.deepEqual(calls, [original.sha256, "1".repeat(64)]);
});
test("I03d 按页保留中英文、跨文字块搜索、兼容字符和换行，限制单页提取规模", () => {
  const b = pageBuffer();
  b.append([
    { type: "beginMarkedContent" },
    { str: "ＰＣＢ ", hasEOL: false },
    { str: "阻抗", hasEOL: false },
  ]);
  b.append([
    { str: "匹配", hasEOL: true },
    { str: "器件", hasEOL: false },
  ]);
  assert.equal(b.finish(), "PCB 阻抗匹配\n器件");
  assert.equal(findPages(["", b.finish()], "pcb 阻抗匹配")[0].page, 2);
  assert.throws(
    () =>
      b.append([{ str: "A".repeat(pdfLimits.pageCharacters), hasEOL: false }]),
    /单页文字过多/,
  );
  const expanded = pageBuffer();
  expanded.append([
    { str: "ﬀ".repeat(pdfLimits.pageCharacters), hasEOL: false },
  ]);
  assert.throws(() => expanded.finish(), /单页文字过多/);
});
test("I03d 搜索和高亮一致，单页多个命中只出现一次，特殊字符按字面处理", () => {
  const text = "İ📚A.+[x] a.+[X]";
  const word = "Ａ.+[x]";
  const hits = findPages([text, "", text], word);
  assert.deepEqual(
    hits.map((h) => h.page),
    [1, 3],
  );
  assert.deepEqual(
    highlight(text, word).map(({ start, end }) => text.slice(start, end)),
    ["A.+[x]", "a.+[X]"],
  );
  assert.equal(highlight("X".repeat(300), "X").length, pdfLimits.highlights);
  assert.deepEqual(findPages(["hello"], "  "), []);
  assert.deepEqual(highlight("hello", "  "), []);
  assert.deepEqual(findPages(["Z".repeat(90)], "Z".repeat(90)), []);
  const excerpt = findPages(
    ["a".repeat(90) + "Hello" + "b".repeat(90)],
    "hello",
  )[0].excerpt;
  assert.ok(
    excerpt.startsWith("…") &&
      excerpt.endsWith("…") &&
      excerpt.includes("Hello"),
  );
});
