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
async function writeNote(p, text, create = false, category = "") {
  await nav(p, "笔记");
  if (create) await click(p, "新增笔记");
  else await entries(p).first().locator(".title").click();
  const f = p.locator("dialog");
  if (create) await f.getByLabel("标题或想法").fill(title);
  await f.getByLabel("Markdown 正文").fill(text);
  if (category) await f.getByLabel("分类", { exact: true }).fill(category);
  await click(f, "保存");
  await p.locator('main[aria-busy="false"]').waitFor();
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
  await writeNote(a, "右手已顺，下次从左手开始。", false, "练习记录");
  await writeNote(b, "左手单独练到 60 拍，注意节奏。");
  await preview(a, key);
  await confirm(a);
  const conflicting = await head();
  await b.context().setOffline(false);
  await b.locator('.sync-badge[data-state="已暂停"]').waitFor();
  await b.getByRole("alert").filter({ hasText: "两端修改冲突" }).waitFor();
  assert.deepEqual(await head(), conflicting);
  await click(b, "同步设置 · 已暂停");
  await click(b, "预览同步");
  await b.getByLabel("保留两份").waitFor();
  assert.ok(await b.getByRole("button", { name: "确认同步" }).isDisabled());
  await b.getByLabel("保留两份").check();
  await shots(b, ".decision", "conflicts");
  await confirm(b, true);
  await b.locator('.sync-badge[data-state="已同步"]').waitFor();
  await preview(a, key);
  await confirm(a);
  const before = await head();
  const notes = before.data.items.filter((x) => x.title.startsWith(title));
  assert.equal(notes.length, 2);
  assert.ok(notes.every((x) => x.category === "练习记录"));
  assert.equal(new Set(notes.map((x) => x.note)).size, 2);
  await click(a, "开启本次自动同步");
  await click(a, "暂停并管理版本");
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
