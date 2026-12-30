import test from "node:test";
import assert from "node:assert/strict";
import { archive, docx, pptx, xlsx, doc, xml, w, s } from "./officeSamples.mjs";
import { officeText } from "../apps/client/src/officeText.ts";
import { officeBudget } from "../apps/client/src/officeArchive.ts";
import { scanTextFiles } from "../apps/client/src/readingTools.ts";
import { hashBytes, useOriginalStore } from "../apps/client/src/files.ts";
import { make } from "../apps/client/src/model.ts";
import {
  buildIndex,
  lookup,
  initialFilters,
} from "../apps/client/src/search.ts";
const signal = new AbortController().signal;
const read = (data, ext = "docx", budget = officeBudget()) =>
  officeText("报告." + ext, data, budget, signal);

test("I03e Word 按文字段落拼接，忽略媒体与关系文件，PPT 仅取幻灯片，Excel 仅用单元格引用的数据", async () => {
  assert.equal(await read(docx, "DOCX"), "极光 & 轨迹\n观测计划");
  assert.equal(await read(pptx, "pptx"), "上弦月\n下弦月");
  assert.equal(await read(xlsx, "xlsx"), "日食\n可见时长\n155");
});
test("I03e 缺失、截断、加密、重复、校验错误、实体声明和空文档均有明确状态", async () => {
  const invalidDescriptor = Buffer.from(docx);
  const descriptor = invalidDescriptor.indexOf(
    Buffer.from([0x50, 0x4b, 0x07, 0x08]),
  );
  assert.ok(descriptor > 0);
  invalidDescriptor[descriptor + 4] ^= 1;
  for (const bad of [
    invalidDescriptor,
    archive([[doc, xml, { crc: 0 }]]),
    archive([
      [doc, xml],
      [doc, xml],
    ]),
    archive([[doc, "<w:document>"]]),
    docx.subarray(0, docx.length - 10),
    pptx,
    archive([
      [
        doc,
        '<!DOCTYPE doc SYSTEM "https://example.invalid/doctype"><document/>',
      ],
    ]),
    archive([
      [doc, '<?xml-stylesheet href="https://example.invalid/style"?>' + xml],
    ]),
  ])
    await assert.rejects(read(bad), /文档异常/);
  await assert.rejects(read(archive([[doc, xml, { flags: 1 }]])), /不支持/);
  await assert.rejects(
    read(archive([[doc, '<w:document xmlns:w="' + w + '"/>']])),
    /没有可检索文字/,
  );
});
test("I03e 限制声明与实际解压量、重复引用展开、单次预算及用户中止", async () => {
  await assert.rejects(
    read(archive([[doc, xml, { size: 2 ** 22 }]])),
    /超出上限/,
  );
  await assert.rejects(
    read(archive([[doc, "x".repeat(2 ** 20), { size: 10 }]])),
    /超出上限/,
  );
  await assert.rejects(read(docx, "docx", { remaining: 1 }), /超出上限/);
  const repeated = archive([
    [
      "xl/sharedStrings.xml",
      '<sst xmlns="' + s + '"><si><t>' + "a".repeat(10000) + "</t></si></sst>",
    ],
    [
      "xl/worksheets/sheet1.xml",
      '<worksheet xmlns="' +
        s +
        '">' +
        '<c t="s"><v>0</v></c>'.repeat(100) +
        "</worksheet>",
    ],
  ]);
  await assert.rejects(read(repeated, "xlsx"), /超出上限/);
  await assert.rejects(
    officeText("x.docx", docx, officeBudget(), AbortSignal.abort()),
    { name: "AbortError" },
  );
});
test("I03e 超出条目数和嵌套深度的文档不保留部分正文", async () => {
  const sheetPath = "xl/worksheets/sheet";
  const many = archive(
    Array.from({ length: 129 }, (_, i) => [sheetPath + (i + 1) + ".xml", ""]),
  );
  await assert.rejects(read(many, "xlsx"), /超出上限/);
  const deep =
    '<w:document xmlns:w="' +
    w +
    '">' +
    "<w:p>".repeat(130) +
    "</w:p>".repeat(130) +
    "</w:document>";
  await assert.rejects(read(archive([[doc, deep]])), /超出上限/);
  const malformed = archive([
    [
      "xl/worksheets/sheet1.xml",
      '<worksheet xmlns="' +
        s +
        '"><c><v>123</v></c><c t="s"><v>5</v></c></worksheet>',
    ],
  ]);
  await assert.rejects(read(malformed, "xlsx"), /文档异常/);
});
test("SEARCH-001 保留文本与标签合并查询，原件仅在本机核验并读取，关掉检索后不再命中", async (t) => {
  const blob = new Blob([xlsx]);
  const hash = await hashBytes(await blob.arrayBuffer());
  const remote = "1".repeat(64);
  const reads = [];
  useOriginalStore(async (key) => {
    reads.push(key);
    return blob;
  });
  t.after(() => useOriginalStore(undefined));
  const items = [
    make("资料库", "天文记录", {
      tags: ["观察"],
      files: [
        { name: "计划.docx", body: docx.toString("base64") },
        { name: "课件.pptx", body: pptx.toString("base64") },
        { name: "数据.xlsx", size: blob.size, sha256: hash },
        { name: "远端.docx", size: docx.length, sha256: remote },
        { name: "损坏.docx", body: Buffer.from("PK").toString("base64") },
      ],
    }),
  ];
  const before = JSON.stringify(items);
  const report = await scanTextFiles(items, { [remote]: 1 }, signal);
  assert.deepEqual(reads, [hash]);
  assert.equal(report.count, 3);
  assert.deepEqual(
    report.skipped.map((f) => f.reason),
    ["仅云端", "文档异常"],
  );
  const hits = (bodies) =>
    lookup(
      buildIndex(items, [], bodies),
      { ...initialFilters, query: "极光 上弦月 日食 #观察" },
      [],
      "2026-12-30",
    );
  assert.equal(hits(report.bodies).length, 1);
  assert.equal(hits().length, 0);
  assert.equal(JSON.stringify(items), before);
});
