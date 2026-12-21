import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
const errors = [];
const url = process.env.SMOKE_URL;
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).first().click();
async function device(width) {
  const p = await browser.newPage({ viewport: { width, height: 900 } });
  p.setDefaultTimeout(5500);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url);
  return p;
}
async function nav(p, name) {
  if (p.viewportSize().width < 900) await click(p, "菜单");
  await click(p.locator("aside"), name);
}
async function preview(p, key) {
  await nav(p, "设置");
  const detail = p.locator(".syncbox");
  if (!(await detail.evaluate((x) => x.open)))
    await detail.locator("summary").click();
  await detail.getByLabel("服务器地址").fill(url);
  await detail.getByLabel("设备令牌").fill(key);
  await click(p, "预览同步");
  await p.getByText("同步预览", { exact: true }).waitFor();
}
async function confirm(p) {
  await click(p, "确认同步");
  await p.getByText("同步完成，已保存到本机", { exact: true }).waitFor();
}
async function capture(p, title) {
  await nav(p, "此刻");
  await click(p, "记下此刻的想法…");
  await p.locator("dialog input").first().fill(title);
  await click(p.locator("dialog"), "保存");
  await p.locator('main[aria-busy="false"]').waitFor();
}
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  await confirm(b);
  await capture(a, "桌面离线记录");
  await capture(b, "手机离线记录");
  await preview(a, key);
  await preview(b, other);
  await confirm(a);
  await click(b, "确认同步");
  await b.getByText(/远端已变化/).waitFor();
  await preview(b, other);
  assert.equal(await b.getByLabel("处理方式").inputValue(), "merge");
  assert.ok(await b.evaluate(() => document.body.scrollWidth <= innerWidth));
  await b.screenshot({
    path: "test-output/sync-preview.png",
    fullPage: true,
    mask: [b.getByLabel("设备令牌")],
  });
  await confirm(b);
  await a.reload();
  await preview(a, key);
  await confirm(a);
  await nav(a, "收件箱");
  for (const title of ["桌面离线记录", "手机离线记录"])
    await a.getByText(title, { exact: true }).waitFor();
  await nav(a, "设置");
  // Start on desktop, end on the second device, pull the completed session back.
  await nav(a, "此刻");
  await click(a, "帮我选一件事");
  await click(a, "开始专注");
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  await confirm(b);
  await b.waitForTimeout(1100);
  await click(b, "结束");
  await b.locator("dialog textarea").fill("跨端接力练习");
  await click(b.locator("dialog"), "下次继续");
  await preview(b, other);
  await confirm(b);
  await preview(a, key);
  await confirm(a);
  await nav(a, "统计");
  assert.equal(await a.getByText("跨端接力练习", { exact: true }).count(), 1);
  await nav(a, "设置");
  // Both devices opt in. An offline save must survive and then arrive on the other device.
  async function enable(p, credential) {
    await preview(p, credential);
    await confirm(p);
    await click(p, "开启本次自动同步");
    await p.getByText(/已同步 ·/).waitFor();
  }
  await enable(a, key);
  await enable(b, other);
  await b.context().setOffline(true);
  await capture(b, "断网自动重连");
  await nav(b, "设置");
  await b.locator(".syncbox summary").click();
  await b.getByText(/联网后自动重试/).waitFor();
  const uploaded = b.waitForResponse(
    (r) => r.request().method() === "PUT" && r.ok(),
  );
  await b.context().setOffline(false);
  await uploaded;
  await nav(a, "收件箱");
  await a.evaluate(() => window.dispatchEvent(new Event("online")));
  await a.getByText("断网自动重连", { exact: true }).waitFor();
  await nav(a, "设置");
  await a.locator(".syncbox summary").click();
  await click(a, "停止自动同步");
  await b.reload();
  await nav(b, "设置");
  await b.locator(".syncbox summary").click();
  assert.equal(await b.getByLabel("设备令牌").inputValue(), "");
  assert.ok(
    await b.getByRole("button", { name: "开启本次自动同步" }).isDisabled(),
  );
  const downloading = a.waitForEvent("download");
  await click(a, "导出 JSON");
  const contents = await readFile(await (await downloading).path(), "utf8");
  assert.equal(JSON.parse(contents).data.timer, null);
  assert.ok(!contents.includes(key) && !contents.includes("recovery"));
  const file = a.getByLabel("备份文件");
  const load = (text) =>
    file.setInputFiles({
      name: "example.json",
      mimeType: "application/json",
      buffer: Buffer.from(text),
    });
  await load(contents.replace("桌面离线记录", "修改数据"));
  await a.getByText(/备份校验失败/).waitFor();
  await capture(a, "恢复点里的草稿");
  await nav(a, "设置");
  await load(contents);
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  await a.reload();
  await nav(a, "收件箱");
  assert.equal(await a.getByText("恢复点里的草稿", { exact: true }).count(), 0);
  await nav(a, "设置");
  await a.locator(".rollback").click();
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  await nav(a, "收件箱");
  await a.getByText("恢复点里的草稿", { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Desktop + mobile viewport sync, stale revision, backup checksum and restart rollback passed",
  );
} finally {
  await browser.close();
}
