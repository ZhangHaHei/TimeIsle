import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { readFile, mkdir } from "node:fs/promises";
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

const title = "木工入门 · 书架图纸与安装说明";
const pdf = "书架组装图.pdf",
  memo = "工具清单.md",
  txt = "测量结果.txt";
const original = [pdf, memo, txt];
const center = (p) => p.locator(".file-inventory");
const list = (p) => center(p).locator(".file-list bdi").allTextContents();
const stored = (p) => p.locator('main[aria-busy="false"]').waitFor();
const pick = (p, label, value) =>
  center(p).getByLabel(label, { exact: true }).selectOption({ label: value });
const ordered = (p) => pick(p, "附件列表排序", "来源内顺序");
const waitStatus = (p, status, n) =>
  center(p)
    .locator(".file-meta")
    .getByText(status, { exact: true })
    .nth(n - 1)
    .waitFor();
async function open(p) {
  await nav(p, "设置");
  const box = p.locator(".attachments");
  if (!(await box.evaluate((el) => el.open)))
    await box.locator("summary").click();
  await center(p).getByText("附件中心", { exact: true }).waitFor();
}
async function capture(p, title, files) {
  await click(p, "快速记录");
  const d = p.locator("dialog");
  await d.getByLabel("标题或想法").fill(title);
  await d.getByLabel("选择附件").setInputFiles(
    files.map(([name, text]) => ({
      name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(text),
    })),
  );
  await d
    .locator(".file-fields li")
    .nth(files.length - 1)
    .waitFor();
  return d;
}
async function accept(p, key) {
  await preview(p, key);
  await confirm(p);
  await stored(p);
}
// Check the standalone file as well. Identical names must never identify an original.
async function offlineNames() {
  const p = await device(1280);
  await p.goto(pathToFileURL("TimeIsle.html").href);
  await p.context().setOffline(true);
  for (let n = 0; n < 2; n++) {
    const draft = await capture(
      p,
      "本地条目" + n,
      Array.from({ length: 5 }, (_, i) => [
        "同名.txt",
        "hello-" + i + "-" + (i === 0 ? 0 : n),
      ]),
    );
    await click(draft, "保存");
    await stored(p);
  }
  await p.reload();
  await open(p);
  const box = center(p);
  await box.getByText("共 10 项引用").waitFor();
  assert.equal(await box.locator("li").count(), 8);
  await click(box, "查看更多附件");
  assert.equal(await box.locator("li").count(), 10);
  await click(box, "核验原件");
  await box.getByText(/已核验 9 份独立原件/).waitFor();
  await box.getByLabel("按文件名或来源查找附件").fill("本地条目1");
  await box.getByText("找到 5 / 10 项").waitFor();
  await click(box, "调整附件顺序 本地条目1");
  await click(box, "下移附件 同名.txt");
  await click(box, "保存顺序");
  await stored(p);
  const download = p.waitForEvent("download");
  await click(box, "下载附件 同名.txt");
  assert.equal(
    await readFile(await (await download).path(), "utf8"),
    "hello-1-1",
  );
  console.log(
    "PASS standalone HTML: offline pagination, same-name order, deduplication and download bytes",
  );
}
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  for (const page of [a, b]) page.setDefaultTimeout(12000);
  const d = await capture(a, title, [
    [pdf, "%PDF-1.7\n" + "a".repeat(32768)],
    [memo, "木工胶、螺丝刀"],
    [txt, "38"],
  ]);
  await click(d, "上移附件 " + memo);
  assert.deepEqual(await d.locator(".file-fields bdi").allTextContents(), [
    memo,
    pdf,
    txt,
  ]);
  await click(d, "保存");
  await stored(a);
  await open(a);
  await waitStatus(a, "仅本机", 3);
  await ordered(a);
  assert.deepEqual(await list(a), [memo, pdf, txt]);
  await click(center(a), "调整附件顺序 " + title);
  await click(center(a), "下移附件 " + memo);
  assert.deepEqual(await list(a), original);
  await click(center(a), "取消排序");
  assert.deepEqual(await list(a), [memo, pdf, txt]);
  await accept(a, process.env.SMOKE_KEY);
  await waitStatus(a, "已同步", 3);
  await accept(b, process.env.OTHER_KEY);
  await open(b);
  await waitStatus(b, "已同步", 3);
  await pick(b, "附件类型", "PDF");
  await pick(b, "附件来源", "收件箱");
  await pick(b, "原件状态", "已同步");
  await center(b).getByLabel("按文件名或来源查找附件").fill("安装");
  assert.deepEqual(await list(b), [pdf]);
  await pick(b, "原件状态", "仅本机");
  await center(b).getByText("没有匹配的附件。").waitFor();
  await click(center(b), "清除筛选");
  await click(center(b), "核验原件");
  await center(b)
    .getByText(/已核验 3 份独立原件/)
    .waitFor();
  await shots(b, ".file-inventory", "center");
  await click(b, "切换主题");
  await waitStatus(b, "已同步", 3);
  await center(b)
    .getByText(/已核验 3 份独立原件/)
    .waitFor();
  await click(center(b), "调整附件顺序 " + title);
  await shots(b, ".file-sorter", "center-sort");
  const up = center(b).getByRole("button", {
    name: "上移附件 " + pdf,
    exact: true,
  });
  await up.focus();
  await b.keyboard.press("Enter");
  await b.waitForFunction(
    () =>
      document.activeElement?.getAttribute("aria-label") ===
      "下移附件 书架组装图.pdf",
  );
  assert.deepEqual(await list(b), original);
  await click(center(b), "保存顺序");
  await stored(b);
  await b.reload();
  await open(b);
  await ordered(b);
  assert.deepEqual(await list(b), original);
  const bytes = [];
  for (const page of [a, b])
    page.on("request", (req) => {
      if (req.method() !== "POST" || !req.url().endsWith("/workspace/parts"))
        return;
      const op = req.postDataJSON();
      if (["stage", "readFile"].includes(op.action)) bytes.push(op.action);
    });
  await accept(b, process.env.OTHER_KEY);
  await accept(a, process.env.SMOKE_KEY);
  await ordered(a);
  assert.deepEqual(await list(a), original);
  assert.deepEqual(bytes, []);
  const exported = a.waitForEvent("download");
  await click(a, "导出 JSON");
  const raw = await readFile(await (await exported).path());
  const refs = JSON.parse(raw).data.items.find(
    (item) => item.title === title,
  ).files;
  assert.deepEqual(
    refs.map((f) => f.name),
    original,
  );
  const pending = await capture(a, "另一条资料", [[memo, "不同内容"]]);
  await click(pending, "保存");
  await stored(a);
  await waitStatus(a, "待上传", 1);
  await pick(a, "原件状态", "待上传");
  assert.deepEqual(await list(a), [memo]);
  const c = await device(390);
  await nav(c, "设置");
  await c.getByLabel("备份文件").setInputFiles({
    name: "恢复.json",
    mimeType: "application/json",
    buffer: raw,
  });
  await click(c, "确认恢复");
  await c.getByText("已恢复到本机", { exact: true }).waitFor();
  await open(c);
  await ordered(c);
  await waitStatus(c, "仅本机", 3);
  assert.deepEqual(await list(c), original);
  // Corrupt a disposable profile only. Missing bytes and same-length corruption have different symptoms.
  await c.evaluate(
    (files) =>
      new Promise((ok, fail) => {
        const req = indexedDB.open("timeisle");
        req.onsuccess = () => {
          const db = req.result,
            tx = db.transaction("workspace", "readwrite"),
            table = tx.objectStore("workspace");
          table.delete("file/" + files[2].sha256);
          table.put(
            new Blob(["X".repeat(files[0].size)]),
            "file/" + files[0].sha256,
          );
          tx.oncomplete = () => {
            db.close();
            ok();
          };
          tx.onabort = () => fail(tx.error);
        };
        req.onerror = () => fail(req.error);
      }),
    refs,
  );
  await c.reload();
  await c.context().setOffline(true);
  await open(c);
  await waitStatus(c, "缺件", 1);
  await click(center(c), "核验原件");
  await waitStatus(c, "损坏", 1);
  await pick(c, "原件状态", "损坏");
  assert.deepEqual(await list(c), [pdf]);
  await pick(c, "原件状态", "缺件");
  assert.deepEqual(await list(c), [txt]);
  await click(center(c), "清除筛选");
  await c.setViewportSize({ width: 320, height: 800 });
  assert.ok(
    await c.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await offlineNames();
  assert.deepEqual(errors, []);
  console.log(
    "PASS S04d: combined filters, local/synced/pending, keyboard, cancel, reorder, sync without retransmit, restore, offline missing and damaged files",
  );
} finally {
  await browser.close();
}
