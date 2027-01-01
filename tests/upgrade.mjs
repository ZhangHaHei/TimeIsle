import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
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
const title = "钢琴练习 · 第二小节";
const entries = (p) => p.locator(".shelf-entry").filter({ hasText: title });
async function writeNote(
  p,
  text,
  create = false,
  category = "",
  waitForSave = true,
) {
  await nav(p, "笔记");
  if (create) await click(p, "新增笔记");
  else await entries(p).first().locator(".title").click();
  const f = p.locator("dialog");
  if (create) await f.getByLabel("标题或想法").fill(title);
  await f.getByLabel("Markdown 正文").fill(text);
  if (category) await f.getByLabel("分类", { exact: true }).fill(category);
  await click(f, "保存");
  if (waitForSave) await p.locator('main[aria-busy="false"]').waitFor();
}
async function enqueue(p, label, count) {
  const titles = Array.from(
    { length: count },
    (_, i) => "待传" + label + (i + 1),
  );
  await nav(p, "收件箱");
  await click(p, "批量收件");
  const dialog = p.locator("dialog");
  await dialog.getByLabel("文字和链接").fill(titles.join("\n"));
  await click(dialog, "预览 · " + count + " 条");
  await click(dialog, "存入收件箱 · " + count);
  await dialog.waitFor({ state: "hidden" });
  await p.locator('main[aria-busy="false"]').waitFor();
  return titles;
}
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
  const head = async () =>
    (
      await fetch(url + "/api/v1/workspace", {
        headers: { Authorization: "Bearer " + key },
      })
    ).json();
  await writeNote(a, "慢练两小节", true);
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  await confirm(b, true);
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  await b.context().setOffline(true);
  const expected = [
    ...(await enqueue(b, "手机", 10)),
    ...(await enqueue(a, "电脑", 5)),
  ].sort();
  const count = (p) => p.locator(".sync-badge .sync-count").innerText();
  assert.equal(await count(b), "10");
  // A hidden counter still has innerText. Check actual visibility on phones.
  const original = b.viewportSize();
  for (const width of [320, 360, 369, 390, 440, 735]) {
    await b.setViewportSize({ width, height: 821 });
    assert.ok(
      await b.locator(".sync-badge .sync-count").isVisible(),
      "counter at " + width,
    );
    assert.ok(
      await b
        .locator(".top")
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "top bar at " + width,
    );
  }
  await b.setViewportSize(original);
  assert.equal(await count(a), "5");
  await preview(a, key);
  await confirm(a);
  await b.context().setOffline(false);
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  await preview(a, key);
  await confirm(a);
  // Each endpoint has acknowledged the merged data. Re-submit without edits.
  await preview(a, key);
  await confirm(a);
  const titles = (items) =>
    items
      .filter((i) => i.title.startsWith("待传"))
      .map((i) => i.title)
      .sort();
  assert.deepEqual(titles((await head()).data.items), expected);
  for (const p of [a, b]) {
    await nav(p, "收件箱");
    for (const item of expected)
      assert.equal(await p.getByText(item, { exact: true }).count(), 1);
    assert.equal(await p.locator(".sync-badge .sync-count").count(), 0);
  }
  console.log(
    "PASS: 10 offline + 5 manual local changes merged into 15 distinct entries on both clients after resubmission",
  );
  await b.context().setOffline(true);
  await writeNote(a, "右手已顺，下次从左手开始。", false, "练习记录");
  // A failed local write must never look like a durable, uploadable change.
  await b.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (
        this.transaction.db.name === "timeisle" &&
        this.name === "workspace" &&
        key === 1 &&
        value?.[1]?.includes("左手单独练到 50 拍。")
      ) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Simulated quota", "QuotaExceededError");
      }
      return put.apply(this, arguments);
    };
  });
  const queue = b.locator(".syncbox .sync-progress");
  await writeNote(b, "左手单独练到 50 拍。", false, "", false);
  await b.getByText(/本机存储空间不足/).waitFor();
  await click(b, "同步设置 · 本机未保存");
  await queue.getByText("本机未保存 · 当前变化 1 项").waitFor();
  assert.equal(await queue.getByText("立即重试同步").count(), 0);
  await click(b, "重试");
  await queue.getByText("本机已保存 · 待同步 1 项").waitFor();
  await writeNote(b, "左手单独练到 60 拍，注意节奏。");
  await click(b, "同步设置 · 离线");
  await queue.getByText("本机已保存 · 待同步 1 项").waitFor();
  await queue.getByText("修改 1", { exact: true }).waitFor();
  assert.ok(!(await queue.innerText()).includes(title));
  // Reload the web application with the sync endpoint still unavailable.
  const workspaceRoute = "**/api/v1/workspace**";
  const unavailable = (route) => route.fulfill({ status: 503 });
  await b.route(workspaceRoute, unavailable);
  await b.context().setOffline(false);
  await b.reload();
  await click(b, "同步设置 · 重试中");
  await queue.getByText("本机已保存 · 待同步 1 项").waitFor();
  assert.equal(await queue.locator("time").count(), 0);
  await queue.getByText("正在等待自动重试。").waitFor();
  await queue.getByText(/同步服务暂时不可用，本机修改已保留/).waitFor();
  await queue.getByText(/连续失败 \d+ 次 · 预计 .* 再试/).waitFor();
  await preview(a, key);
  await confirm(a);
  const conflicting = await head();
  await b.unroute(workspaceRoute, unavailable);
  await click(queue, "立即重试同步");
  await b.locator('.sync-badge[data-state="已暂停"]').waitFor();
  await b.getByRole("alert").filter({ hasText: "两端修改冲突" }).waitFor();
  assert.deepEqual(await head(), conflicting);
  await click(b, "查看设置");
  await b.locator(".syncbox[open]").waitFor();
  assert.equal(
    await b.getByRole("alert").filter({ hasText: "两端修改冲突" }).count(),
    0,
  );
  await queue.getByText(/确认前不会自动上传/).waitFor();
  await queue.getByText(/两端有冲突/).waitFor();
  await queue.getByText("本机已保存 · 待同步 1 项").waitFor();
  assert.equal(await queue.getByText("立即重试同步").count(), 0);
  await click(queue, "查看冲突并选择版本");
  await b.getByLabel("保留两份").waitFor();
  assert.ok(await b.getByRole("button", { name: "确认同步" }).isDisabled());
  await b.getByLabel("保留两份").check();
  await shots(b, ".decision", "conflicts");
  await confirm(b, true);
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  await queue.getByText("本机已保存 · 待同步 0 项").waitFor();
  await queue.locator("time").waitFor();
  assert.equal(await queue.locator(".sync-recovery").count(), 0);
  await preview(a, key);
  await confirm(a);
  const before = await head();
  const notes = before.data.items.filter((x) => x.title.startsWith(title));
  assert.equal(notes.length, 2);
  assert.ok(notes.every((x) => x.category === "练习记录"));
  assert.equal(new Set(notes.map((x) => x.note)).size, 2);
  await click(a, "开启本次自动同步");
  await click(a, "暂停并管理版本");
  await a
    .locator(".sync-progress")
    .getByText(/已手动暂停/)
    .waitFor();
  await click(a, "查看历史版本");
  await shots(a, ".history-list", "history");
  await click(a, "预览版本 1");
  await a.getByText("恢复预览", { exact: true }).waitFor();
  await click(a.locator(".review"), "取消");
  assert.deepEqual(await head(), before);
  await click(a, "预览版本 1");
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  await a.reload();
  await nav(a, "笔记");
  assert.equal(await entries(a).count(), 1);
  await entries(a).first().getByText("慢练两小节").first().waitFor();
  await b.reload();
  await nav(b, "笔记");
  assert.equal(await entries(b).count(), 2);
  assert.deepEqual(await head(), before);
  await nav(a, "设置");
  await a.locator(".rollback").click();
  await click(a, "确认恢复");
  await a.getByText("已恢复到本机", { exact: true }).waitFor();
  await a.reload();
  await nav(a, "笔记");
  assert.equal(await entries(a).count(), 2);
  assert.deepEqual(await head(), before);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: concurrent edits, copy, pause, historical preview, cancel, restore, reload and server isolation",
  );
} finally {
  await browser.close();
}
