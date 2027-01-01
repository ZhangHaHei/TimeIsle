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
async function confirm(p, automatic = false) {
  const choice = p.getByLabel("自动同步并记住此设备");
  if (automatic) assert.ok(await choice.isChecked());
  else await choice.uncheck();
  await click(p, "确认同步");
  await p.getByText("同步完成，已保存到本机", { exact: true }).waitFor();
  if (!automatic)
    await p.locator('.sync-badge[data-state="手动同步"]').waitFor();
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
  await b.locator('.sync-badge[data-state="离线"]').waitFor();
  await capture(b, "断网自动重连");
  await nav(b, "设置");
  await b.locator(".syncbox summary").click();
  await b.getByText(/联网后自动重试/).waitFor();
  const uploaded = b.waitForResponse(
    (r) => r.request().method() === "PUT" && r.ok(),
  );
  await b.context().setOffline(false);
  await uploaded;
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  await nav(a, "收件箱");
  await a.evaluate(() => window.dispatchEvent(new Event("online")));
  await a.getByText("断网自动重连", { exact: true }).waitFor();
  await nav(a, "设置");
  await a.locator(".syncbox summary").click();
  // Pair using an actual image of the rendered code, with an isolated mobile profile.
  const phone = await device(390);
  await nav(phone, "设置");
  await phone.locator(".syncbox summary").click();
  await click(phone, "扫码加入");
  const created = a.waitForResponse((r) => r.url().endsWith("/devices/create"));
  await click(a, "生成配对二维码");
  const { invite } = await (await created).json();
  const qr = await a.locator(".pair-qr").screenshot();
  const camera = await device(390);
  await camera.goto(url + "/#pair=" + invite);

  await camera.getByText("获取确认码", { exact: true }).waitFor();
  assert.ok(!camera.url().includes(invite));
  await camera.close();
  await phone
    .getByLabel("配对二维码图片")
    .setInputFiles({ name: "scan.png", mimeType: "image/png", buffer: qr });
  await phone.getByLabel("设备名称").fill("新手机");
  await click(phone, "获取确认码");
  const digits = await phone.locator(".pair-code").innerText();
  assert.match(digits, /^[0-9]{6}$/);
  assert.equal(await phone.locator(".review").count(), 0);
  await a.getByLabel("新设备上的确认码").fill(digits);
  await click(a, "授权这台设备");
  await a.getByText("新手机", { exact: true }).waitFor();
  await phone
    .getByText("同步预览", { exact: true })
    .waitFor({ timeout: 10000 });
  await confirm(phone, true);
  await phone.getByText("停止同步并忘记此设备", { exact: true }).waitFor();
  function nextReport(state, pending) {
    return phone.waitForResponse((r) => {
      const req = r.request();
      if (!r.url().endsWith("/devices/status") || req.method() !== "POST")
        return false;
      const payload = req.postDataJSON();
      assert.deepEqual(Object.keys(payload).sort(), ["pending", "state"]);
      return r.ok() && payload.state === state && payload.pending === pending;
    });
  }
  const syncedStatus = nextReport("synced", 0);
  await phone.reload();
  await nav(phone, "设置");
  await phone.locator(".syncbox summary").click();
  await phone.getByText(/已同步 ·/).waitFor();
  await phone.locator('.sync-badge[data-state="已同步"]').waitFor();
  await syncedStatus;
  const list = async () => {
    const r = await fetch(url + "/api/v1/devices/list", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ overview: "1" }),
    });
    assert.equal(r.status, 200);
    return (await r.json()).devices.find((d) => d.label === "新手机")?.sync;
  };
  assert.equal((await list()).state, "synced");
  for (const width of [320, 390]) {
    await phone.setViewportSize({ width, height: 800 });
    await phone.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    assert.ok(
      await phone.evaluate(() => {
        const header = document.querySelector(".top");
        return (
          document.body.scrollWidth <= innerWidth &&
          header.getBoundingClientRect().top === 0 &&
          header.scrollWidth <= innerWidth
        );
      }),
    );
  }
  const phoneUpload = phone.waitForResponse(
    (r) => r.request().method() === "PUT" && r.ok(),
  );
  const queued = nextReport("pending", 1);
  const delivered = nextReport("synced", 0);
  await capture(phone, "自动同步重启验证");
  await queued;
  await phoneUpload;
  await delivered;
  assert.equal((await list()).pending, 0);
  const paused = nextReport("paused", 0);
  await click(phone, "同步设置 · 已同步");
  await click(phone, "暂停并管理版本");
  await paused;
  assert.equal((await list()).state, "paused");
  const resumed = nextReport("synced", 0);
  await click(phone, "开启本次自动同步");
  await resumed;
  assert.equal((await list()).state, "synced");
  console.log(
    "PASS S02d: paired device status updates for saved changes, acknowledgement, pause and resume",
  );
  await phone.locator('.sync-badge[data-state="已同步"]').waitFor();
  await nav(b, "收件箱");
  await b.evaluate(() => window.dispatchEvent(new Event("online")));
  await b.getByText("自动同步重启验证", { exact: true }).waitFor();
  a.once("dialog", (dialog) => dialog.accept());
  await click(a, "撤销授权");
  await a.getByText("已撤销授权", { exact: true }).waitFor();
  await phone.evaluate(() => window.dispatchEvent(new Event("online")));
  await phone.getByRole("alert").filter({ hasText: "已撤销" }).waitFor();
  await click(phone, "查看设置");
  await phone
    .locator(".syncbox[open] .sync-recovery")
    .getByText(/授权已失效/)
    .waitFor();
  assert.equal(await list(), undefined);
  await phone.reload();
  await nav(phone, "设置");
  await phone.locator(".syncbox summary").click();
  assert.equal(await phone.getByLabel("设备令牌").inputValue(), "");
  await phone.close();
  console.log(
    "QR image and link, approval, remember, restart and revocation passed",
  );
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
  const review = a.getByRole("region", { name: "恢复预览" });
  const apply = review.getByRole("button", { name: "确认恢复" });
  const acknowledge = review.getByLabel("我已核对本机变化和回退方式");
  await review.getByText(/本机有 1 项待同步变化/).waitFor();
  assert.ok(await apply.isDisabled());
  const previousDownload = a.waitForEvent("download");
  await click(review, "导出旧回退点");
  const previous = JSON.parse(
    await readFile(await (await previousDownload).path(), "utf8"),
  );
  assert.equal(previous.format, "TimeIsle");
  assert.ok(!JSON.stringify(previous).includes(key));
  assert.ok(!previous.data.items.some((i) => i.title === "恢复点里的草稿"));
  await acknowledge.check();
  assert.ok(await apply.isEnabled());
  await review.getByLabel("处理方式").selectOption("merge");
  assert.ok(await apply.isDisabled());
  await acknowledge.check();
  await click(review, "取消");
  await load(contents);
  await acknowledge.waitFor();
  assert.ok(!(await acknowledge.isChecked()));
  assert.ok(await apply.isDisabled());
  await acknowledge.check();
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  await a.reload();
  await nav(a, "收件箱");
  assert.equal(await a.getByText("恢复点里的草稿", { exact: true }).count(), 0);
  await nav(a, "设置");
  await a.locator(".rollback").click();
  assert.equal(await acknowledge.count(), 0);
  const draftDownload = a.waitForEvent("download");
  await click(review, "导出旧回退点");
  const draft = JSON.parse(
    await readFile(await (await draftDownload).path(), "utf8"),
  );
  assert.ok(draft.data.items.some((i) => i.title === "恢复点里的草稿"));
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  await nav(a, "收件箱");
  await a.getByText("恢复点里的草稿", { exact: true }).waitFor();
  const narrow = await device(360);
  await nav(narrow, "设置");
  const initialDownload = narrow.waitForEvent("download");
  await click(narrow, "导出 JSON");
  const starting = await readFile(await (await initialDownload).path());
  await nav(narrow, "此刻");
  await click(narrow, "帮我选一件事");
  await click(narrow, "开始专注");
  await narrow.locator('main[aria-busy="false"]').waitFor();
  await nav(narrow, "设置");
  await narrow.getByLabel("备份文件").setInputFiles({
    name: "before.json",
    mimeType: "application/json",
    buffer: starting,
  });
  const timerReview = narrow.getByRole("region", { name: "恢复预览" });
  await timerReview.getByText(/当前计时将由恢复方案替换/).waitFor();
  const choice = timerReview.getByLabel("我已核对本机变化和回退方式");
  assert.ok(
    await timerReview.getByRole("button", { name: "确认恢复" }).isDisabled(),
  );
  assert.ok(
    await timerReview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  );
  await choice.check();
  await click(timerReview, "确认恢复");
  await narrow.getByText("已恢复到本机", { exact: true }).waitFor();
  await narrow.reload();
  await nav(narrow, "设置");
  await narrow.locator(".rollback").click();
  await click(narrow, "确认恢复");
  await narrow.getByText("已恢复到本机", { exact: true }).waitFor();
  const afterDownload = narrow.waitForEvent("download");
  await click(narrow, "导出 JSON");
  const restored = JSON.parse(
    await readFile(await (await afterDownload).path(), "utf8"),
  );
  assert.equal(restored.data.timer.start, 0);
  assert.ok(restored.data.timer.ms > 0);
  assert.equal(
    restored.data.logs.length,
    JSON.parse(starting).data.logs.length,
  );
  await narrow.close();
  console.log(
    "PASS pending changes acknowledged per preview, old rollback export, 360px active timer protected",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Desktop + mobile viewport sync, stale revision, backup checksum and restart rollback passed",
  );
} finally {
  await browser.close();
}
