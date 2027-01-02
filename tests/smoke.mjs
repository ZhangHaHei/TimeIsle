import { quickIntent } from "./quickIntent.mjs";
import { extendedPlanning } from "./extendedPlanning.mjs";
import { appLock } from "./appLock.mjs";
import { largeText } from "./largeText.mjs";
import { commandsSmoke } from "./commands.mjs";
import { gettingStarted } from "./gettingStarted.mjs";
import { privateDiary } from "./privateDiary.mjs";
import { reviewHistory } from "./reviewHistory.mjs";
import { reviewDraft, reviewHosted } from "./reviewDraft.mjs";
import { notificationPrivacy } from "./notificationPrivacy.mjs";
import { pdfLibrary } from "./pdfLibrary.mjs";
import { pdfSmoke } from "./pdfSmoke.mjs";
import { readingSmoke } from "./readingSmoke.mjs";
import { momentSmoke } from "./momentSmoke.mjs";
import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
mkdirSync("test-output", { recursive: true });
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
try {
  for (const [width, height] of [
    [1440, 960],
    [820, 1080],
    [390, 844],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    p.on("pageerror", (err) => errors.push(err.message));
    p.setDefaultTimeout(4000);
    await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
    const button = (name, root = p) =>
      root
        .getByRole("button", { name, exact: true })
        .filter({ visible: true })
        .first();
    const click = async (name, root) => button(name, root).click();
    const nav = async (name) => {
      if (width <= 900) await click("菜单");
      await click(name, p.locator("aside"));
    };
    const dialog = p.locator("dialog");
    await p.waitForSelector("h1");
    await p.screenshot({ path: "test-output/" + width + ".png" });
    await click("记下此刻的想法…");
    await dialog.locator("input").first().fill("新的灵感");
    await click("保存", dialog);
    await nav("收件箱");
    await click("新的灵感");
    await click("转为待办", dialog);
    await click("保存", dialog);
    await nav("待办");
    await p.getByText("新的灵感", { exact: true }).first().waitFor();
    await nav("项目");
    await click("新增项目");
    await dialog.locator("input").first().fill("电纸书");
    await click("保存", dialog);
    await p.getByText("电纸书", { exact: true }).waitFor();
    await nav("此刻");
    await click("帮我选一件事");
    await click("换一个");
    await click("开始专注");
    await p.waitForTimeout(1150);
    await click("暂停");
    await p.locator('main[aria-busy="false"]').waitFor();
    await p.reload();
    await click("结束");
    await dialog.locator("textarea").fill("第一步完成");
    await dialog.locator("input").fill("继续第二步");
    await click("下次继续", dialog);
    await p.getByText("继续第二步", { exact: true }).waitFor();
    await nav("统计");
    await p.getByText("第一步完成", { exact: true }).waitFor();
    await click("切换主题");
    for (const name of [
      "今天",
      "日历",
      "习惯",
      "资料库",
      "任务池",
      "方向",
      "灵感",
      "笔记",
      "愿望",
      "回顾",
      "AI 助手",
      "设置",
      "此刻",
    ]) {
      await nav(name);
      assert.ok(
        await p.evaluate(() => document.body.scrollWidth <= innerWidth),
        name + " overflow",
      );
    }
    await p.screenshot({ path: "test-output/dark-" + width + ".png" });
    assert.deepEqual(errors, []);
    console.log(width, "passed");
    await p.close();
  }
  const context = await browser.newContext();
  const url = pathToFileURL(resolve("TimeIsle.html")).href;
  await quickIntent(browser, url);
  await extendedPlanning(browser, url);
  await appLock(browser, url);
  await largeText(browser, url);
  await commandsSmoke(browser, url);
  await gettingStarted(browser, url);
  await notificationPrivacy(browser, url);
  await reviewDraft(browser, url);
  await reviewHosted(browser);
  await privateDiary(browser, url);
  await reviewHistory(browser, url);
  await momentSmoke(browser, url);
  await readingSmoke(browser, url);
  await pdfSmoke(browser, url);
  await pdfSmoke(browser, "https://preview.invalid/");
  await pdfLibrary(browser, url);
  await pdfLibrary(browser, url, true);
  await pdfLibrary(browser, "https://preview.invalid/");
  const first = await context.newPage();
  first.setDefaultTimeout(5000);
  const legacy = {
    items: [],
    logs: [],
    timer: null,
    dark: true,
    pools: ["旧任务池"],
    dirs: ["读书"],
  };
  await first.addInitScript(
    (snapshot) =>
      localStorage.setItem("timeisle-prototype-v1", JSON.stringify(snapshot)),
    legacy,
  );
  await first.goto(url);
  await first.locator('html[data-theme="dark"]').waitFor();
  const other = await context.newPage();
  await other.goto(url);
  await other.locator('html[data-theme="dark"]').waitFor();
  await first.getByRole("button", { name: "切换主题" }).click();
  await first.locator('html[data-theme="light"]').waitFor();
  await first.locator('main[aria-busy="false"]').waitFor();
  await first.reload();
  await first.locator('html[data-theme="light"]').waitFor();
  await other.getByRole("button", { name: "快速记录" }).click();
  await other.locator("dialog input").first().fill("并发草稿");
  await other.getByRole("button", { name: "保存", exact: true }).click();
  await other.getByText(/另一个窗口已修改数据/).waitFor({ timeout: 5000 });
  await context.close();
  // Mock only the Android message bridge. No system alarm or phone involved.
  const mock = await browser.newPage({ viewport: { width: 390, height: 844 } });
  mock.setDefaultTimeout(5000);
  await mock.addInitScript(() => {
    window.requests = [];
    window.TimeIsleAlerts = {
      postMessage(raw) {
        const { action, hidden } = JSON.parse(raw);
        window.requests.push(action);
        if (action === "privacy") {
          if (typeof hidden === "boolean")
            sessionStorage.setItem("mockPrivate", String(hidden));
          const data =
            sessionStorage.getItem("mockPrivate") === "true"
              ? "private"
              : "standard";
          queueMicrotask(() => this.onmessage?.({ data }));
          return;
        }
        if (action === "update") window.timerNotice = JSON.parse(raw);
        const data =
          action === "diagnostics"
            ? JSON.stringify({
                type: "reminder",
                next: 0,
                due: 1798275180000,
                submitted: 1798275214921,
                channelBlocked: true,
                channelSettings: true,
              })
            : "exact";
        queueMicrotask(() => this.onmessage?.({ data }));
      },
    };
  });
  await mock.goto(url);
  await mock.getByRole("button", { name: "菜单", exact: true }).click();
  await mock
    .locator("aside")
    .getByRole("button", { name: "设置", exact: true })
    .click();
  await mock.getByText(/系统已关闭「待办提醒」/).waitFor();
  const privateMode = mock.getByLabel("隐藏通知详情");
  assert.equal(await privateMode.isChecked(), false);
  await privateMode.check();
  assert.equal(
    await mock.evaluate(() => sessionStorage.getItem("mockPrivate")),
    "true",
  );
  await mock.getByText("查看提醒时间与通知设置").click();
  await mock.getByText(/相差 35 秒/).waitFor();
  await mock.getByRole("button", { name: "待办通知设置", exact: true }).click();
  assert.ok(
    await mock.evaluate(
      () =>
        window.requests.includes("channel") &&
        document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const tap = async (name) =>
    mock.getByRole("button", { name, exact: true }).first().click();
  await tap("菜单");
  await mock
    .locator("aside")
    .getByRole("button", { name: "此刻", exact: true })
    .click();
  const start = Date.now();
  await mock.clock.setFixedTime(new Date(start));
  await tap("帮我选一件事");
  await tap("开始专注");
  await mock.waitForFunction(() => window.timerNotice?.runningSince > 0);
  await tap("计时方式");
  await tap("倒计时");
  await mock.getByLabel("到点自动暂停").check();
  await mock.getByLabel("专注分钟").fill("1");
  await tap("应用设置");
  await mock.waitForFunction(() => window.timerNotice?.focusDue > 0);
  const notice = await mock.evaluate(() => window.timerNotice);
  assert.equal(notice.focusDue, start + 60000);
  assert.equal(notice.runningSince, 0);
  assert.deepEqual(Object.keys(notice).sort(), [
    "action",
    "dates",
    "focusDue",
    "paused",
    "roundComplete",
    "runningSince",
    "signalEnd",
    "signalOvertime",
    "signalRest",
  ]);
  assert.equal(notice.signalEnd, start + 60000);
  assert.equal(notice.signalRest, 0);
  assert.equal(notice.signalOvertime, false);
  await mock.clock.setFixedTime(new Date(start + 75000));
  await mock.waitForFunction(() => window.timerNotice?.roundComplete);
  assert.equal(await mock.evaluate(() => window.timerNotice.focusDue), 0);
  assert.equal(
    await mock.evaluate(() => window.timerNotice.signalEnd),
    start + 60000,
  );
  await tap("计时方式");
  await tap("番茄钟");
  await mock.getByLabel("专注分钟").fill("1");
  await mock.getByLabel("休息分钟").fill("1");
  await tap("应用设置");
  await mock.waitForFunction(() => !window.timerNotice.signalEnd);
  await tap("继续");
  await mock.waitForFunction(() => window.timerNotice.signalRest > 0);
  const { signalEnd, signalRest } = await mock.evaluate(
    () => window.timerNotice,
  );
  assert.equal(signalEnd, start + 135000);
  assert.equal(signalRest, signalEnd + 60000);
  await tap("暂停");
  await mock.waitForFunction(
    () => !window.timerNotice.signalEnd && !window.timerNotice.signalRest,
  );
  await tap("继续");
  await mock.waitForFunction(() => window.timerNotice.signalRest > 0);
  await tap("计时方式");
  await mock.getByLabel("专注与休息到点提醒").uncheck();
  await mock.waitForFunction(
    () => !window.timerNotice.signalEnd && !window.timerNotice.signalRest,
  );
  await tap("取消");
  await mock.reload();
  await mock.waitForFunction(() => window.timerNotice?.focusDue > 0);
  assert.equal(await mock.evaluate(() => window.timerNotice.signalEnd), 0);
  await tap("菜单");
  await mock
    .locator("aside")
    .getByRole("button", { name: "设置", exact: true })
    .click();
  assert.equal(await privateMode.isChecked(), true);
  const scheduled = await mock.evaluate(() => window.timerNotice);
  await privateMode.uncheck();
  await mock.waitForFunction(
    () => sessionStorage.getItem("mockPrivate") === "false",
  );
  assert.deepEqual(await mock.evaluate(() => window.timerNotice), scheduled);
  await mock.close();
  console.log("Android reminder report and countdown with mock bridge passed");
  console.log(
    "IndexedDB migration, reload and concurrent window protection passed",
  );
} finally {
  await browser.close();
}
