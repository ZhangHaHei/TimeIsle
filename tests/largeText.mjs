import assert from "node:assert/strict";

const title =
  "用三十分钟梳理阅读进度与下一步计划" +
  "UnbrokenLongTaskTitle".repeat(5) +
  "继续整理";
function fixture() {
  const dir = "晨间阅读" + "LongDirection".repeat(6);
  const today = "2027-01-02";
  const pool = "我的空闲时间" + "Evening".repeat(9);
  const item = {
    id: "read",
    kind: "待办",
    title,
    note: title,
    date: today,
    dir,
    pool,
    min: 15,
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: today,
    tags: ["标签" + "LongLabel".repeat(2)],
  };
  const log = {
    id: "previous",
    tid: item.id,
    title,
    dir,
    time: Date.parse(today + "T12:00:00+08:00"),
    sec: 900,
    note: title,
    next: title,
    more: true,
  };
  return {
    items: [
      item,
      { ...item, id: "idea", title: "灵感" + title, kind: "灵感", demo: true },
      { ...item, id: "note", kind: "笔记", title: "笔记" + title },
    ],
    logs: [log],
    timer: null,
    dirs: [dir],
    pools: [pool],
    dark: true,
  };
}
// Resize authored pixel fonts as well as the inherited root, leaving the
// viewport, spacing and pointer targets at their original CSS pixel sizes.
function enlarge() {
  function visit(rules) {
    for (const rule of rules) {
      const style = rule.style;
      if (style?.fontSize.endsWith("px")) {
        style.setProperty(
          "font-size",
          2 * parseFloat(style.fontSize) + "px",
          style.getPropertyPriority("font-size"),
        );
      }
      if (rule.cssRules) visit(rule.cssRules);
    }
  }
  for (const sheet of document.styleSheets) visit(sheet.cssRules);
}
async function prepare(page, url) {
  await page.clock.setFixedTime(new Date("2027-01-02T20:00:00+08:00"));
  await page.addInitScript(
    (data) =>
      localStorage.setItem("timeisle-prototype-v1", JSON.stringify(data)),
    fixture(),
  );
  if (new URL(url).protocol === "file:") await page.context().setOffline(true);
  await page.goto(url);
  await page.locator('html[data-theme="dark"]').waitFor();
}

async function fits(page, label, selector) {
  const width = page.viewportSize().width;
  const errors = await page.evaluate((selector) => {
    const failures = [];
    if (document.documentElement.scrollWidth > innerWidth)
      failures.push("page");
    for (const e of document.querySelectorAll(selector)) {
      if (!e.clientWidth) continue;
      const b = e.getBoundingClientRect();
      if (
        b.left < -1 ||
        b.right > innerWidth + 1 ||
        e.scrollWidth > e.clientWidth + 1
      )
        failures.push([
          e.className || e.localName,
          b.left,
          b.right,
          e.scrollWidth,
          e.clientWidth,
        ]);
    }
    return failures;
  }, selector);
  assert.deepEqual(errors, [], width + "px " + label);
}

async function exposed(locator, label) {
  const visible = await locator.evaluate((e) => {
    const b = e.getBoundingClientRect();
    return e.contains(
      document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2),
    );
  });
  assert.ok(visible, label);
}

export async function largeText(browser, url) {
  for (const [width, height] of [
    [320, 760],
    [390, 844],
    [820, 1080],
    [1280, 900],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      timezoneId: "Asia/Shanghai",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(5000);
    try {
      await prepare(page, url);
      await page.addStyleTag({ content: "* { transition: none !important; }" });
      const button = (name, root = page) =>
        root
          .getByRole("button", { name, exact: true })
          .filter({ visible: true })
          .first();
      const click = async (name, root) => button(name, root).click();
      const nav = async (name) => {
        if (width <= 900) await click("菜单");
        await click(name, page.locator("aside"));
      };
      const dialog = page.locator("dialog[open]");
      const home =
        ".top, .bottom, .resume, .start-hint, .direction-key button, .picker";
      await fits(page, "normal text", home);
      await page.evaluate(enlarge);
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.documentElement).fontSize,
        ),
        "30px",
      );
      await fits(page, "200% text", home);
      if (width <= 900) {
        await click("菜单");
        await fits(page, "navigation", "aside, .brand, aside .nav");
        await click("此刻", page.locator("aside"));
      }
      await click("帮我选一件事");
      await button("开始专注").waitFor();
      await fits(page, "task draw", ".result, .picker");
      await click("开始专注");
      await nav("今天");
      await page.locator(".bar").waitFor();
      await fits(page, "active timer", ".bar, .bottom");
      await exposed(button("暂停", page.locator(".bar")), "timer controls");
      await click("暂停", page.locator(".bar"));
      await nav("待办");
      await page.getByText(title, { exact: true }).first().click();
      await dialog.getByRole("heading", { name: "编辑待办" }).waitFor();
      await page.keyboard.press("Tab");
      await exposed(dialog.locator(":focus"), "editor keyboard focus");
      await fits(
        page,
        "editor",
        "dialog[open], dialog form, dialog .grid, dialog footer",
      );
      const date = dialog.locator("input[type=date]").first();
      assert.ok((await date.boundingBox()).width > 220, "date field");
      await click("取消", dialog);

      await page.keyboard.press("Control+k");
      const query = dialog.getByLabel("全局搜索");
      await query.fill("Unbroken");
      await dialog.locator(".find-results button").first().waitFor();
      await query.press("ArrowDown");
      const hit = dialog.locator('.find-results button[data-current="true"]');
      await hit.waitFor();
      await exposed(query, "search keyboard focus");
      await exposed(hit, "selected search result");
      await click("组合筛选", dialog);
      await dialog.getByLabel("搜索方向").waitFor();
      await fits(
        page,
        "search",
        "dialog[open], .global-find, .find-bar, .find-filters, .find-results",
      );
      await click("关闭", dialog);
      await nav("回顾");
      await fits(
        page,
        "review",
        ".direction-key button, .direction-key b, .direction-key small",
      );
      await nav("设置");
      await button("使用指南").focus();
      for (
        let i = 0;
        i < 24 && !(await page.locator("summary:focus").count());
        i++
      )
        await page.keyboard.press("Tab");
      await exposed(page.locator("summary:focus"), "settings keyboard focus");
      await page.locator(".syncbox summary").click();
      await fits(
        page,
        "settings",
        "main, .guide-settings, .syncbox, .transfer",
      );
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  console.log(
    "PASS 200% text, long mixed titles, timer bar, editor, keyboard search and settings at 320/390/820/1280px",
  );
}
