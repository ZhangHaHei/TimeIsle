import test from "node:test";
import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import { useOriginalStore, hashBytes } from "../apps/client/src/files.ts";
import {
  fetchPreview,
  positionedUrl,
  previewUrl,
  scanTextFiles,
  textLimit,
} from "../apps/client/src/readingTools.ts";
import {
  buildIndex,
  lookup,
  initialFilters,
} from "../apps/client/src/search.ts";

const url = "https://reading.example/guide?edition=2";
const signal = new AbortController().signal;
test("I03c 定位仅替换受支持的原文片段，保留查询串和原始链接", () => {
  const page = { unit: "page", value: 21, total: 32 };
  const time = { unit: "time", value: 732, total: 0 };
  const pdf = "https://reading.example/file.PDF?x=ab%2Bbc";
  assert.equal(positionedUrl(pdf + "#page=2", page), pdf + "#page=21");
  assert.equal(
    positionedUrl("https://reading.example/watch.mp4#t=32", time),
    "https://reading.example/watch.mp4#t=732",
  );
  for (const [href, p] of [
    [pdf + "#chapter", page],
    [pdf, time],
    [pdf, { ...page, value: 33 }],
    [pdf, { ...page, unit: "chapter" }],
    [url, time],
    ["javascript:alert(1)", page],
  ])
    assert.equal(positionedUrl(href, p), "");
});
test("I03c 一次性访问不带登录凭证、来源或片段，拒绝跳转及非 HTTPS", async (t) => {
  for (const href of [
    "",
    "http://reading.example",
    "https://a:b@reading.example",
    "file:///docs",
  ])
    assert.equal(previewUrl(href), "");
  const mock = t.mock.method(globalThis, "fetch", async (href, init) => {
    assert.equal(href, url);
    assert.equal(init.credentials, "omit");
    assert.equal(init.mode, "cors");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.cache, "no-store");
    return new Response("文字副本", {
      headers: { "Content-Type": "text/markdown; charset=utf-8" },
    });
  });
  await assert.rejects(fetchPreview("http://reading.example", signal));
  assert.equal(await fetchPreview(url + "#part", signal), "文字副本");
  assert.equal(mock.mock.callCount(), 1);
});
test("I03c 拒绝超长流、非文本、无效编码、空内容、中止和部分响应", async (t) => {
  let response;
  t.mock.method(globalThis, "fetch", async () => response);
  for (const [r, why] of [
    [
      new Response("ok", {
        headers: { "Content-Length": String(textLimit + 1) },
      }),
      /1 MiB/,
    ],
    [new Response("a".repeat(textLimit + 1)), /1 MiB/],
    [
      new Response("binary", {
        headers: { "Content-Type": "application/pdf" },
      }),
      /只读取/,
    ],
    [
      new Response(new Uint8Array([255]), {
        headers: { "Content-Type": "text/plain" },
      }),
      /UTF-8/,
    ],
    [new Response(" "), /静态正文/],
    [new Response("hi", { status: 206 }), /完整正文/],
  ]) {
    response = r;
    await assert.rejects(fetchPreview(url, signal), why);
  }
  response = new Response("ignore");
  await assert.rejects(fetchPreview(url, AbortSignal.abort()), {
    name: "AbortError",
  });
});
test("SEARCH-001 附件正文只在本次参与组合筛选，本机原件验证后读取，远端与缺失原件不自动下载", async (t) => {
  const blob = new Blob(["小岛星图"]);
  const ref = {
    name: "记录.md",
    sha256: await hashBytes(await blob.arrayBuffer()),
    size: blob.size,
  };
  const remote = "1".repeat(64),
    bad = "2".repeat(64);
  const item = make("资料库", "观测", {
    tags: ["夏夜"],
    files: [
      ref,
      { name: "补充.txt", body: Buffer.from("观测日记").toString("base64") },
      { name: "封面.pdf", body: "" },
      { ...ref, sha256: remote },
      { ...ref, sha256: bad },
      { ...ref, size: textLimit + 1 },
    ],
  });
  const loads = [];
  useOriginalStore(async (key) => {
    loads.push(key);
    return blob;
  });
  t.after(() => useOriginalStore(undefined));
  const items = [item],
    before = JSON.stringify(items);
  const result = await scanTextFiles(items, { [remote]: 3 }, signal);
  assert.deepEqual(loads, [ref.sha256, bad]);
  assert.equal(result.count, 2);
  assert.deepEqual(
    result.skipped.map((s) => s.reason),
    ["不支持", "仅云端", "读取失败", "超出上限"],
  );
  const search = (bodies) =>
    lookup(
      buildIndex(items, [], bodies),
      { ...initialFilters, query: "星图 日记 #夏夜" },
      [],
      "2026-12-29",
    );
  assert.equal(search().length, 0);
  assert.equal(search(result.bodies)[0].record, item);
  assert.equal(search().length, 0);
  assert.equal(JSON.stringify(items), before);
  await assert.rejects(scanTextFiles(items, {}, AbortSignal.abort()), {
    name: "AbortError",
  });
});
test("SEARCH-001 本次预算耗尽后停止读取更多原件", async () => {
  const file = {
    name: "一.txt",
    body: Buffer.alloc(textLimit, 65).toString("base64"),
  };
  const items = Array.from({ length: 9 }, () =>
    make("资料库", "长文", { files: [file] }),
  );
  const result = await scanTextFiles(items, {}, signal);
  assert.equal(result.count, 8);
  assert.equal(result.skipped[0].reason, "超出上限");
});
