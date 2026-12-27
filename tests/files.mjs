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
  url,
} from "./syncBrowser.mjs";

const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
const name = "周末参考资料";
const task = "核对第 12 页";
const pdf = {
  name: "操作手册-2026.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from(
    "%PDF-1.4\n" +
      ["A", "B", "C", "D", "E"].map((c) => c.repeat(196608)).join("") +
      "\n%%EOF",
  ),
};
const memo = {
  name: "清单.md",
  mimeType: "text/markdown",
  buffer: Buffer.from("第一版"),
};
async function download(p, area, file) {
  const event = p.waitForEvent("download", { timeout: 10000 });
  await click(area, "下载附件 " + file.name);
  const job = await event;
  assert.equal(job.suggestedFilename(), file.name);
  assert.ok(
    (await readFile(await job.path())).equals(file.buffer),
    "unexpected bytes for " + file.name,
  );
}
async function search(p, query, title) {
  await p.locator("main").waitFor();
  await p.keyboard.press("Control+k");
  const dialog = p.locator("dialog");
  await dialog.getByLabel("全局搜索").fill(query);
  await dialog
    .locator(".find-results")
    .getByText(title, { exact: true })
    .first()
    .click();
  await dialog.getByLabel("标题或想法").waitFor();
  return dialog;
}
async function drop(zone, file) {
  await zone.evaluate(
    (el, { name, body }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([body], name, { type: "text/markdown" }));
      for (const type of ["dragover", "drop"])
        el.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: dt,
          }),
        );
    },
    { name: file.name, body: file.buffer.toString() },
  );
}
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  for (const p of [a, b]) p.setDefaultTimeout(12000);
  const d = a.locator("dialog"),
    m = b.locator("dialog");
  const staged = [],
    reads = [];
  let interrupt = true;
  for (const p of [a, b])
    await p.route("**/workspace/parts", (route) => {
      const op = route.request().postDataJSON();
      if (op.action === "stage") {
        if (staged.length && interrupt) {
          interrupt = false;
          return route.abort("internetdisconnected");
        }
        staged.push(...Object.keys(op.parts));
      }
      if (op.action === "readFile") reads.push(op.file);
      return route.continue();
    });
  const photo = {
    name: "预览.png",
    mimeType: "image/png",
    buffer: await readFile("docs/preview/390.png"),
  };
  await click(a, "快速记录");
  await d.locator(".file-fields").evaluate((zone) => {
    const dt = new DataTransfer();
    const bytes = new Uint8Array(4 * 1024 * 1024).fill(65);
    for (let n = 0; n < 6; n++) {
      bytes[0] = 65 + n;
      dt.items.add(new File([bytes], n + ".txt"));
    }
    zone.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      }),
    );
  });
  await d.locator(".file-list li").nth(5).waitFor();
  assert.equal(await d.locator(".file-list li").count(), 6);
  await click(d, "取消");
  await click(a, "快速记录");
  await d.getByLabel("标题或想法").fill(name);
  const picker = d.getByLabel("选择附件");
  await picker.setInputFiles([memo, { ...pdf, buffer: Buffer.from("bad") }]);
  await d.locator(".file-fields [role=alert]").waitFor();
  assert.equal(await d.locator(".file-list li").count(), 0);
  await picker.setInputFiles([pdf, photo, { ...pdf, name: "副本.pdf" }]);
  await d.getByText(/已跳过 1 个/).waitFor();
  await drop(d.locator(".file-fields"), memo);
  await d.getByText(memo.name, { exact: true }).waitFor();
  assert.equal(await d.locator(".file-list li").count(), 3);
  await shots(a, ".file-fields", "file-picker");
  await click(d, "保存");
  await saved(a);
  await a.reload();
  await nav(a, "收件箱");
  await a.locator("button.title").filter({ hasText: name }).first().click();
  await click(d, "转为待办");
  await d.getByLabel("标题或想法").fill(task);
  await d.locator(".triage-source summary").filter({ hasText: name }).click();
  await download(a, d, pdf);
  await click(d, "保存");
  await saved(a);
  await nav(a, "资料库");
  await a.getByLabel("资料库全文搜索").fill(pdf.name);
  await a.locator(".shelf-entry").getByText(name, { exact: true }).waitFor();
  await preview(a, key);
  await click(a, "确认同步");
  await a
    .locator(".feedback")
    .filter({ hasText: /操作未完成|中断/ })
    .waitFor();
  assert.ok(staged.length >= 1 && staged.length <= 3);
  await a.reload();
  await preview(a, key);
  await confirm(a);
  assert.ok(staged.length > 3);
  assert.equal(staged.length, new Set(staged).size);
  assert.equal(
    (
      await fetch(url + "/api/v1/workspace", {
        headers: { Authorization: "Bearer " + key },
      })
    ).status,
    426,
  );
  await preview(b, other);
  await confirm(b);
  assert.equal(new Set(reads).size, 3);
  await b.reload();
  await nav(b, "设置");
  await b.locator(".attachments summary").click();
  const inventory = b.locator(".file-inventory");
  await inventory.getByLabel("按文件名或来源查找附件").fill("手册");
  await download(b, inventory, pdf);
  await click(inventory, "资料库 · " + name);
  await download(b, m, photo);
  await click(m, "取消");
  await click(b, "切换主题");
  await search(b, task, task);
  await m.locator(".triage-source summary").filter({ hasText: name }).click();
  await download(b, m, memo);
  await shots(b, ".triage-source .file-list", "file-source");
  await click(m, "取消");
  const transfer = b.waitForEvent("download");
  await click(b, "导出 JSON");
  const backup = await readFile(await (await transfer).path());
  const rows = JSON.parse(backup).data.items;
  assert.equal(rows.find((i) => i.title === task).files, undefined);
  const source = rows.find((i) => i.title === name);
  assert.equal(source.files[0].body, undefined);
  assert.equal(
    JSON.parse(backup).originals[source.files[0].sha256] ===
      pdf.buffer.toString("base64"),
    true,
  );
  assert.equal(rows.find((i) => i.title === task).source, source.id);

  const c = await device(390);
  await nav(c, "设置");
  await c.getByLabel("备份文件").setInputFiles({
    name: "恢复.json",
    mimeType: "application/json",
    buffer: backup,
  });
  await click(c, "确认恢复");
  await c.getByText("已恢复到本机", { exact: true }).waitFor();
  const dialog = await search(c, pdf.name, name);
  await download(c, dialog, pdf);
  await click(dialog, "删除");
  await click(dialog, "确认");
  await saved(c);
  await nav(c, "回收站");
  await c.getByLabel("搜索标题、备注或文件名").fill("操作手册");
  await download(c, c.locator(".trash-entry"), pdf);
  assert.equal(await c.getByLabel("全选筛选结果").isChecked(), false);
  await c.getByLabel("全选筛选结果").check();
  await click(c, "彻底删除");
  await dialog
    .locator(".trash-preview > b")
    .filter({ hasText: "3 个附件" })
    .waitFor();
  await click(dialog, "取消");
  await click(c, "恢复所选");
  await click(dialog, "确认恢复所选");
  await saved(c);
  await search(c, task, task);
  await dialog
    .locator(".triage-source summary")
    .filter({ hasText: name })
    .click();
  await download(c, dialog, pdf);
  await c.close();

  for (const [p, variant] of [
    [a, "第二版"],
    [b, "第三版"],
  ]) {
    const editor = await search(p, memo.name, name);
    await click(editor, "移除附件 " + memo.name);
    await editor
      .getByLabel("选择附件")
      .setInputFiles({ ...memo, buffer: Buffer.from(variant) });
    await editor.getByText(memo.name, { exact: true }).waitFor();
    await click(editor, "保存");
    await saved(p);
  }
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  const choices = b.locator(".file-choices");
  await choices.locator("summary").click();
  await download(b, choices.locator(":scope > div").first(), {
    ...memo,
    buffer: Buffer.from("第三版"),
  });
  await download(b, choices.locator(":scope > div").last(), {
    ...memo,
    buffer: Buffer.from("第二版"),
  });
  await b.locator(".decision label").filter({ hasText: "服务器" }).click();
  await confirm(b);
  await search(b, memo.name, name);
  await download(b, m, { ...memo, buffer: Buffer.from("第二版") });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: mixed files, duplicate and failed batch, drop, resumable upload, two clients, source downloads, backup import, trash, conflict downloads",
  );
} finally {
  await browser.close();
}
