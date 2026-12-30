// Run with apps/server/android_preview_smoke.py on a fresh, standalone Share Test install.
// Only the debug WebView of the specified test package is connected.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import {
  browser,
  device,
  click,
  nav,
  preview,
  confirm,
  errors,
  url,
} from "./syncBrowser.mjs";
import { samplePdf } from "./pdfSmoke.mjs";
import { docx, pptx, xlsx } from "./officeSamples.mjs";

const pkg = "com.zhanghahei.timeisle.sharetest";
const { ADB_BIN, ANDROID_SERIAL, SMOKE_KEY, OTHER_KEY } = process.env;
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(ADB_BIN && ANDROID_SERIAL && SMOKE_KEY && OTHER_KEY);
const port = "tcp:" + new URL(url).port;
const adb = (...args) =>
  execFileSync(ADB_BIN, ["-s", ANDROID_SERIAL, ...args], {
    encoding: "utf8",
    timeout: 15000,
  }).trim();
const title = "本机验收 · 合成教材";
const dialog = (p) => p.locator("dialog[open]");
const saved = async (p) => {
  await dialog(p).waitFor({ state: "hidden" });
  await p.locator('main[aria-busy="false"]').waitFor();
};
const load = (p) =>
  p.evaluate(async () =>
    JSON.parse((await window.__TAURI_INTERNALS__.invoke("load_workspace"))[1]),
  );
const synced = (p) =>
  p.locator('.sync-badge[data-state="已同步"]').waitFor({ timeout: 35000 });
const fit = async (p) =>
  assert.ok(
    await dialog(p).evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  );
let phase = "start";
async function eventually(fn, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    if (await fn()) return;
    await wait(280);
  } while (Date.now() < end);
  throw Error("Timeout in " + phase);
}

async function inApp(test, restart = false) {
  if (restart) adb("shell", "am", "force-stop", pkg);
  adb("shell", "am", "start", "-W", "-n", pkg + "/.MainActivity");
  const pid = adb("shell", "pidof", pkg);
  assert.match(pid, /^\d+$/);
  const local = adb(
    "forward",
    "tcp:0",
    "localabstract:webview_devtools_remote_" + pid,
  );
  assert.match(local, /^\d+$/);
  let webview;
  try {
    await eventually(async () => {
      try {
        webview = await chromium.connectOverCDP("http://127.0.0.1:" + local, {
          timeout: 2500,
        });
        return true;
      } catch {
        return false;
      }
    });
    let p;
    await eventually(
      () =>
        !!(p = webview
          .contexts()
          .flatMap((c) => c.pages())
          .find((page) => /^https?:\/\/tauri\.localhost\/?$/.test(page.url()))),
    );
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.locator("main").waitFor();
    assert.match(await p.title(), /开发预览/);
    await test(p);
  } finally {
    await webview?.close().catch(() => {});
    adb("forward", "--remove", "tcp:" + local);
  }
}

async function seed(pc) {
  await nav(pc, "资料库");
  await click(pc, "新增资料");
  const form = dialog(pc);
  await form.getByLabel("标题或想法").fill(title);
  await form.getByLabel("选择附件").setInputFiles([
    {
      name: "样书.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from(samplePdf(), "base64"),
    },
    ...Object.entries({ docx, pptx, xlsx }).map(([ext, buffer]) => ({
      name: "样本." + ext,
      mimeType: "application/octet-stream",
      buffer,
    })),
  ]);
  for (const ext of ["docx", "pptx", "xlsx"])
    await form.getByText("样本." + ext, { exact: true }).waitFor();
  await click(form, "保存");
  await saved(pc);
  await preview(pc, SMOKE_KEY);
  await confirm(pc);
}

async function openPdf(p) {
  await nav(p, "资料库");
  await p
    .locator(".shelf-entry")
    .filter({ hasText: title })
    .locator(".progress-line")
    .click();
  const d = dialog(p);
  await click(d, "阅读 样书.pdf");
  const field = d.getByLabel("在这份 PDF 中查找");
  await field.waitFor({ timeout: 18000 });
  return field;
}

async function office(p) {
  await click(p, "搜索");
  const d = dialog(p);
  await d.getByLabel("全局搜索").fill("极光 上弦月 日食");
  const result = d.locator(".find-results b").getByText(title, { exact: true });
  assert.equal(await result.count(), 0);
  await click(d, "搜索本机附件正文");
  await result.waitFor();
  await d
    .getByText("正文命中 · 样本.docx、样本.pptx、样本.xlsx", { exact: true })
    .waitFor();
  await fit(p);
  await click(d, "关闭附件正文搜索");
  await result.waitFor({ state: "hidden" });
  await click(d, "关闭");
}

async function inbox(p, label, count) {
  const titles = Array.from(
    { length: count },
    (_, i) => "合成待传" + label + (i + 1),
  );
  await nav(p, "收件箱");
  await click(p, "批量收件");
  const d = dialog(p);
  await d.getByLabel("文字和链接").fill(titles.join("\n"));
  await click(d, "预览 · " + count + " 条");
  await click(d, "存入收件箱 · " + count);
  await saved(p);
  return titles;
}
const titles = (items) =>
  items
    .filter((i) => i.title.startsWith("合成待传"))
    .map((i) => i.title)
    .sort();
const material = (items) => items.find((i) => i.title === title);
const originalCount = (p) =>
  p.evaluate(
    async () =>
      (
        await window.__TAURI_INTERNALS__.invoke("original_sizes", {
          recovered: false,
        })
      ).length,
  );
