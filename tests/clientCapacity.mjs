// Run python -B apps/server/client_capacity_smoke.py from the repository root.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import {
  browser,
  errors,
  url,
  click,
  device,
  nav,
  preview,
  confirm,
} from "./syncBrowser.mjs";

const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
const title = "满载跨端验证";
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
async function measure(label, fn) {
  const start = performance.now();
  const result = await fn();
  console.log(label, Math.round(performance.now() - start), "ms");
  return result;
}
async function attach(p, files) {
  await click(p, "快速记录");
  const d = p.locator("dialog[open]");
  await d.getByLabel("标题或想法").fill(title);
  await d
    .getByLabel("选择附件")
    .setInputFiles(files.map((f) => join(process.argv[2], f.name)));
  for (const file of files)
    await d.getByText(file.name, { exact: true }).waitFor();
  await click(d, "保存");
  await d.waitFor({ state: "hidden" });
  await saved(p);
}

async function rejectExtra(p) {
  await click(p, "快速记录");
  const d = p.locator("dialog[open]");
  await d.getByLabel("标题或想法").fill("不应保存");
  await d.getByLabel("选择附件").setInputFiles({
    name: "extra.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("C"),
  });
  await d.getByText("extra.txt", { exact: true }).waitFor();
  await d.getByText(/超出 128 MiB 上限 1 B/).waitFor();
  await click(d, "保存");
  await p.getByText(/原件总量将超过 128 MiB/).waitFor();
  await click(d, "取消");
  await d.waitFor({ state: "hidden" });
}

async function sync(p, token) {
  await preview(p, token);
  await confirm(p);
  await p.getByText("同步预览", { exact: true }).waitFor({ state: "hidden" });
  await saved(p);
}

async function verify(p, files, revision) {
  const result = await p.evaluate(async (title) => {
    const read = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await read(indexedDB.open("timeisle"));
    try {
      const table = db.transaction("workspace").objectStore("workspace");
      const [keys, row] = await Promise.all([
        read(table.getAllKeys()),
        read(table.get(1)),
      ]);
      const data = JSON.parse(row[1]);
      return {
        keys: keys.filter((k) => String(k).startsWith("file/")).sort(),
        matches: data.items
          .filter((i) => i.title === title)
          .map((i) => i.files),
        rejected: data.items.some((i) => i.title === "不应保存"),
        revision: data.local?.sync?.revision,
      };
    } finally {
      db.close();
    }
  }, title);
  assert.deepEqual(result.keys, files.map((f) => "file/" + f.sha256).sort());
  assert.deepEqual(result.matches, [files]);
  assert.equal(result.rejected, false);
  assert.equal(result.revision, revision);
}

async function download(p, files) {
  await nav(p, "设置");
  await p.locator(".attachments summary").click();
  const meter = p.getByLabel("独立原件大小");
  await meter.waitFor();
  const limit = files.reduce((sum, f) => sum + f.size, 0);
  assert.deepEqual(await meter.evaluate((el) => [el.value, el.max]), [
    limit,
    limit,
  ]);
  for (const file of files) {
    const ready = p.waitForEvent("download");
    await click(p.locator(".file-inventory"), "下载附件 " + file.name);
    const download = await ready;
    assert.equal(download.suggestedFilename(), file.name);
    const hash = createHash("sha256");
    let size = 0;
    for await (const block of createReadStream(await download.path())) {
      size += block.length;
      hash.update(block);
    }
    assert.equal(size, file.size);
    assert.equal(hash.digest("hex"), file.sha256);
    await download.delete();
  }
}

try {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(key && other && key !== other);
  const files = JSON.parse(process.argv[3]);
  assert.deepEqual(
    files.map((f) => f.size),
    [67108864, 67108864],
  );
  assert.notEqual(files[0].sha256, files[1].sha256);
  const a = await device(1280),
    b = await device(390);
  assert.notEqual(a.context(), b.context());
  const stages = [],
    reads = [];
  for (const p of [a, b]) {
    p.setDefaultTimeout(100000);
    p.on("request", (req) => {
      if (req.method() !== "POST" || !req.url().endsWith("/workspace/parts"))
        return;
      const op = req.postDataJSON();
      if (op.action === "stage") stages.push(...Object.keys(op.parts));
      if (op.action === "readFile") reads.push(op.file + ":" + op.offset);
    });
  }
  await measure("save", () => attach(a, files));
  await rejectExtra(a);
  await a.reload();
  await saved(a);
  await verify(a, files, undefined);
  await measure("upload", () => sync(a, key));
  await measure("pull", () => sync(b, other));
  await measure("reloadThenOfflineDownload", async () => {
    for (const p of [a, b]) {
      await p.reload();
      await saved(p);
      await p.context().setOffline(true);
      await verify(p, files, 1);
      await download(p, files);
      await p.context().setOffline(false);
    }
  });
  await measure("repeat", () => sync(b, other));
  await verify(b, files, 1);
  const block = 192 * 1024;
  assert.equal(stages.length, 2 * Math.ceil(files[0].size / block));
  assert.equal(new Set(stages).size, stages.length);
  const expected = files.flatMap((f) =>
    Array.from(
      { length: Math.ceil(f.size / (4 * block)) },
      (_, i) => f.sha256 + ":" + i * 4 * block,
    ),
  );
  assert.deepEqual(reads.sort(), expected.sort());
  assert.deepEqual(errors, []);
  console.log(
    "PASS S04l Chrome: 128 MiB, extra byte rejected, reloaded and verified both offline copies, no repeat transfers",
    { staged: stages.length, read: reads.length },
  );
} finally {
  await browser.close();
}
