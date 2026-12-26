import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "playwright-core";

// Use a throwaway HTTP origin and an isolated Chromium profile.
const html = await readFile("TimeIsle.html");
const server = createServer((_, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
});
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;

  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(6500);
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  await page.goto(origin);
  await page.locator("main").waitFor();
  const row = async (damage = false) =>
    page.evaluate(
      (damage) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open("timeisle");
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(
              "workspace",
              damage ? "readwrite" : "readonly",
            );
            const store = tx.objectStore("workspace");
            if (damage) store.put(null, 1);
            const get = store.get(1);
            tx.oncomplete = () => {
              db.close();
              resolve(get.result);
            };
            tx.onabort = () => reject(tx.error);
          };
        }),
      damage,
    );
  const prior = await row();
  const title = "空间不足时的临时想法";
  // Chromium may ignore the CDP quota override. Fail just this workspace put,
  // leaving the actual version check, abort, retry and reload to IndexedDB.
  await page.evaluate((title) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (
        this.transaction.db.name === "timeisle" &&
        this.name === "workspace" &&
        key === 1 &&
        value?.[1]?.includes(title)
      ) {
        IDBObjectStore.prototype.put = put;
        this.transaction.addEventListener(
          "abort",
          () => {
            window.quotaWriteAborted = true;
          },
          { once: true },
        );
        throw new DOMException("Simulated full storage", "QuotaExceededError");
      }
      return put.apply(this, arguments);
    };
  }, title);
  await button("快速记录").click();
  await page.locator("dialog input").first().fill(title);
  await page
    .locator("dialog")
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await page.getByText(/本机存储空间不足/).waitFor();
  await page.waitForFunction(() => window.quotaWriteAborted);
  assert.deepEqual(await row(), prior);
  page.once("dialog", (d) => d.accept());
  const ready = page.waitForEvent("download");
  await button("导出当前修改").click();
  const backup = JSON.parse(await readFile(await (await ready).path(), "utf8"));
  assert.ok(backup.data.items.some((i) => i.title === title));
  assert.ok(!("local" in backup.data));
  await button("重试").click();
  await page.locator('main[aria-busy="false"]').waitFor();
  await page.reload();
  await page.locator("main").waitFor();
  const [revision, payload] = await row();
  assert.equal(revision, prior[0] + 1);
  assert.equal(
    JSON.parse(payload).items.filter((i) => i.title === title).length,
    1,
  );
  console.log(
    "Injected IndexedDB QuotaExceededError, transaction abort, emergency export and retry passed",
  );
  await row(true);
  await page.reload();
  await page.getByText("无法打开本地数据").waitFor();
  assert.equal(await row(), null);
  console.log("Malformed IndexedDB record was not reseeded");
  const choose = (target, data) =>
    target.getByLabel("选择 JSON 备份").setInputFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  const activate = "确认创建恢复副本";
  await page.setViewportSize({ width: 390, height: 820 });
  await choose(page, { ...backup, sha256: "bad" });
  await page.getByRole("alert").waitFor();
  assert.equal(await button(activate).count(), 0);
  assert.equal(await row(), null);
  await choose(page, backup);
  await button(activate).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await button("取消").click();
  await page.reload();
  await page.getByText("无法打开本地数据").waitFor();
  // A stale second preview must never overwrite the first confirmed recovery.
  const other = await context.newPage();
  other.setDefaultTimeout(6500);
  await other.goto(origin);
  await choose(other, backup);
  await other.getByRole("button", { name: activate }).waitFor();
  await choose(page, backup);
  await button(activate).click();
  await page.locator("main").waitFor();
  await other.getByRole("button", { name: activate }).click();
  await other.getByRole("alert").waitFor();
  await other.close();
  await page.setViewportSize({width:1280,height:840});
  await button("设置").click();
  await page.getByText(/IndexedDB · 恢复副本/).waitFor();
  await button("收件箱").click();
  await page.getByText(title, { exact: true }).first().waitFor();
  await button("快速记录").click();
  const update = "恢复后继续记录";
  await page.locator("dialog input").first().fill(update);
  await page
    .locator("dialog")
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await page.locator('main[aria-busy="false"]').waitFor();
  await page.reload();
  await button("收件箱").click();
  await page.getByText(update, { exact: true }).first().waitFor();
  assert.equal(await row(), null);
  console.log(
    "Recovery validation, cancellation, concurrent restore guard and isolated edits passed",
  );
} finally {
  await browser.close();
  server.close();
}
