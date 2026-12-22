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
      viewport: { width, height: width === 390 ? 890 : 1010 },
      timezoneId: "Asia/Shanghai",
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(4500);
    const at = (hhmm) =>
      p.clock.setFixedTime(new Date("2026-05-02T" + hhmm + ":00+08:00"));
    await at("20:00");
    await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
    const button = (name, root = p) =>
      root
        .getByRole("button", { name, exact: true })
        .filter({ visible: true })
        .first();
    const click = (name, root) => button(name, root).click();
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
    const f = p.locator("dialog");
    const title = "整理采访录音";
    await nav("待办");
    await click("新增待办");
    await f.getByLabel("标题或想法").fill(title);
    await f.getByLabel("预计分钟").fill("25");
    await f.getByLabel("方向").selectOption({ label: "剪视频" });
    await f.getByLabel("任务池").selectOption({ label: "周末项目" });
    await f.getByLabel("所需精力").selectOption("2");
    await click("手机", f);
    await click("耳机", f);
    await click("保存", f);
    await nav("此刻");
    const picker = p.locator(".picker");
    await picker.getByLabel("自定义分钟").fill("0");
    assert.ok(await button("帮我选一件事").isDisabled());
    await picker.getByLabel("自定义分钟").fill("25");
    await picker.getByLabel("任务池").selectOption({ label: "周末项目" });
    await picker.getByLabel("当前精力").selectOption("2");
    await click("设备不限", picker);
    await click("手机", picker);
    await click("帮我选一件事");
    await picker.getByText("当前条件下没有合适的任务。").waitFor();
    await click("调整条件");
    await click("耳机", picker);
    await fits();
    await p.locator(".toast").waitFor({ state: "hidden" });
    await p.evaluate(() => scrollTo(0, 0));
    await p.screenshot({ path: "test-output/focus-" + width + ".png" });
    await click("帮我选一件事");
    await picker.getByText(title, { exact: true }).waitFor();
    assert.equal(await button("换一个").count(), 0);
    await click("开始专注", picker);
    await at("20:10");
    await click("暂停");
    await reload();
    await at("20:15");
    await click("继续", p.locator(".bar"));
    await at("20:23");
    await click("结束");
    await f.getByText(/18分/).waitFor();
    await f.getByLabel("本次成果").fill("已整理前半段");
    await f.getByLabel("下次行动").fill("从第 4 段继续");
    await click("下次继续", f);
    await at("21:15");
    await click("补记");
    const choose = async (day, start, mins, done = false) => {
      await f
        .getByLabel("关联待办")
        .selectOption({
          label: title + " · 剪视频" + (done ? "（已完成）" : ""),
        });
      await f.getByLabel("日期").fill(day);
      await f.getByLabel("开始时间").fill(start);
      await f.getByLabel("投入分钟").fill(mins);
    };
    await choose("2026-05-02", "20:10:00", "5");
    await f.getByLabel("进展备注").fill("暂停空档");
    await click("保存补记", f);
    await reload();
    await p.getByText("从第 4 段继续", { exact: true }).waitFor();
    await nav("统计");
    await click("补记");
    await choose("2026-05-01", "20:00:00", "30");
    await f.getByLabel("进展备注").fill("第一轮校对");
    await click("保存补记", f);
    await click("补记");
    await choose("2026-05-01", "20:15:00", "30");
    await f.getByText(/重叠 15分/).waitFor();
    assert.ok(await button("保存补记", f).isDisabled());
    await fits();
    await p.screenshot({ path: "test-output/conflict-" + width + ".png" });
    await f.getByLabel("开始时间").fill("20:30:00");
    await f.getByLabel("进展备注").fill("第二轮校对");
    await click("保存补记", f);
    const row = p
      .locator(".practice-report .log")
      .filter({ hasText: "第二轮校对" });
    await click("修正 " + title, row);
    await f.getByLabel("投入分钟").fill("12");
    await click("保存修改", f);
    await row.getByText("12分", { exact: true }).waitFor();
    await click("修正 " + title, row);
    await click("删除记录", f);
    await click("确认删除", f);
    assert.equal(await row.count(), 0);
    await p.getByLabel("统计范围").selectOption("1");
    await p
      .locator(".practice-report")
      .getByText("1小时48分 · 5 次", { exact: true })
      .waitFor();
    await nav("此刻");
    await click("继续", p.locator(".resume").filter({ hasText: title }));
    await p.locator(".last-practice").getByText("已整理前半段").waitFor();
    await p
      .locator(".last-practice")
      .getByText(/从第 4 段继续/)
      .waitFor();
    await fits();
    await at("21:25");
    await nav("此刻");
    await click("补记");
    await choose("2026-05-02", "21:16:00", "5");
    await f.getByText(/当前专注/).waitFor();
    assert.ok(await button("保存补记", f).isDisabled());
    await click("取消", f);
    await click("结束", p.locator(".bar"));
    await click("本次完成", f);
    await nav("统计");
    await click("补记");
    await choose("2026-05-01", "23:30:00", "60", true);
    await f.getByLabel("进展备注").fill("跨日校对");
    await click("保存补记", f);
    const overnight = p
      .locator(".practice-report .log")
      .filter({ hasText: "跨日校对" });
    await overnight.getByText("30分", { exact: true }).waitFor();
    await p.getByLabel("日界线").selectOption("4");
    assert.equal(await overnight.count(), 0);
    await click("切换主题");
    await fits();
    assert.deepEqual(errors, []);
    console.log(
      "Device filters, pause gap, overlap, correction, deletion, resume passed",
      width,
    );
    await p.close();
  }
} finally {
  await browser.close();
}
