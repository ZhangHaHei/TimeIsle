import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({ channel: "chrome" });
try {
  await mkdir("test-output", { recursive: true });
  for (const width of [390, 1280]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 390 ? 890 : 1100 },
      timezoneId: "Asia/Shanghai",
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(4500);
    await p.clock.setFixedTime(new Date("2027-01-01T20:00:00+08:00"));
    await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
    const click = (name, root = p) =>
      root
        .getByRole("button", { name, exact: true })
        .filter({ visible: true })
        .first()
        .click();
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
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll("dialog[open]")].every(
              (d) => d.scrollWidth <= d.clientWidth + 1,
            ),
        ),
      );
    const shot = async (name) => {
      await p.locator(".toast").waitFor({ state: "hidden" });
      await p.evaluate(() => scrollTo(0, 0));
      await p.screenshot({
        path: "test-output/" + name + "-" + width + ".png",
      });
    };
    const f = p.locator("dialog");
    const dir = "水彩",
      title = "练习天空渐变";
    await nav("方向");
    await p.getByLabel("名称", { exact: true }).fill(dir);
    await click("添加");
    await click("编辑成长 " + dir);
    await f.getByLabel("每月目标", { exact: false }).fill("120");
    await f.getByLabel("下一步").fill("练习远山轮廓");
    await f.getByLabel("阶段成果").fill("完成第一张湿画法色卡");
    await fits();
    await click("保存", f);
    const card = p.locator(".direction-card").filter({ hasText: dir }).first();
    await click("添加任务", card);
    await f.getByLabel("标题或想法").fill(title);
    await click("保存", f);
    await nav("统计");
    await click("补记");
    await f.getByLabel("关联待办").selectOption({ label: title + " · " + dir });
    await f.getByLabel("开始时间").fill("15:00:00");
    await f.getByLabel("投入分钟").fill("30");
    await f.getByLabel("进展备注").fill("纸面半干时加深蓝色");
    await click("保存补记", f);
    await nav("待办");
    await click("完成 " + title);
    await reload();
    await nav("方向");
    await card.getByText("25%", { exact: true }).waitFor();
    await card.getByText(/练习远山轮廓/).waitFor();
    await fits();
    await shot("growth");
    await click("查看记录 " + dir);
    const details = p.locator(".practice-report .log");
    assert.equal(await details.count(), 1);
    await details.getByText("纸面半干时加深蓝色").waitFor();
    await nav("回顾");
    await p.getByText("2026-12-28 至 2027-01-03").waitFor();
    await p.locator(".achievements").getByText(title).waitFor();
    await p
      .locator(".achievements")
      .getByText("完成第一张湿画法色卡")
      .waitFor();
    await fits();
    await shot("review");
    await p.locator(".day-chart-grid button").first().click();
    assert.equal(await details.count(), 0);
    await click("显示整周");
    assert.equal(await details.count(), 4);
    await click("上一周");
    assert.equal(await details.count(), 0);
    await click("下一周");
    await p.getByLabel("统计范围").selectOption({ label: "自然月" });
    assert.equal(await p.locator(".day-chart-grid button").count(), 31);
    await p.locator(".day-chart-grid button").first().click();
    assert.equal(await details.count(), 4);
    await click("上一月");
    assert.equal(await details.count(), 0);
    await click("下一月");
    const dirButton = p
      .locator(".direction-key button")
      .filter({ hasText: dir });
    await dirButton.click();
    assert.equal(await details.count(), 1);
    await nav("此刻");
    await p.getByLabel("首页时间范围").selectOption("30");
    await p.locator(".home-time").getByText(dir, { exact: true }).click();
    assert.equal(await details.count(), 1);
    await nav("设置");
    await click("清除示例");
    await click("取消", f);
    await click("清除示例");
    await click("确认清除", f);
    await reload();
    await nav("方向");
    await card.getByText("25%", { exact: true }).waitFor();
    await nav("回顾");
    assert.equal(await details.count(), 1);
    await p.locator(".achievements").getByText(title).waitFor();
    await p
      .locator(".achievements")
      .getByText("完成第一张湿画法色卡")
      .waitFor();
    await click("切换主题");
    await fits();
    await shot("review-dark");
    assert.deepEqual(errors, []);
    console.log(
      "Growth, weekly/monthly review, drilldown, clear samples, restart passed",
      width,
    );
    await p.close();
  }
} finally {
  await browser.close();
}
