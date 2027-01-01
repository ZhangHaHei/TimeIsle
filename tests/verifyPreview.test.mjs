import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { verifyPreview } from "../scripts/verify-preview.mjs";

const { version } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<title>时光屿 · 开发预览</title>
<!-- License https://example.invalid/LICENSE -->
<style>:root{--paper:white} .hidden{background:url(data:image/png;base64,aA==)}</style>
</head><body><div id="root">
<aside><button>设置</button></aside>
<main aria-busy="false"><div class="cover">首页</div>
<article><small hidden>时光屿 · 开发预览（基于 v${version}）</small></article>
</main></div>
<script type="module">
const example = '<img src="sample.png">';
document.querySelector("button").onclick = () => document.querySelector("small").hidden=false;
</script></body></html>`;

let folder, browser;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "timeisle-verify-test-"));
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "chrome",
    headless: true,
  });
});
after(async () => {
  await browser?.close();
  if (folder) await rm(folder, { recursive: true, force: true });
});
async function check(content, expected) {
  const file = join(folder, "离线 预览.html");
  await writeFile(file, content);
  return verifyPreview(browser, file, expected);
}

test("P01a 同一份预览离线启动及刷新，按原始字节核对可信摘要", async () => {
  const sha256 = createHash("sha256").update(html).digest("hex");
  assert.deepEqual(await check(html, sha256.toUpperCase()), {
    file: "离线 预览.html",
    version,
    bytes: Buffer.byteLength(html),
    sha256,
  });
  await assert.rejects(check(html + "\n", sha256), /SHA-256 不匹配/);
  await assert.rejects(check(html, sha256.slice(0, -1)), /64 位/);
});
test("P01a 拒绝截断的文件、缺失的脚本与加载失败的样式", async () => {
  await assert.rejects(check(html.slice(0, -7)), /文件不完整/);
  await assert.rejects(
    check(html.replace(/<script.*?<\/script>/s, "")),
    /入口脚本/,
  );
  await assert.rejects(
    check(html.replace("--paper", "--unused")),
    /主题样式未生效/,
  );
});
test("P01a 离线预览标识、实际设置版本与当前包一致", async () => {
  await assert.rejects(
    check(html.replace("· 开发预览</title>", "· 稳定版</title>")),
    /预览标题/,
  );
  await assert.rejects(
    check(html.replace("v" + version, "v0.0.0-stale")),
    /package.json/,
  );
});
test("P01a 能定位隐蔽的相对资源、样式依赖与未执行的延迟导入", async () => {
  for (const [extra, reason] of [
    ['<link href="index.css" rel="stylesheet">', /<link> href/],
    ['<script src="./dist/index.js"></script>', /<script>/],
    ['<style>@import "layout.css";</style>', /@import/],
    ["<style>.off {background-image:url(../icon.png)}</style>", /url\(\)/],
    [
      '<script type="module">if(false) import("./later.js")</script>',
      /非内联模块/,
    ],
  ]) {
    await assert.rejects(
      check(html.replace("</head>", extra + "</head>")),
      reason,
    );
  }
});
test("P01a 只在第二次启动发生的额外请求仍被发现，报告不包含请求参数", async () => {
  const delayed = `if(sessionStorage.started) new Image().src="./missing.png?private-sample";sessionStorage.started="yes";`;
  await assert.rejects(
    check(html.replace("</script>", delayed + "</script>")),
    (error) =>
      /额外请求 image/.test(error.message) &&
      !error.message.includes("private-sample"),
  );
});
