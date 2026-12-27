import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import {
  browser,
  errors,
  click,
  device,
  nav,
  preview,
  confirm,
  url,
} from "./syncBrowser.mjs";

const file = "大文件测试.pdf";
const size = 33 * 1024 * 1024;
async function checkStorage(page, sha) {
  const actual = await page.evaluate(async (key) => {
    const get = (req) =>
      new Promise((ok, fail) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    const table = db.transaction("workspace").objectStore("workspace");
    const [keys, row, blob] = await Promise.all([
      get(table.getAllKeys()),
      get(table.get(1)),
      get(table.get("file/" + key)),
    ]);
    db.close();
    return [
      keys.filter((k) => String(k).startsWith("file/")).length,
      row[1].length < 256 * 1024,
      blob?.size,
    ];
  }, sha);
  assert.deepEqual(actual, [1, true, size]);
}
async function verifyDownload(page, sha) {
  await page.reload();
  await nav(page, "设置");
  await page.locator(".attachments summary").click();
  await checkStorage(page, sha);
  const event = page.waitForEvent("download");
  await click(page.locator(".file-inventory"), "下载附件 " + file);
  const bytes = await readFile(await (await event).path());
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sha);
}
try {
  const a = await device(1280),
    b = await device(390);
  for (const p of [a, b]) p.setDefaultTimeout(60000);
  const d = a.locator("dialog");
  await click(a, "快速记录");
  await d.getByLabel("标题或想法").fill("大文件跨端取回");
  const sha = await d.locator(".file-fields").evaluate(
    async (zone, { size, file }) => {
      const data = new Uint8Array(size).fill(65);
      // Many different blocks, including duplicate blocks across batch boundaries.
      for (let i = 0; i * 196608 < size; i++) data[i * 196608] = i % 37;
      data.set(new TextEncoder().encode("%PDF-1.7\n"));
      const dt = new DataTransfer();
      dt.items.add(new File([data], file, { type: "application/pdf" }));
      zone.dispatchEvent(
        new DragEvent("drop", {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      );
      const hash = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(hash), (x) =>
        x.toString(16).padStart(2, "0"),
      ).join("");
    },
    { size, file },
  );
  await d.getByText(file, { exact: true }).waitFor();
  await click(d, "保存");
  await a.locator('main[aria-busy="false"]').waitFor();
  await a.reload();
  await checkStorage(a, sha);
  await preview(a, process.env.SMOKE_KEY);
  await confirm(a, true);
  const offsets = [];
  let interrupt = true;
  await b.route("**/workspace/parts", (route) => {
    const op = route.request().postDataJSON();
    if (op.action === "readFile") {
      offsets.push(op.offset);
      if (op.offset > 0 && interrupt) {
        interrupt = false;
        return route.abort("internetdisconnected");
      }
    }
    return route.continue();
  });
  await nav(b, "设置");
  const box = b.locator(".syncbox");
  if (!(await box.evaluate((x) => x.open)))
    await box.locator("summary").click();
  await box.getByLabel("服务器地址").fill(url);
  await box.getByLabel("设备令牌").fill(process.env.OTHER_KEY);
  await click(b, "预览同步");
  await b
    .locator(".feedback")
    .filter({ hasText: /操作未完成|中断/ })
    .waitFor();
  await click(b, "预览同步");
  await b.getByText("同步预览", { exact: true }).waitFor();
  await confirm(b, true);
  await b.getByText("停止同步并忘记此设备", { exact: true }).waitFor();
  assert.equal(offsets.filter((n) => n === 0).length, 1);
  assert.equal(offsets.length, Math.ceil(size / (768 * 1024)) + 1);
  await verifyDownload(b, sha);
  const result = b.waitForEvent("download");
  await click(b, "导出 JSON");
  const path = await (await result).path();
  assert.ok((await stat(path)).size > size);
  const c = await device(390);
  c.setDefaultTimeout(60000);
  await nav(c, "设置");
  await c.getByLabel("备份文件").setInputFiles(path);
  await click(c, "确认恢复");
  await c.getByText("已恢复到本机", { exact: true }).waitFor();
  await verifyDownload(c, sha);
  const old = await device(390);
  old.setDefaultTimeout(15000);
  const legacy = await c.evaluate(async () => {
    const get = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    const entry = await get(
      db.transaction("workspace").objectStore("workspace").get(1),
    );
    db.close();
    const item = JSON.parse(entry[1]).items.find(
      (i) => i.title === "大文件跨端取回",
    );
    item.files = [{ name: "旧资料.md", body: btoa("old document") }];
    return {
      items: [item],
      dirs: [],
      pools: [],
      logs: [],
      timer: null,
      dark: false,
    };
  });
  await nav(old, "设置");
  await old.getByLabel("备份文件").setInputFiles({
    name: "旧版.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await click(old, "确认恢复");
  await old.getByText("已恢复到本机", { exact: true }).waitFor();
  await old.locator(".attachments summary").click();
  await click(old, "预览迁移旧附件");
  await click(old, "取消迁移");
  await click(old, "预览迁移旧附件");
  await click(old, "确认迁移旧附件");
  await old.locator('main[aria-busy="false"]').waitFor();
  await old.reload();
  await nav(old, "设置");
  await old.locator(".attachments summary").click();
  await old.getByLabel("独立原件大小").waitFor();
  const oldDownload = async () => {
    const event = old.waitForEvent("download");
    await click(old.locator(".file-inventory"), "下载附件 旧资料.md");
    assert.equal(
      await readFile(await (await event).path(), "utf8"),
      "old document",
    );
  };
  await oldDownload();
  await old.getByRole("button", { name: /^回退到/ }).click();
  await click(old, "确认恢复");
  await old.getByText("已恢复到本机", { exact: true }).waitFor();
  await old.getByRole("button", { name: "预览迁移旧附件" }).waitFor();
  await oldDownload();
  // Both profiles opted into automatic sync during the initial exchange.
  // Verify a new original travels once, even when we later rename its source.
  const uploaded = [];
  a.on("request", (req) => {
    if (req.url().endsWith("/workspace/parts") && req.method() === "POST") {
      const op = req.postDataJSON();
      if (op.action === "stage") uploaded.push(...Object.keys(op.parts));
    }
  });
  const note = "自动同步测试原文";
  const filename = "新的资料.md";
  await click(a, "快速记录");
  await d.getByLabel("标题或想法").fill("新的资料");
  await d
    .getByLabel("选择附件")
    .setInputFiles({
      name: filename,
      mimeType: "text/markdown",
      buffer: Buffer.from(note),
    });
  await d.getByText(filename, { exact: true }).waitFor();
  await click(d, "保存");
  await a.locator('main[aria-busy="false"]').waitFor();
  await a.locator('.sync-badge[data-state="已同步"]').waitFor();
  const inventory = b.locator(".file-inventory");
  await inventory.getByText(filename, { exact: true }).waitFor();
  assert.equal(uploaded.length, 1);
  const incoming = b.waitForEvent("download");
  await click(inventory, "下载附件 " + filename);
  assert.equal(await readFile(await (await incoming).path(), "utf8"), note);
  const readCount = offsets.length;
  await nav(a, "收件箱");
  await a
    .locator("button.title")
    .filter({ hasText: "新的资料" })
    .first()
    .click();
  await d.getByLabel("标题或想法").fill("只改标题测试");
  await click(d, "保存");
  await a.locator('main[aria-busy="false"]').waitFor();
  await a.locator('.sync-badge[data-state="已同步"]').waitFor();
  await inventory.getByText(/只改标题测试/).waitFor();
  assert.equal(uploaded.length, 1);
  assert.equal(offsets.length, readCount);
  console.log(
    "PASS: automatic original transfer, no repeated file bytes after title edit",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: 33 MiB independent blob, small workspace, resumed download, JSON recovery byte checks, legacy conversion and rollback",
  );
} finally {
  await browser.close();
}