try {
  const pc = await device(1280);
  pc.setDefaultTimeout(10000);
  phase = "seed on desktop";
  await seed(pc);
  await inApp(async (p) => {
    phase = "fresh test workspace";
    const d = await load(p);
    assert.ok(
      !d.timer &&
        !d.local?.sync &&
        d.items.every((i) => i.demo) &&
        d.logs.every((i) => i.demo),
      "Use a clean test app",
    );
    const viewport = await p.evaluate(() => [innerWidth, innerHeight]);
    console.log("PASS clean dedicated Android preview", viewport.join("x"));
    phase = "first sync";
    await preview(p, OTHER_KEY);
    await confirm(p, true);
    await synced(p);
    assert.equal(await originalCount(p), 4);
    console.log(
      "PASS 4 independent originals from desktop and opt-in automatic sync",
    );
    phase = "PDF reader";
    const field = await openPdf(p);
    await field.fill("阻抗匹配");
    await dialog(p).locator(".pdf-results button").click();
    assert.equal(
      await dialog(p).locator(".pdf-text mark").innerText(),
      "阻抗匹配",
    );
    await fit(p);
    await click(dialog(p), "下一页");
    await dialog(p)
      .getByText(/暂不支持 OCR/)
      .waitFor();
    await p.waitForFunction(() => {
      const canvas = document.querySelector(".pdf-reader canvas");
      if (!canvas) return false;
      const [r, g, b] = canvas.getContext("2d").getImageData(50, 50, 1, 1).data;
      return r < 70 && g > 80 && b > 140;
    });
    await click(dialog(p), "上一页");
    await click(dialog(p), "填入第 2 页进度");
    await click(dialog(p), "保存学习记录");
    await saved(p);
    await synced(p);
    await eventually(
      async () =>
        material((await load(p)).local.sync.base.items)?.position?.value === 2,
    );
    console.log(
      "PASS PDF search, Chinese highlight, vector image, page 2 saved and uploaded",
    );
  });
  phase = "disconnect test tunnel";
  adb("reverse", "--remove", port);
  let expected;
  await inApp(async (p) => {
    phase = "reopen offline PDF";
    const field = await openPdf(p);
    assert.equal(await field.inputValue(), "");
    assert.equal(await dialog(p).getByLabel("PDF 页码").inputValue(), "2");
    await click(dialog(p), "关闭阅读");
    await click(dialog(p), "取消");
    phase = "offline Office search";
    await office(p);
    console.log(
      "PASS offline cold start, PDF position, no saved query, combined Office search and clear",
    );
    phase = "queue offline edits";
    expected = await inbox(p, "手机", 10);
    await p
      .locator(".sync-badge .sync-count")
      .filter({ hasText: /^10$/ })
      .waitFor();
    await eventually(async () => titles((await load(p)).items).length === 10);
    console.log("PASS offline Android saved 10 items");
  }, true);
  phase = "desktop changes";
  await preview(pc, SMOKE_KEY);
  await confirm(pc);
  expected.push(...(await inbox(pc, "电脑", 5)));
  expected.sort();
  await preview(pc, SMOKE_KEY);
  await confirm(pc);
  await inApp(async (p) => {
    phase = "persistent pending state";
    await p
      .locator(".sync-badge .sync-count")
      .filter({ hasText: /^10$/ })
      .waitFor();
    assert.ok(
      await p
        .locator(".top")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await p.locator(".sync-badge").click();
    await p
      .locator(".syncbox .sync-progress")
      .getByText("本机已保存 · 待同步 10 项")
      .waitFor();
    phase = "automatic reconnect";
    const workspace = url + "/api/v1/workspace";
    const manifest = p.waitForResponse(
      (r) =>
        r.url().startsWith(workspace + "?recordsFrom=") &&
        r.request().method() === "GET" &&
        r.ok(),
      { timeout: 35000 },
    );
    const commit = p.waitForResponse(
      (r) => r.url() === workspace && r.request().method() === "PUT" && r.ok(),
      { timeout: 35000 },
    );
    adb("reverse", "--no-rebind", port, port);
    const [read, write] = await Promise.all([manifest, commit]);
    const changes = await read.json();
    assert.equal(changes.records, "id-v1");
    assert.equal(write.request().postDataJSON().records, "id-v1");
    console.log(
      "PASS Android GET and PUT used record references after reconnect",
    );
    await synced(p);
    await eventually(async () => titles((await load(p)).items).length === 15);
    assert.deepEqual(titles((await load(p)).items), expected);
    assert.equal(await originalCount(p), 4);
    console.log(
      "PASS 10 pending after process restart, automatic retry to 15 items and 4 files",
    );
  }, true);
  phase = "confirm both replicas";
  for (let i = 0; i < 2; i++) {
    await preview(pc, SMOKE_KEY);
    await confirm(pc);
  }
  await nav(pc, "收件箱");
  for (const t of expected)
    assert.equal(await pc.getByText(t, { exact: true }).count(), 1);
  await nav(pc, "资料库");
  await pc
    .locator(".shelf-entry")
    .filter({ hasText: title })
    .locator(".progress-line")
    .click();
  assert.equal(await dialog(pc).getByLabel("当前位置").inputValue(), "2");
  assert.deepEqual(errors, []);
  console.log(
    "PASS desktop 15 distinct records and PDF page 2 after resubmission",
  );
} catch (e) {
  console.error(
    "FAILED",
    phase,
    String(e.message)
      .split("\n")
      .slice(0, 5)
      .join(" ")
      .replace(/[\w-]{30,}/g, "..."),
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
