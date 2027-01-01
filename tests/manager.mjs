import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import {
  browser,
  click,
  nav,
  device,
  url,
  errors,
  confirm,
} from "./syncBrowser.mjs";

const secret = process.env.SMOKE_KEY;
const version = async () => {
  const r = await fetch(url + "/api/v1/workspace/revision", {
    headers: { Authorization: "Bearer " + secret },
  });
  assert.ok(r.ok);
  const data = await r.json();
  if (process.env.QA_NAME) assert.ok(data.space === process.env.QA_NAME);
  return data.revision;
};
// Add display-only fixtures to the real list. No extra grants are issued.
async function checkDeviceFilters(page, panel) {
  const listUrl = "**/api/v1/devices/list";
  const now = Math.floor(Date.now() / 1000);
  const created = now - 10 * 86400;
  const samples = [
    {
      id: "OLD123hidden",
      label: "手机 · 验收",
      created,
      lastSeen: created,
      sync: { state: "paused", pending: 5, receivedAt: created, stale: true },
    },
    {
      id: "NONE42hidden",
      label: "随身阅读设备".repeat(6),
      created,
      lastSeen: null,
      sync: { state: "retry", pending: 3, receivedAt: now, stale: false },
    },
    { id: "LEG120hidden", label: "Legacy Desk", created },
  ];
  await page.route(listUrl, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.devices.push(...samples);
    await route.fulfill({ response, json: body });
  });
  await click(panel, "刷新列表");
  await panel.getByText("已配对设备 · 4").waitFor();
  const pane = panel.locator(".grant-pane");
  const input = pane.getByLabel("查找已配对设备");
  const select = pane.getByLabel("按工作区请求筛选");
  const rows = pane.locator(".balance");
  const revoke = pane.getByRole("button", { name: "撤销授权", exact: true });
  assert.equal(await rows.count(), 4);
  await pane.getByText("尚未收到同步上报").waitFor();
  await pane.getByText("服务器未提供同步状态").waitFor();
  await pane.getByText(/历史上报（已过期） · 已暂停 · 待同步 5 项/).waitFor();
  await pane.getByText(/上次上报 · 等待重试 · 待同步 3 项/).waitFor();
  assert.ok(!(await pane.innerText()).includes("hidden"));
  await page.setViewportSize({ width: 320, height: 720 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  assert.ok(
    await pane.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 320, height: 1180 });
  await pane.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await pane.screenshot({ path: "test-output/grants-320.png" });
  await page.setViewportSize({ width: 320, height: 720 });
  await input.fill("验收");
  assert.equal(await rows.count(), 2);
  await input.press("Tab");
  assert.ok(await select.evaluate((el) => el === document.activeElement));
  await select.selectOption("recent");
  assert.equal(await rows.count(), 1);
  assert.ok(!(await rows.innerText()).includes("OLD123"));
  await select.selectOption("older");
  await rows.getByText("OLD123").waitFor();
  await input.fill("手  ｏｌｄ１２３");
  assert.equal(await rows.count(), 1);
  let cancelled;
  page.once("dialog", async (dialog) => {
    cancelled = dialog.message();
    await dialog.dismiss();
  });
  await revoke.press("Enter");
  assert.match(
    cancelled,
    /手机 · 验收.*\n短编号 OLD123 · 配对于 .*\n最近请求 .*/,
  );
  assert.ok(!cancelled.includes("hidden") && !cancelled.includes(secret));
  assert.equal(await rows.count(), 1);
  await select.selectOption("none");
  await pane.getByText("没有匹配的设备").waitFor();
  await input.fill("");
  await rows.getByText("暂无工作区请求记录").waitFor();
  await select.selectOption("unknown");
  await rows.getByText("服务器未提供请求时间").waitFor();
  await input.fill("hidden");
  await pane.getByText("没有匹配的设备").waitFor();
  await click(pane, "清除筛选");
  assert.equal(await rows.count(), 4);
  await input.fill("LEG120");
  await click(panel, "刷新概览");
  await panel.locator(".overview-heading button:enabled").waitFor();
  assert.equal(await input.inputValue(), "LEG120");
  await page.unroute(listUrl);
  await click(panel, "刷新列表");
  await panel.getByText("已配对设备 · 1").waitFor();
  await pane.getByText("没有匹配的设备").waitFor();
  await click(pane, "清除筛选");
  assert.equal(await rows.count(), 1);
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.setViewportSize({ width: 1280, height: 900 });
  console.log(
    "PASS S02b: device names, short codes, 4 activity groups, keyboard cancellation, 320px dark and refresh",
  );
}
try {
  await mkdir("test-output", { recursive: true });
  assert.equal(await version(), 0);
  const a = await device(1280);
  const panel = a.locator(".web-devices");
  const b = await device(390);
  for (const p of [a, b]) {
    p.setDefaultTimeout(12000);
    await nav(p, "管理中心");
    await p.getByLabel("管理员令牌", { exact: true }).waitFor();
    assert.equal(new URL(p.url()).hash, "#devices");
    await p.waitForFunction(
      () => document.documentElement.scrollWidth <= innerWidth,
    );
    await p.screenshot({
      path: "test-output/manager-" + p.viewportSize().width + ".png",
    });
  }
  await click(panel, "生成配对二维码");
  await panel.getByText(/请先输入原始设备令牌/).waitFor();
  await panel.getByLabel("管理员令牌").fill("wrong");
  await click(panel, "生成配对二维码");
  await panel.getByText(/管理验证失败/).waitFor();
  assert.equal(await panel.locator(".pair-qr").count(), 0);
  await panel.getByLabel("管理员令牌").fill(secret);
  await panel.getByLabel("在此浏览器记住管理登录").check();
  await click(panel, "生成配对二维码");
  await panel.getByText(/服务器尚无工作区版本/).waitFor();
  await panel.locator(".manager-backup").waitFor();
  const qr = await panel.locator(".pair-qr").screenshot();
  assert.equal(await version(), 0);
  await nav(a, "此刻");
  await nav(a, "管理中心");
  assert.ok(await panel.locator(".pair-qr").isVisible());
  await nav(b, "设置");
  await b.locator(".syncbox summary").click();
  await click(b, "扫码加入");
  await b
    .getByLabel("配对二维码图片")
    .setInputFiles({ name: "code.png", mimeType: "image/png", buffer: qr });
  await b.getByLabel("设备名称").fill("手机 · 验收");
  await click(b, "获取确认码");
  const digits = await b.locator(".pair-code").innerText();
  assert.ok(/^\d{6}$/.test(digits));
  await panel.getByLabel("新设备上的确认码").fill(digits);
  await click(panel, "授权这台设备");
  await panel.getByText("手机 · 验收", { exact: true }).waitFor();
  await b.getByText("同步预览", { exact: true }).waitFor();
  assert.equal(await version(), 0);
  console.log(
    "PASS: management login and QR pairing without uploading workspace",
  );
  const paired = await b.getByLabel("设备令牌").inputValue();
  assert.ok(paired.startsWith("ti_paired_"));
  const denied = await fetch(url + "/api/v1/devices/list", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + paired,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(denied.status, 403);
  await a.reload();
  await panel.getByText("手机 · 验收", { exact: true }).waitFor();
  assert.ok(!(await a.content()).includes(secret));
  await click(panel, "预览网页同步");
  await a.getByText("同步预览", { exact: true }).waitFor();
  assert.equal(await version(), 0);
  await confirm(a, true);
  await a.getByText("已记住此设备，重启将自动同步。").waitFor();
  await a.reload();
  await a.locator('.sync-badge[data-state="已同步"]').waitFor();
  await click(a, "同步设置 · 已同步");
  await a.getByText("停止同步并忘记此设备", { exact: true }).waitFor();
  assert.equal(await version(), 1);
  await nav(a, "管理中心");
  await panel.getByText(/版本 1 · 保留 1 个版本/).waitFor();
  await panel
    .locator(".sync-progress")
    .getByText("本机已保存 · 待同步 0 项")
    .waitFor();
  await panel.locator(".sync-progress time").waitFor();
  await panel
    .locator(".device-seen")
    .filter({ hasText: /最近请求/ })
    .waitFor();
  assert.equal(await panel.locator("dd").count(), 4);
  await a.setViewportSize({ width: 390, height: 840 });
  await a.waitForFunction(
    () => document.documentElement.scrollWidth <= innerWidth,
  );
  await panel
    .locator(".manager-overview")
    .screenshot({ path: "test-output/manager-overview.png" });
  await a.setViewportSize({ width: 1280, height: 900 });
  await checkDeviceFilters(a, panel);
  await a.route(
    "**/api/v1/devices/list",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await click(panel, "刷新概览");
  await panel.getByText(/刷新失败，概览/).waitFor();
  assert.equal(await panel.locator(".manager-backup").count(), 0);
  assert.ok(await panel.getByRole("button", { name: "撤销授权" }).isDisabled());
  await click(panel, "刷新概览");
  await panel.locator(".manager-backup").waitFor();
  assert.equal(await version(), 1);
  await click(panel, "刷新列表");
  await panel.locator(".grant-pane .balance button:enabled").waitFor();
  // A confirmed change survives a failure of the *subsequent* list request.
  await a.route(
    "**/api/v1/devices/list",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  a.once("dialog", (d) => d.accept());
  await click(panel, "撤销授权");
  await panel.getByText("请刷新列表以核对当前授权。").waitFor();
  await panel.getByText("已撤销授权", { exact: true }).waitFor();
  assert.equal(await panel.locator(".grant-pane .balance").count(), 0);
  await click(panel, "刷新列表");
  await panel.getByText("暂无已配对设备").waitFor();
  await click(b, "确认同步");
  await b.getByText(/设备令牌无效或已撤销/).waitFor();
  assert.equal(await b.locator(".sync-badge").count(), 0);
  await click(panel, "退出设备管理");
  await panel.getByText(/当前同步登录仍可管理设备/).waitFor();
  await a.reload();
  await a.locator('.sync-badge[data-state="已同步"]').waitFor();
  await panel.getByText(/当前同步登录仍可管理设备/).waitFor();
  await click(a, "同步设置 · 已同步");
  await click(a, "停止同步并忘记此设备");
  await nav(a, "管理中心");
  await a.reload();
  await panel.getByLabel("管理员令牌").waitFor();
  await a.waitForFunction(
    () => !document.querySelector(".web-devices input")?.disabled,
  );
  assert.equal(await panel.getByLabel("管理员令牌").inputValue(), "");
  assert.deepEqual(errors, []);
  console.log(
    "PASS: remembered login, explicit web sync, paired permissions, revoke, logout",
  );
} finally {
  await browser.close();
}
