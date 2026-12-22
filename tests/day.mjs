import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({ channel: "chrome" });
try {
  await mkdir("test-output", { recursive: true });
  for (const [width, timezoneId] of [
    [390, "Asia/Shanghai"],
    [1280, "America/New_York"],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 390 ? 865 : 1220 },
      timezoneId,
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(4500);
    await p.clock.setFixedTime(new Date("2026-03-08T04:59:00Z"));
    await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
    const click = (name, root = p) =>
      root.getByRole("button", { name, exact: true }).first().click();
    const nav = async (name) => {
      if (width < 900) await click("菜单");
      await click(name, p.locator("aside"));
    };
    const reload = async () => {
      await p.locator('main[aria-busy="false"]').waitFor();
      await p.reload();
    };
    const fits = async () =>
      assert.ok(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        await p.title(),
      );
    const f = p.locator("dialog");
    const local = width === 390 ? "2026-03-08" : "2026-03-07";
    const yesterday = width === 390 ? "2026-03-07" : "2026-03-06";
    await nav("今天");
    await p.getByText(local + " · 已完成", { exact: false }).waitFor();
    await click("设为重点 绘制电源原理图");
    await click("设为重点 整理周末拍摄的素材");
    for (const [title, day, due] of [
      ["确认打样时间", yesterday, local],
      ["归还图书", "", yesterday],
      ["阅读笔记", local, ""],
      ["取样", local, ""],
    ]) {
      await click("新增待办");
      await f.getByLabel("标题或想法").fill(title);
      await f.getByLabel("计划日期").fill(day);
      await f.getByLabel("截止日期").fill(due);
      await click("保存", f);
    }
    await click("设为重点 阅读笔记");
    assert.ok(await p.getByLabel("设为重点 取样").isDisabled());
    await click("取消重点 阅读笔记");
    const stale = p.locator(".stale-entry");
    assert.equal(await stale.count(), 1);
    assert.equal(await p.locator(".deadlines .row").count(), 2);
    await fits();
    await p.evaluate(() => scrollTo(0, 0));
    await p.locator(".toast").waitFor({ state: "hidden" });
    await p.screenshot({ path: "test-output/day-" + width + ".png" });
    await click("移出计划", stale);
    assert.equal(await stale.count(), 0);
    assert.equal(await p.locator(".deadlines .row").count(), 2);
    await p.getByText("从未排期待办中选择", { exact: false }).click();
    await p.getByLabel("搜索未排期待办").fill("确认打样时间");
    await click("排到今天", p.locator(".planner details[open]"));
    await reload();
    await nav("今天");
    assert.equal(await p.locator(".focus-panel .row").count(), 2);
    await nav("项目");
    const robot = p.locator(".project-card").filter({ hasText: "桌面机器人" });
    await click("关注 桌面机器人", robot);
    await click("桌面机器人", robot);
    await f.getByLabel("项目目标").fill("验证首块电路板");
    await f.getByPlaceholder("添加里程碑").fill("样板到货");
    await click("保存", f);
    await click("添加项目任务", robot);
    await f.getByLabel("标题或想法").fill("核对元件清单");
    await click("保存", f);
    await robot
      .getByLabel("选择下一步")
      .selectOption({ label: "绘制电源原理图" });
    await robot.getByText("资料与笔记", { exact: false }).click();
    await click("添加笔记", robot);
    await f.getByLabel("标题或想法").fill("首轮电路板打样规格");
    await click("保存", f);
    await click("暂停项目", robot);
    await robot.getByLabel("恢复条件").fill("等厂家发来样板");
    await click("确认暂停", robot);
    assert.equal(await robot.getByTitle("开始专注").count(), 0);
    await reload();
    await nav("项目");
    await robot.getByText("恢复条件 · 等厂家发来样板").waitFor();
    await click("恢复项目", robot);
    await robot.getByLabel("样板到货").check();
    await robot.getByText("恢复条件 · 等厂家发来样板").waitFor();
    await robot.getByText("资料与笔记 · 1").waitFor();
    await fits();
    await p.evaluate(() => scrollTo(0, 0));
    await p.locator(".toast").waitFor({ state: "hidden" });
    await p.screenshot({ path: "test-output/projects-" + width + ".png" });
    assert.equal(
      await robot
        .getByLabel("选择下一步")
        .locator("option:checked")
        .textContent(),
      "绘制电源原理图",
    );
    await click("开始专注", robot);
    await p.clock.setFixedTime(new Date("2026-03-08T05:01:00Z"));
    await click("结束");
    await f.locator("input").fill("检查接口");
    await click("下次继续", f);
    await nav("今天");
    if (width === 1280) {
      assert.equal(await p.locator(".focus-panel .row").count(), 0);
      assert.ok((await stale.count()) > 0);
    }
    await nav("项目");
    await robot.getByText("上次停在 · 检查接口").waitFor();
    await robot.locator(".title").filter({ hasText: "绘制电源原理图" }).click();
    await f.getByLabel("所属项目").selectOption({ label: "像素咖啡馆" });
    await click("保存", f);
    await robot.getByText("专注记录 · 1").click();
    await robot.locator(".log").getByText("绘制电源原理图").waitFor();
    await robot.locator(".log").getByText(/2分/).waitFor();
    await p
      .locator(".project-card")
      .filter({ hasText: "像素咖啡馆" })
      .getByText("专注记录 · 0")
      .waitFor();
    await click("切换主题");
    await fits();
    assert.deepEqual(errors, []);
    await p.close();
    console.log("T01 / T02 passed", width, timezoneId);
  }
} finally {
  await browser.close();
}
