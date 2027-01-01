import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { chromium } from "playwright-core";

// A temporary disk-backed profile and a unique loopback origin. Chromium
// enforces the limit at transaction commit. No storage APIs are patched.
const html = await readFile("TimeIsle.html");
const server = createServer((_, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
});
const context = await chromium.launchPersistentContext("", {
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const cdp = await context.newCDPSession(page);
  // Set this before the first DB write. Small writes may succeed against an
  // old quota allowance if the override is applied after seeding the DB.
  const limit = 128 * 1024;
  const quota = (quotaSize) =>
    cdp.send("Storage.overrideQuotaForOrigin", { origin, quotaSize });
  const stats = () => cdp.send("Storage.getUsageAndQuota", { origin });
  await quota(limit);
  const initial = await stats();
  assert.ok(initial.overrideActive);
  assert.equal(initial.quota, limit);
  await page.goto(origin);
  await page.locator("main").waitFor();
  const row = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open("timeisle");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction("workspace");
            const get = tx.objectStore("workspace").get(1);
            tx.oncomplete = () => resolve(get.result);
            tx.onabort = () => reject(tx.error);
            db.close();
          };
        }),
    );
  const prior = await row();
  const title = "站点配额不足时的笔记";
  // 256 KiB of text from 192 KiB of random data, large enough even after compression.
  const note = randomBytes(192 * 1024).toString("base64");
  const click = (name, scope = page) =>
    scope.getByRole("button", { name, exact: true }).first().click();
  const dialog = page.locator("dialog");
  await click("笔记", page.locator("aside"));
  await click("新增笔记");
  await dialog.getByLabel("标题或想法").fill(title);
  await dialog.getByLabel("Markdown 正文").fill(note);
  const file = Buffer.concat([
    Buffer.from("%PDF-1.7\n"),
    randomBytes(192 * 1024),
  ]);
  await dialog.getByLabel("选择附件").setInputFiles({
    name: "测试原件.pdf",
    mimeType: "application/pdf",
    buffer: file,
  });
  await dialog.getByText("测试原件.pdf", { exact: true }).waitFor();
  const estimate = await page.evaluate(() => navigator.storage.estimate());
  if (estimate.quota - estimate.usage < file.length) {
    await dialog.getByText(/浏览器站点预计只剩/).waitFor();
    console.log("PASS low site estimate before save");
  }
  await click("保存", dialog);

  await page.getByText(/本机存储空间不足/).waitFor();
  await page.setViewportSize({ width: 320, height: 480 });
  const warning = page.locator(".toast.save-failed");
  await warning.getByText(/请勿清除/).waitFor();
  await warning.screenshot({ path: "test-output/space-failure-320.png" });
  const [failedRevision, failedPayload] = await row();
  assert.equal(failedRevision, prior[0]);
  assert.ok(
    failedPayload === prior[1],
    "Previous snapshot changed on quota failure",
  );
  assert.equal((await stats()).quota, limit);
  page.once("dialog", (d) => d.accept());
  const ready = page.waitForEvent("download");
  await click("导出当前修改");
  const backup = JSON.parse(await readFile(await (await ready).path(), "utf8"));
  function assertDraft(data) {
    const drafts = data.items.filter((i) => i.title === title);
    assert.equal(drafts.length, 1);
    assert.ok(drafts[0].note === note, "Draft body changed");
  }
  assertDraft(backup.data);
  assert.equal(Object.keys(backup.originals).length, 1);
  assert.ok(Object.values(backup.originals)[0] === file.toString("base64"));
  assert.ok(!("local" in backup.data));

  await quota(undefined);
  assert.equal((await stats()).overrideActive, false);
  await click("重试");
  await page.locator('main[aria-busy="false"]').waitFor();
  await page.reload();
  await page.locator("main").waitFor();
  const [revision, payload] = await row();
  assert.equal(revision, prior[0] + 1);
  assertDraft(JSON.parse(payload));
  await click("菜单");
  await click("设置", page.locator("aside"));
  await page.locator(".attachments summary").click();
  const panel = page.getByRole("region", { name: "本机存储概览" });
  await panel.getByText(/当前条目本机原件 192.0 KiB/).waitFor();
  await panel.getByText(/浏览器站点可用约/).waitFor();
  await page.setViewportSize({ width: 320, height: 655 });
  await panel.scrollIntoViewIfNeeded();
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await panel.screenshot({ path: "test-output/site-space-320.png" });
  const original = page.waitForEvent("download");
  await click("下载附件 测试原件.pdf", page.locator(".file-inventory"));
  assert.ok((await readFile(await (await original).path())).equals(file));
  console.log(
    "Chromium IndexedDB 128 KiB origin quota, rollback, export and single retry passed",
  );
} finally {
  await context.close();
  server.close();
}
