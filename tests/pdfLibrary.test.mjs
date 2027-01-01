import test from "node:test";
import assert from "node:assert/strict";
import { scanPdfs, libraryLimits } from "../apps/client/src/pdfLibrary.ts";
import { pdfLimits } from "../apps/client/src/pdfText.ts";

const pdf = (name, size = 12) => ({ name, sha256: "f".repeat(64), size });
const item = (...files) => ({ title: "合成资料", files });
const noop = () => {};
const scan = (items, read, remote = {}) =>
  scanPdfs(items, remote, "ＰＣＢ", new AbortController().signal, noop, read);

test("I03f 按文档和页码命中，保留摘要，不保留全文，逐份结束读取", async () => {
  const seen = [];
  const file = pdf("样本.PDF");
  const items = [
    item(file, pdf("资料.txt")),
    { ...item(pdf("样本.PDF")), title: "另一个资料" },
  ];
  const result = await scan(items, async (f, remote, signal) => {
    assert.ok(seen.every((s) => s.aborted));
    seen.push(signal);
    return {
      pages:
        seen.length === 1
          ? ["第一页", "pcb，pcb。" + "边界".repeat(80) + "不应保留", "", "pcb"]
          : ["PCB"],
    };
  });
  assert.ok(seen.every((s) => s.aborted));
  assert.equal(result.checked, 2);
  assert.equal(result.emptyPages, 1);
  assert.deepEqual(
    result.matches.map((m) => [m.title, m.hits.map((h) => h.page)]),
    [
      ["合成资料", [2, 4]],
      ["另一个资料", [1]],
    ],
  );
  assert.equal(result.matches[0].file, file);
  assert.doesNotMatch(JSON.stringify(result), /不应保留/);
});

test("I03f 跳过云端、超限与无文字文档，不把不可读文件当作无匹配", async () => {
  const remote = "1".repeat(64);
  const items = [
    item(
      { ...pdf("云端.pdf"), sha256: remote },
      pdf("大.pdf", pdfLimits.bytes + 1),
      pdf("扫描.pdf"),
      pdf("损坏.pdf"),
      pdf("加密.pdf"),
      pdf("长.pdf"),
      pdf("无匹配.pdf"),
      pdf("可用.pdf"),
    ),
  ];
  const result = await scan(
    items,
    async ({ name }) => {
      switch (name) {
        case "扫描.pdf":
          return { pages: ["", ""] };
        case "损坏.pdf":
          throw Error("bad PDF");
        case "加密.pdf":
          throw Object.assign(Error(), { name: "PasswordException" });
        case "长.pdf":
          throw Error("超过 500 页");
        case "无匹配.pdf":
          return { pages: ["有文字"] };
        case "可用.pdf":
          return { pages: ["pcb"] };
        default:
          throw Error("不应访问");
      }
    },
    { [remote]: 3 },
  );
  assert.equal(result.checked, 2);
  assert.equal(result.matches.length, 1);
  assert.deepEqual(
    result.skipped.map((s) => s.reason),
    [
      "仅在云端，请先取回",
      "超过单份 16 MiB",
      "没有可提取文字",
      "无法读取，请检查原件或单独打开",
      "需要密码",
      "页数或文字超限",
    ],
  );
});

test("I03f 已尝试的原件计入总字节和份数上限，失败不返还预算", async () => {
  const max = pdfLimits.bytes;
  const docs = [item(pdf("A.pdf", max), pdf("B.pdf", max), pdf("C.pdf", 1))];
  const result = await scan(docs, async ({ name }) => {
    if (name === "A.pdf") throw Error();
    return { pages: ["pcb"] };
  });
  assert.deepEqual(
    result.matches.map((m) => m.file.name),
    ["B.pdf"],
  );
  assert.equal(result.skipped.length, 1);
  assert.equal(result.remaining[0].files[0].name, "C.pdf");
  const more = Array.from({ length: libraryLimits.files + 1 }, (_, i) =>
    item(pdf(i + ".pdf")),
  );
  const limited = await scan(more, async () => ({ pages: ["pcb"] }));
  assert.equal(limited.checked, 20);
  assert.equal(limited.remaining.length, 1);
  const read = [];
  const resumed = await scanPdfs(
    more,
    {},
    "ＰＣＢ",
    new AbortController().signal,
    noop,
    async (file) => {
      read.push(file.name);
      return { pages: ["pcb"] };
    },
    limited,
  );
  assert.deepEqual(read, ["20.pdf"]);
  assert.equal(resumed.checked, 21);
  assert.equal(resumed.matches.length, 21);
  assert.equal(resumed.remaining.length, 0);
  assert.equal(limited.checked, 20);
  assert.equal(limited.matches.length, 20);
});

test("I03f 取消和超时能中止未响应的读取，拒绝空白和超长检索词", async (t) => {
  const docs = [item(pdf("A.pdf"), pdf("B.pdf"))];
  const stop = new AbortController();
  for (const query of [" ", "字".repeat(81)])
    await assert.rejects(
      scanPdfs(docs, {}, query, stop.signal, noop),
      /80 个字符/,
    );
  const signals = [];
  function stall(file, remote, signal) {
    signals.push(signal);
    return new Promise(() => {});
  }
  const pending = scanPdfs(docs, {}, "pcb", stop.signal, noop, stall);
  stop.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(signals.length, 1);
  assert.ok(signals[0].aborted);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const timeout = scan(docs, (...args) =>
    args[0].name === "A.pdf"
      ? stall(...args)
      : Promise.resolve({ pages: ["pcb"] }),
  );
  t.mock.timers.tick(libraryLimits.fileTime);
  const result = await timeout;
  assert.equal(result.skipped[0].reason, "读取超时");
  assert.equal(result.matches[0].file.name, "B.pdf");
  assert.ok(signals.at(-1).aborted);
});
