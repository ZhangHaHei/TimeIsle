import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import {
  browser,
  errors,
  click,
  device,
  nav,
  preview,
  confirm,
  shots,
} from "./syncBrowser.mjs";
const saved = (p) => p.locator("main[aria-busy=false]").waitFor();
const center = (p) => p.locator(".file-inventory");
const media = async (p) => {
  await nav(p, "设置");
  const box = p.locator(".attachments");
  if (!(await box.evaluate((e) => e.open)))
    await box.locator("summary").click();
};
const dump = (p) =>
  p.evaluate(async () => {
    const get = (req) =>
      new Promise((ok, fail) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    const table = db.transaction("workspace").objectStore("workspace");
    const [keys, row] = await Promise.all([
      get(table.getAllKeys()),
      get(table.get(1)),
    ]);
    db.close();
    return {
      count: keys.filter((k) => String(k).startsWith("file/")).length,
      data: JSON.parse(row[1]),
    };
  });
const title = "窗边的木书架";
const link = "https://example.org/wood?utm_source=work#1";
const input = [
  title,
  "[木工手册](" + link + ")",
  "https://example.org/wood#1",
  "练琴15分钟",
  title,
  "周末买木料",
].join("\n");
async function paste(p) {
  await nav(p, "收件箱");
  await click(p, "批量收件");
  const d = p.locator("dialog");
  await d.getByLabel("文字和链接").fill(input);
  await d.getByLabel("统一标签").fill("#周末 设计,设计");
  await click(d, "预览 · 6 条");
  return d;
}
const file = "书架参考.pdf",
  bytes = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(920123, 43)]);
