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
} finally {
  await browser.close();
  server.close();
}
