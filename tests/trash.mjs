import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import {
  browser,
  errors,
  device,
  nav,
  click,
  preview,
  confirm,
  shots,
  url,
} from "./syncBrowser.mjs";

try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
  const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
  const head = async () =>
    (
      await fetch(url + "/api/v1/workspace", {
        headers: { Authorization: "Bearer " + key },
      })
    ).json();
  const names = ["周末整理 · 录音", "周末整理 · 剪辑"];
  const dialog = a.locator("dialog");
  for (const name of names) {
    await nav(a, "笔记");
    await click(a, "新增笔记");
    await dialog.getByLabel("标题或想法").fill(name);
    await dialog.getByLabel("Markdown 正文").fill("保留这段进展");
    await click(dialog, "保存");
    await saved(a);
  }
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  await confirm(b);
  await nav(a, "笔记");
  await a
    .locator(".shelf-entry")
    .filter({ hasText: names[0] })
    .first()
    .locator(".title")
    .click();
  await click(dialog, "删除");
  await click(dialog, "确认");
  await saved(a);
  await nav(a, "回收站");
  await a.getByText(names[0], { exact: true }).waitFor();
  await click(a, "批量管理");
  await a.getByLabel("搜索标题、备注或文件名").fill("周末整理");
  await a.getByLabel("全选筛选结果").check();
  await click(a, "移入回收站");
  await click(dialog, "取消");
  await click(a, "移入回收站");
  await click(dialog, "确认移入回收站");
  await saved(a);
  await a.reload();
  await nav(a, "回收站");
  assert.equal(await a.locator(".trash-row").count(), 2);
  await shots(a, ".trash-view", "trash");
  await preview(a, key);
  await confirm(a);
  const remote = await head();
  assert.ok(!JSON.stringify(remote).includes("周末整理"));
  assert.ok(!("trash" in remote.data));
  await preview(b, other);
  await confirm(b);
  await nav(b, "回收站");
  await b
    .getByText(/同步移除 ·/)
    .first()
    .waitFor();
  await b.getByLabel("筛选类型").selectOption({ label: "笔记" });
  assert.equal(await b.locator(".trash-row").count(), 2);
  await b.getByLabel("全选筛选结果").check();
  await click(b, "恢复所选");
  await click(b.locator("dialog"), "确认恢复所选");
  await saved(b);
  await preview(b, other);
  await confirm(b);
  const after = await head();
  assert.equal(
    after.data.items.filter((i) => names.includes(i.title)).length,
    2,
  );
  await preview(a, key);
  await confirm(a);
  await nav(a, "回收站");
  await a.getByLabel("全选筛选结果").check();
  await click(a, "恢复所选");
  await dialog.getByText(/无法覆盖/).waitFor();
  assert.ok(
    await dialog.getByRole("button", { name: "确认恢复所选" }).isDisabled(),
  );
  await click(dialog, "取消");
  await click(a, "彻底删除");
  assert.ok(
    await dialog.getByRole("button", { name: "确认彻底删除" }).isDisabled(),
  );
  await dialog.getByRole("checkbox").check();
  await click(dialog, "确认彻底删除");
  await a.getByText("回收站是空的").waitFor();
  await saved(a);
  await a.reload();
  await nav(a, "笔记");
  for (const name of names)
    await a.getByText(name, { exact: true }).first().waitFor();
  assert.deepEqual(await head(), after);
  assert.deepEqual(errors, []);
  console.log(
    "PASS: single and batch trash, reload, remote delete, restore, duplicate protection and local-only purge",
  );
} finally {
  await browser.close();
}
