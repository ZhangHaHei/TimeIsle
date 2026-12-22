import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  browser,
  errors,
  url,
  click,
  device,
  nav,
  preview,
  confirm,
  shots,
} from "./syncBrowser.mjs";
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  a.setDefaultTimeout(12000);
  b.setDefaultTimeout(12000);
  const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
  const head = async () =>
    (
      await fetch(url + "/api/v1/workspace", {
        headers: { Authorization: "Bearer " + key },
      })
    ).json();
  const images = await Promise.all(
    ["1440", "820", "390"].map(
      async (size) =>
        "data:image/png;base64," +
        (await readFile("docs/preview/" + size + ".png")).toString("base64"),
    ),
  );
  const note = {
    kind: "笔记",
    title: "时光屿 · 多端界面记录",
    id: "demo-note",
    note: images.map((s, i) => "![预览" + i + "](" + s + ")").join("\n"),
    date: "",
    dir: "",
    pool: "",
    min: 0,
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: "2026-12-21",
  };
  const data = {
    items: [
      note,
      {
        ...note,
        id: "entry",
        kind: "资料库",
        title: "桌面首页 · 设计参考",
        image: images[0],
        note: "桌面布局",
      },
    ],
    logs: [],
    timer: null,
    pools: [],
    dirs: ["设计"],
    dark: false,
  };
  const writes = [],
    reads = [],
    manifestSizes = [];
  let breakStage = true,
    breakRead = true;
  for (const p of [a, b]) {
    await p.route("**/workspace/parts", async (r) => {
      const op = r.request().postDataJSON();
      if (op.action === "stage") {
        if (writes.length && breakStage) {
          breakStage = false;
          return r.abort("internetdisconnected");
        }
        writes.push(...Object.keys(op.parts));
      }
      if (op.action === "read") {
        if (reads.length && breakRead) {
          breakRead = false;
          return r.abort("internetdisconnected");
        }
        reads.push(...op.hashes);
      }
      return r.continue();
    });
    p.on("request", (r) => {
      if (r.method() === "PUT" && r.url().endsWith("/workspace"))
        manifestSizes.push(r.postDataBuffer().length);
    });
  }
  await nav(a, "设置");
  await a.getByLabel("备份文件").setInputFiles({
    name: "workspace.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  const box = a.locator(".attachments");
  await box.locator("summary").click();
  await box.getByText("3 张图片 · 引用 4 次").waitFor();
  await box.locator("img").last().scrollIntoViewIfNeeded();
  await a.waitForFunction(() =>
    Array.from(document.querySelectorAll(".media-entry img")).every(
      (i) => i.naturalWidth,
    ),
  );
  await shots(a, ".attachments", "attachments");
  await click(box, "多次引用");
  assert.equal(await box.locator(".media-entry").count(), 1);
  const download = a.waitForEvent("download");
  await box.getByLabel("下载原图 1").click();
  assert.equal(
    (await readFile(await (await download).path())).toString("base64"),
    images[0].split(",")[1],
  );
  await click(box, "多次引用");
  await box.getByLabel("按来源标题查找图片").fill("设计参考");
  assert.equal(await box.locator(".media-entry").count(), 1);
  await click(box, "资料库 · 桌面首页 · 设计参考");
  await a.locator("dialog").waitFor();
  await click(a.locator("dialog"), "取消");
  await preview(a, key);
  await click(a, "确认同步");
  await a
    .locator(".feedback")
    .filter({ hasText: /操作未完成|中断/ })
    .waitFor();
  assert.equal(writes.length, 3);
  assert.equal((await head()).revision, 0);
  await a.reload();
  await preview(a, key);
  await confirm(a);
  assert.equal(writes.length, 6);
  assert.equal(new Set(writes).size, 6);
  const first = await head();
  assert.equal(first.data.items[0].note === note.note, true);
  assert.equal(first.data.items[1].image === images[0], true);
  await nav(b, "设置");
  const sync = b.locator(".syncbox");
  await sync.locator("summary").click();
  await sync.getByLabel("服务器地址").fill(url);
  await sync.getByLabel("设备令牌").fill(other);
  await click(b, "预览同步");
  await b
    .locator(".feedback")
    .filter({ hasText: /操作未完成|中断/ })
    .waitFor();
  assert.equal(reads.length, 4);
  await click(b, "预览同步");
  await confirm(b);
  assert.equal(reads.length, 6);
  assert.equal(new Set(reads).size, 6);
  await b.reload();
  await nav(b, "设置");
  await b.locator(".attachments summary").click();
  await b.getByText("3 张图片 · 引用 4 次").waitFor();
  await nav(a, "资料库");
  await a.locator(".shelf-entry .title").first().click();
  await a.locator("dialog").getByLabel("批注").fill("只改文字");
  await click(a.locator("dialog"), "保存");
  await a.locator('main[aria-busy="false"]').waitFor();
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  await confirm(b);
  assert.equal((await head()).data.items[1].note, "只改文字");
  assert.equal(writes.length, 6);
  assert.equal(reads.length, 6);
  assert.ok(manifestSizes.length >= 4 && manifestSizes.every((n) => n < 4096));
  assert.deepEqual(errors, []);
  console.log(
    "PASS: 3 PNG files, 4 references, 6 unique parts. Upload restart and download retry. Text-only edit transferred no image parts. PUT bytes",
    manifestSizes,
  );
} finally {
  await browser.close();
}
