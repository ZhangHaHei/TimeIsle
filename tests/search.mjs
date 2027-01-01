import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import {
  browser,
  device,
  nav,
  click,
  errors,
  preview,
  confirm,
  shots,
  url,
} from "./syncBrowser.mjs";
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280);
  const f = a.locator("dialog");
  const name = "翻阅乐谱 · 左手和声";
  const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
  const head = async () =>
    (
      await fetch(url + "/api/v1/workspace", {
        headers: { Authorization: "Bearer " + key },
      })
    ).json();
  await nav(a, "笔记");
  await click(a, "新增笔记");
  await f.getByLabel("标题或想法").fill(name);
  await f.getByLabel("Markdown 正文").fill("记录钢琴的分解和弦");
  await f
    .getByLabel("标签", { exact: true })
    .fill("＃ＰＣＢ，pcb  #乐器 #练习");
  assert.equal(await f.getByRole("button", { name: /移除标签/ }).count(), 3);
  await click(f, "移除标签 练习");
  await click(f, "保存");
  await a.locator('main[aria-busy="false"]').waitFor();
  await click(a, "#PCB");
  assert.equal(await f.getByLabel("全局搜索").inputValue(), "#PCB");
  await click(f, "关闭");
  await a.reload();
  await a.locator("main").waitFor();
  await a.keyboard.press("Control+k");
  const input = f.getByLabel("全局搜索");
  await input.fill("左手 #pcb");
  await click(f, "组合筛选");
  await f.getByLabel("搜索类型").selectOption({ label: "笔记" });
  await f.getByLabel("创建或记录时间").selectOption("7");
  await click(f, "#乐器 · 1");
  await f.getByText(name, { exact: true }).waitFor();
  await shots(a, ".global-find", "search");
  await click(f, "未读资料");
  await f.getByText(/没有匹配的内容/).waitFor();
  await click(f, "清空条件");
  await input.fill("右手已顺 第二小节");
  await click(f, "待续记录");
  assert.equal(await f.locator(".find-results button").count(), 1);
  await input.press("ArrowDown");
  await input.press("Enter");
  await f.getByText("修正记录", { exact: true }).waitFor();
  assert.equal(
    await f.getByLabel("下次行动").inputValue(),
    "从第二小节左手开始",
  );
  await click(f, "取消");
  await click(a, "搜索");
  await f
    .locator(".find-results button")
    .first()
    .getByText(/最近访问/)
    .waitFor();
  await click(f, "新增待办");
  await f.getByLabel("标题或想法").waitFor();
  await click(f, "取消");
  await preview(a, key);
  await confirm(a);
  const data = await head();
  assert.deepEqual(data.data.items.find((i) => i.title === name).tags, [
    "PCB",
    "乐器",
  ]);
  const b = await device(390);
  await preview(b, other);
  await confirm(b);
  await nav(b, "笔记");
  await b
    .locator(".shelf-entry")
    .filter({ hasText: name })
    .locator(".title")
    .click();
  const dialog = b.locator("dialog");
  if (!process.env.SEARCH_LEGACY)
    assert.equal(
      await dialog.getByLabel("标签", { exact: true }).inputValue(),
      "PCB 乐器",
    );
  else
    assert.equal(await dialog.getByLabel("标签", { exact: true }).count(), 0);
  await dialog.getByLabel("Markdown 正文").fill("复习到第三小节");
  await click(dialog, "保存");
  await preview(b, other);
  await confirm(b);
  const updated = (await head()).data.items.find((i) => i.title === name);
  assert.deepEqual(updated.tags, ["PCB", "乐器"]);
  assert.equal(updated.note, "复习到第三小节");
  const headBeforeNavigation = await head();
  await a.keyboard.press("Shift+Slash");
  const commands = f.getByLabel("查找快捷操作");
  await commands.fill("配对");
  await f.getByRole("option", { name: "管理中心", exact: true }).waitFor();
  await commands.press("Enter");
  await a.locator(".heading h1").filter({ hasText: "管理中心" }).waitFor();
  assert.equal(new URL(a.url()).hash, "#devices");
  assert.deepEqual((await head()).data, headBeforeNavigation.data);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: search, tags, filters, session history, keyboard and sync",
    process.env.SEARCH_LEGACY ? "previous client" : "current client",
  );
} finally {
  await browser.close();
}
