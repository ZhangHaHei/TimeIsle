import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { date, add } from "../apps/client/src/model.ts";

const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const width of [390, 1280]) {
    const p = await browser.newPage({ viewport: { width, height: 840 } });
    p.setDefaultTimeout(5000);
    await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
    const click = (name, root = p) =>
      root.getByRole("button", { name, exact: true }).first().click();
    const nav = async (name) => {
      if (width < 900) await click("菜单");
      await click(name, p.locator("aside"));
    };
    await nav("收件箱");
    const checks = p.locator(".batch-check");
    const count = await checks.count();
    await checks.nth(0).check();
    await checks.nth(1).check();
    await click("归档 2 项");
    assert.equal(await checks.count(), count - 2);
    await click("撤销归档");
    assert.equal(await checks.count(), count);
    await nav("待办");
    await click("新增待办");
    const f = p.locator("dialog");
    await f.getByLabel("标题或想法").fill("时光屿回归");
    await f.getByLabel("计划日期").fill(add(date(), -2));
    await f.getByLabel("截止日期").fill(add(date(), -1));
    await f.getByLabel("优先级").selectOption("2");
    await f.getByLabel("重复方式").selectOption("daily");
    await f.getByLabel("应用内提醒").fill(add(date(), -1) + "T08:00");
    await f.getByPlaceholder("添加下一步").fill("复习");
    await click("添加子任务", f);
    await f.getByRole("checkbox", { name: "复习" }).check();
    assert.ok(await f.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await click("保存", f);
    await click("知道了");
    await click("已逾期");
    await click("完成 时光屿回归");
    await click("待做");
    await p.getByText("时光屿回归", { exact: true }).click();
    assert.equal(await f.getByLabel("计划日期").inputValue(), add(date(), 1));
    assert.equal(
      await f.getByRole("checkbox", { name: "复习" }).isChecked(),
      false,
    );
    await click("取消", f);
    await nav("日历");
    assert.ok((await p.locator(".due-dot").count()) > 0);
    await p.close();
    console.log("Inbox archive, recurrence, date and checklist passed", width);
  }
} finally {
  await browser.close();
}
