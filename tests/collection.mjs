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
try {
  await mkdir("test-output", { recursive: true });
  const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
  const a = await device(1280),
    b = await device(390);
  const dialog = a.locator("dialog");
  const title = "声部练习";
  const lesson = "https://example.org/music?part=1";
  const card = a.locator(".shelf-entry").filter({ hasText: title }).first();
  const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
  const external = [];
  for (const p of [a, b])
    await p.route("https://example.org/**", (r) => {
      external.push(r.request().url());
      return r.abort();
    });
  await click(a, "快速记录");
  const paste = async (text) =>
    dialog.getByLabel("标题或想法").evaluate((el, value) => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", value);
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, text);
  await paste("https://example.org/one\nhttps://example.org/two");
  assert.equal(await dialog.locator(".collect-list label").count(), 2);
  await click(dialog, "取消");
  await click(a, "快速记录");
  await paste("文章标题\n第一行\n第二行");
  assert.equal(await dialog.getByLabel("标题或想法").inputValue(), "文章标题");
  assert.equal(
    await dialog
      .getByRole("textbox", { name: "备注", exact: true })
      .inputValue(),
    "第一行\n第二行",
  );
  await click(dialog, "取消");
  await click(a, "快速记录");
  await dialog.getByLabel("标题或想法").fill(title + " " + lesson);
  await dialog.getByLabel("备注", { exact: true }).fill("先听主旋律");
  await dialog.getByLabel("标签", { exact: true }).fill("音乐");
  await click(dialog, "直接收藏");
  await nav(a, "资料库");
  await card.getByText("先听主旋律", { exact: true }).waitFor();
  assert.equal(await card.locator("a").getAttribute("href"), lesson);
  await click(a, "快速收藏");
  const input = dialog.getByLabel("粘贴链接");
  const raw = [
    lesson + "&utm_source=chat",
    "[和弦素材](https://example.org/chords)",
    "https://example.org/chords?utm_campaign=music",
    "第二节 " + lesson + "#2",
  ].join("\n");
  await input.fill(raw + "\n无效行");
  await dialog.getByRole("alert").filter({ hasText: "第 5 行" }).waitFor();
  assert.ok(
    await dialog.getByRole("button", { name: /收藏所选/ }).isDisabled(),
  );
  await input.fill(raw);
  await dialog.getByLabel("统一标签").fill("钢琴 练习");
  await dialog.getByLabel("统一分类").fill("学习");
  assert.equal(await dialog.locator("input:checked").count(), 2);
  await dialog.getByLabel("收藏第 1 行").check();
  assert.equal(await dialog.locator("input:checked").count(), 3);
  await click(dialog, "只选新链接");
  await shots(a, ".quick-collect", "collect");
  await click(dialog, "收藏所选 · 2");
  await saved(a);
  await a.keyboard.press("Control+k");
  await click(dialog, "快速收藏");
  await dialog.getByLabel("粘贴链接").fill("https://example.org/cancel");
  await click(dialog, "取消");
  await click(a, "快速记录");
  await dialog.getByLabel("标题或想法").fill(lesson + "&utm_medium=link");
  await dialog.getByLabel("备注", { exact: true }).fill("再试慢速");
  await click(dialog, "核对重复资料");
  await click(dialog, "将批注追加到已有资料");
  await card.getByText(/再试慢速/).waitFor();
  await nav(a, "灵感");
  await click(a, "新增灵感");
  const idea = "录制四手联弹";
  await dialog.getByLabel("标题或想法").fill(idea);
  await dialog.getByLabel("标签", { exact: true }).fill("合作");
  await click(dialog, "保存");
  await click(a, "新增灵感");
  await dialog.getByLabel("标题或想法").fill(idea);
  await dialog.getByText(/已有同名灵感/).waitFor();
  await click(dialog, "取消");
  const task = "试录开头两小节";
  const ideaCard = a.locator(".entry").filter({ hasText: idea });
  await click(ideaCard, "转为待办");
  await dialog.getByLabel("标题或想法").fill(task);
  assert.equal(
    await dialog.getByLabel("标签", { exact: true }).inputValue(),
    "合作",
  );
  await click(dialog, "保存并开始");
  await a.locator(".zen").getByText(task, { exact: true }).first().waitFor();
  await saved(a);
  await a.reload();
  await nav(a, "灵感");
  await click(ideaCard, "转为待办");
  await dialog.getByText(/原文已有 1 条未完成待办/).waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: "保存并开始" }).count(),
    0,
  );
  await click(dialog, "取消");
  await a.waitForTimeout(1100);
  await click(a, "结束");
  await dialog.getByLabel("本次成果").fill("节奏已稳定");
  await dialog.getByLabel("下次行动").fill("继续合奏");
  await click(dialog, "下次继续");
  await saved(a);
  await preview(a, key);
  await confirm(a);
  const { data } = await (
    await fetch(url + "/api/v1/workspace", {
      headers: { Authorization: "Bearer " + key },
    })
  ).json();
  const target = data.items.find((i) => i.title === task);
  assert.equal(target.source, data.items.find((i) => i.title === idea).id);
  assert.equal(data.logs.filter((l) => l.tid === target.id).length, 1);
  assert.equal(
    data.items.filter((i) => i.url?.startsWith("https://example.org")).length,
    3,
  );
  assert.equal(data.items.filter((i) => i.category === "学习").length, 2);
  assert.ok(!JSON.stringify(data).includes("example.org/cancel"));
  await preview(b, other);
  await confirm(b);
  await nav(b, "灵感");
  await click(b.locator(".entry").filter({ hasText: idea }), "关联 1 项");
  const bd = b.locator("dialog");
  await bd.getByText(task, { exact: true }).click();
  await bd.getByText(/节奏已稳定/).waitFor();
  await shots(b, ".connections", "connections");
  await click(bd, "返回上一项");
  await bd.getByText(task, { exact: true }).click();
  await bd.getByText(/节奏已稳定/).click();
  assert.equal(await bd.getByLabel("下次行动").inputValue(), "继续合奏");
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: offline link extraction, duplicate preview, idea to timer, persisted source and cross-client practice navigation",
  );
} finally {
  await browser.close();
}