let stage = "bulk";
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  for (const p of [a, b]) p.setDefaultTimeout(12500);
  const initial = (await dump(a)).data.items.length;
  let d = await paste(a);
  assert.equal(await d.locator("input:checked").count(), 4);
  await click(d, "修改第 4 行");
  await d.locator(".capture-edit input").fill("练琴30分钟");
  await click(d, "确定修改");
  await d.getByLabel("收取第 6 行").uncheck();
  await shots(a, ".batch-capture", "bulk-preview");
  await click(d, "存入收件箱 · 3");
  await saved(a);
  const fresh = (await dump(a)).data.items.slice(0, 3);
  assert.deepEqual(
    fresh.map((i) => i.title),
    [title, "木工手册", "练琴30分钟"],
  );
  assert.equal(fresh[1].note, link);
  for (const i of fresh) {
    assert.equal(i.kind, "收件箱");
    assert.deepEqual(i.tags, ["周末", "设计"]);
  }
  await click(a, "撤销批量收件");
  await saved(a);
  assert.equal((await dump(a)).data.items.length, initial);
  d = await paste(a);
  await click(d, "存入收件箱 · 4");
  await saved(a);
  await a.reload();
  d = await paste(a);
  assert.equal(await d.locator("input:checked").count(), 0);
  await click(d, "返回编辑");
  await click(d, "保留整段");
  await click(d, "预览 · 1 条");
  await click(d, "关闭");
  assert.equal((await dump(a)).data.items.length, initial + 4);
  console.log(
    "PASS batch capture, inline editing, duplicate checks, tags, undo, reload and cancel",
  );
  stage = "quick capture";
  await click(a, "快速记录");
  const heading = d.getByLabel("标题或想法");
  await heading.fill("未保存的想法");
  await click(d, "批量收件");
  assert.equal(await d.getByLabel("文字和链接").inputValue(), "未保存的想法");
  await click(d, "取消");
  assert.equal(await heading.inputValue(), "未保存的想法");
  await heading.fill("");
  await heading.evaluate((el, value) => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", value);
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, input);
  assert.equal(await d.getByLabel("文字和链接").inputValue(), input);
  await click(d, "取消");
  await click(d, "关闭");
  assert.equal((await dump(a)).data.items.length, initial + 4);
  stage = "upload";
  await click(a, "快速记录");
  await d.getByLabel("标题或想法").fill("资料样本");
  // Use an intentionally low estimate without changing the real IndexedDB
  // limit. The draft warning is advisory and must clear after removal.
  await a.evaluate(() => {
    Object.defineProperty(navigator.storage, "estimate", {
      configurable: true,
      value: async () => ({ usage: 1024, quota: 2048 }),
    });
  });
  await d
    .getByLabel("选择附件")
    .setInputFiles({ name: file, mimeType: "application/pdf", buffer: bytes });
  const draftWarning = d.getByText(/浏览器站点预计只剩/);
  await draftWarning.waitFor();
  await click(d, "移除附件 " + file);
  await draftWarning.waitFor({ state: "hidden" });
  await a.evaluate(() => {
    delete navigator.storage.estimate;
  });
  await d
    .getByLabel("选择附件")
    .setInputFiles({ name: file, mimeType: "application/pdf", buffer: bytes });
  await d.getByText(file, { exact: true }).waitFor();
  await click(d, "保存");
  await saved(a);
  await preview(a, process.env.SMOKE_KEY);
  await confirm(a, true);
  const reads = [];
  b.on("request", (req) => {
    if (req.url().endsWith("/workspace/parts") && req.method() === "POST") {
      const op = req.postDataJSON();
      if (op.action === "readFile") reads.push(op.offset);
    }
  });
  stage = "lazy preview";
  await media(b);
  await b.getByLabel("按需下载新附件").check();
  await saved(b);
  await preview(b, process.env.OTHER_KEY);
  await confirm(b, true);
  await media(b);
  const c = center(b);
  const waiting = c.locator(".file-meta").getByText("未下载", { exact: true });
  await waiting.waitFor();
  assert.deepEqual(reads, []);
  assert.equal((await dump(b)).count, 0);
  const collected = (await dump(b)).data.items.find(
    (i) => i.title === "木工手册",
  );
  assert.equal(collected.note, link);
  await click(b, "导出 JSON");
  await b.getByText(/仍有未下载的附件/).waitFor();
  await b.reload();
  await media(b);
  await waiting.waitFor();
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  stage = "refresh remote revision";
  const prior = (await dump(b)).data.local.sync.revision;
  await nav(a, "收件箱");
  await a.getByText("资料样本", { exact: true }).first().click();
  await d.getByLabel("标题或想法").fill("资料样本修订");
  await click(d, "保存");
  await saved(a);
  await a.locator('.sync-badge[data-state="已同步"]').waitFor();
  await b.reload();
  await media(b);
  await c.getByText(/资料样本修订/).waitFor({ timeout: 22000 });
  await saved(b);
  const updated = (await dump(b)).data;
  assert.ok(updated.local.sync.revision > prior);
  assert.deepEqual(Object.values(updated.cache.remote), [
    updated.local.sync.revision,
  ]);
  assert.deepEqual(reads, []);
  stage = "limited site space";
  const panel = b.getByRole("region", { name: "本机存储概览" });
  await panel.getByText(/未下载 1 份/).waitFor();
  await b.evaluate(() => {
    Object.defineProperty(navigator.storage, "estimate", {
      configurable: true,
      value: async () => ({ usage: 1024, quota: 2048 }),
    });
  });
  await click(panel, "刷新估算");
  await panel.getByText(/预计站点空间不足/).waitFor();
  let warning = "";
  b.once("dialog", async (dialog) => {
    warning = dialog.message();
    await dialog.dismiss();
  });
  await click(b, "全部取回 · 1 份");
  await b.getByText(/已取消取回/).waitFor();
  assert.match(warning, /站点预计只剩/);
  assert.equal((await dump(b)).count, 0);
  assert.deepEqual(reads, []);
  await b.evaluate(() => {
    Object.defineProperty(navigator.storage, "estimate", {
      configurable: true,
      value: async () => {
        throw new Error("unavailable");
      },
    });
  });
  await click(panel, "刷新估算");
  await panel.getByText(/未提供可用空间估算/).waitFor();
  await b.evaluate(() => {
    delete navigator.storage.estimate;
  });
  await click(panel, "刷新估算");
  await panel.getByText(/浏览器站点可用约/).waitFor();
  stage = "offline";
  await b.context().setOffline(true);
  await click(c, "取回原件 " + file);
  await c.locator('[role="alert"]').first().waitFor();
  assert.equal((await dump(b)).count, 0);
  await b.context().setOffline(false);
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  stage = "interrupted second chunk";
  await b.route("**/workspace/parts", (r) => {
    const op = r.request().postDataJSON();
    return op.action === "readFile" && op.offset === 786432
      ? r.abort()
      : r.continue();
  });
  reads.length = 0;
  await click(c, "取回原件 " + file);
  await c.locator('[role="alert"]').first().waitFor();
  assert.equal((await dump(b)).count, 0);
  assert.deepEqual(reads, [0, 786432]);
  await b.unroute("**/workspace/parts");
  stage = "get file";
  await click(c, "取回原件 " + file);
  await c.locator(".file-meta").getByText("已同步", { exact: true }).waitFor();
  assert.equal((await dump(b)).count, 1);
  assert.deepEqual(reads, [0, 786432, 786432]);
  const dl = b.waitForEvent("download");
  await click(c, "下载附件 " + file);
  assert.deepEqual(await readFile(await (await dl).path()), bytes);
  await shots(b, ".file-inventory", "cloud-files");
  stage = "release filter";
  await c.getByText(/可释放 1 份本机副本/).waitFor();
  await click(c, "只看可释放副本");
  assert.equal(await c.getByLabel("原件状态").inputValue(), "可释放");
  assert.equal(await c.locator(".file-list li").count(), 1);
  await click(c, "返回全部附件");
  assert.equal(await c.getByLabel("原件状态").inputValue(), "");
  stage = "cancel release";
  b.once("dialog", (d) => d.dismiss());
  await click(c, "释放本机副本 " + file);
  assert.equal((await dump(b)).count, 1);
  stage = "failed release";
  await b.route("**/workspace/parts", (r) =>
    r.request().postDataJSON()?.action === "checkFiles"
      ? r.abort()
      : r.continue(),
  );
  b.once("dialog", (d) => d.accept());
  await click(c, "释放本机副本 " + file);
  await c.locator('[role="alert"]').first().waitFor();
  assert.equal((await dump(b)).count, 1);
  await b.unroute("**/workspace/parts");
  stage = "release";
  b.once("dialog", (d) => d.accept());
  await click(c, "释放本机副本 " + file);
  await waiting.waitFor();
  assert.equal((await dump(b)).count, 0);
  stage = "cancel ongoing retrieval";
  let resume;
  const block = new Promise((resolve) => {
    resume = resolve;
  });
  await b.route("**/workspace/parts", async (r) => {
    if (r.request().postDataJSON().action === "readFile") await block;
    return r.continue();
  });
  const started = b.waitForRequest(
    (req) =>
      req.url().endsWith("/workspace/parts") &&
      req.postDataJSON().action === "readFile",
  );
  await click(c, "取回原件 " + file);
  await started;
  await click(c, "取消传输 " + file);
  resume();
  await c
    .getByText(/操作已取消/)
    .first()
    .waitFor();
  assert.equal((await dump(b)).count, 0);
  await b.unroute("**/workspace/parts");
  stage = "restore all";
  await click(b, "全部取回 · 1 份");
  await c.locator(".file-meta").getByText("已同步", { exact: true }).waitFor();
  assert.equal((await dump(b)).count, 1);
  const out = b.waitForEvent("download");
  await click(b, "导出 JSON");
  const backup = JSON.parse(await readFile(await (await out).path(), "utf8"));
  assert.equal(backup.data.cache, undefined);
  assert.equal(Object.keys(backup.originals).length, 1);
  assert.equal((await dump(a)).count, 1);
  assert.deepEqual(errors, []);
  console.log(
    "PASS selective download, no transfer in preview, offline retry, verified bytes, release failure protection, restore all and backup isolation",
  );
  stage = "automatic refill";
  b.once("dialog", (d) => d.accept());
  await click(c, "释放本机副本 " + file);
  await waiting.waitFor();
  await saved(b);
  const version = (await dump(b)).data.local.sync.revision;
  await b.getByLabel("按需下载新附件").uncheck();
  await c.locator(".file-meta").getByText("已同步", { exact: true }).waitFor();
  const refilled = await dump(b);
  assert.equal(refilled.count, 1);
  assert.equal(refilled.data.local.sync.revision, version);
  assert.deepEqual(refilled.data.cache, { onDemand: false, remote: {} });
  console.log(
    "PASS remote revision refresh without transfer and auto refill without a new version",
  );
  stage = "manual sync";
  const manual = await device(1280);
  await media(manual);
  await manual.getByLabel("按需下载新附件").check();
  await saved(manual);
  await preview(manual, process.env.OTHER_KEY);
  await confirm(manual);
  assert.equal((await dump(manual)).count, 0);
  await media(manual);
  await manual.getByLabel("按需下载新附件").uncheck();
  await saved(manual);
  await preview(manual, process.env.OTHER_KEY);
  await confirm(manual);
  await manual.reload();
  await media(manual);
  assert.equal((await dump(manual)).count, 1);
  assert.deepEqual((await dump(manual)).data.cache, {
    onDemand: false,
    remote: {},
  });
  console.log(
    "PASS manual-only sync, filling previously deferred originals on unchanged versions",
  );
  stage = "android save bridge";
  await manual.evaluate(() => {
    window.savedFiles = [];
    window.TimeIsleFiles = {
      onmessage: null,
      postMessage(raw) {
        const message = JSON.parse(raw);
        if (message.action === "choose") {
          this.current = {
            name: message.name,
            size: message.size,
            chunks: [],
            offset: 0,
          };
        } else if (message.action === "write") {
          if (this.current.offset !== message.offset)
            throw Error("invalid offset");
          this.current.chunks.push(message.bytes);
          this.current.offset += atob(message.bytes).length;
          if (this.current.offset === this.current.size)
            window.savedFiles.push(this.current);
        } else throw Error(message.action);
        this.onmessage({
          data: JSON.stringify({
            id: message.id,
            status: "ok",
            offset: this.current.offset,
          }),
        });
      },
    };
  });
  async function savedFile(i) {
    await manual.waitForFunction((n) => window.savedFiles.length > n, i);
    const { name, size, chunks } = await manual.evaluate(
      (n) => window.savedFiles[n],
      i,
    );
    const body = Buffer.concat(
      chunks.map((part) => Buffer.from(part, "base64")),
    );
    assert.equal(body.length, size);
    return { name, body };
  }
  await click(manual, "导出 JSON");
  const json = await savedFile(0);
  assert.match(json.name, /^TimeIsle-.*\.json$/);
  assert.deepEqual(
    JSON.parse(json.body.toString()).originals,
    backup.originals,
  );
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const markdown = "## 结构\n![木材](data:image/png;base64," + png + ")";
  stage = "markdown";
  await nav(manual, "笔记");
  await click(manual, "新增笔记");
  const form = manual.locator("dialog");
  await form.getByLabel("标题或想法").fill("材料清单");
  await form.getByLabel("Markdown 正文").fill(markdown);
  await click(form, "导出 .md");
  const md = await savedFile(1);
  assert.equal(md.name, "材料清单.md");
  assert.equal(md.body.toString(), markdown);
  await click(form, "保存");
  await saved(manual);
  stage = "image";
  await media(manual);
  await manual.getByLabel("下载原图 1").click();
  const image = await savedFile(2);
  assert.equal(image.name, "TimeIsle-1.png");
  assert.equal(image.body.toString("base64"), png);
  assert.deepEqual(errors, []);
  console.log(
    "PASS Android save bridge simulation, JSON originals, Markdown and PNG exact bytes",
  );
} catch (e) {
  console.log("failed at", stage, errors.slice(0, 1));
  throw e;
} finally {
  await browser.close();
}
