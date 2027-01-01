import assert from "node:assert/strict";

function fixture(sampleItem) {
  const item = {
    id: "first-task",
    title: sampleItem ? "合成示例待办" : "合成个人待办",
    kind: "待办",
    note: "",
    date: "2027-01-02",
    dir: "合成方向",
    pool: "",
    min: 15,
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: "2027-01-02",
    demo: sampleItem,
  };
  const log = {
    id: "first-log",
    tid: item.id,
    title: item.title,
    dir: item.dir,
    time: Date.parse("2027-01-02T12:00:00+08:00"),
    sec: 900,
    note: "",
    next: "",
    more: false,
    demo: true,
  };
  return {
    items: [item],
    logs: [log],
    timer: null,
    dirs: [item.dir],
    pools: [],
    dark: sampleItem,
  };
}

export async function gettingStarted(browser, url) {
  for (const sampleItem of [true, false]) {
    const context = await browser.newContext({
      timezoneId: "Asia/Shanghai",
      viewport: { width: 1440, height: 960 },
    });
    context.setDefaultTimeout(6000);
    try {
      const p = await context.newPage();
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await p.clock.setFixedTime(new Date("2027-01-02T20:00:00+08:00"));
      await p.addInitScript((data) => {
        if (!sessionStorage.getItem("start-seeded")) {
          localStorage.setItem("timeisle-prototype-v1", JSON.stringify(data));
          sessionStorage.setItem("start-seeded", "yes");
        }
      }, fixture(sampleItem));
      if (new URL(url).protocol === "file:") await context.setOffline(true);
      await p.goto(url);
      const button = (name, root = p) =>
        root
          .getByRole("button", { name, exact: true })
          .filter({ visible: true })
          .first();
      const nav = async (name) => {
        if (p.viewportSize().width <= 900) await button("菜单").click();
        await button(name, p.locator("aside")).click();
      };
      const hint = p.getByRole("region", { name: "开始使用" });
      const modal = p.locator("dialog[open]");
      const fits = async (target) =>
        assert.ok(
          await target.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth + 1 &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      const reload = async () => {
        await p.locator('main[aria-busy="false"]').waitFor();
        await p.reload();
        await p.locator(".cover").waitFor();
      };
      const preview = async () => {
        await button("清除示例", hint).click();
        await modal
          .getByText(
            new RegExp(
              "将移除 " + Number(sampleItem) + " 个示例条目和 1 条示例记录",
            ),
          )
          .waitFor();
      };
      await hint.getByText("示例也会计入统计。").waitFor();
      assert.equal(await modal.count(), 0);
      await button("帮我选一件事").waitFor();
      await fits(hint);

      if (sampleItem) {
        await p.locator('html[data-theme="dark"]').waitFor();
        for (const width of [820, 360]) {
          await p.setViewportSize({ width, height: 800 });
          await fits(hint);
        }
        await button("开始使用", hint).press("Enter");
        await modal.getByRole("heading", { name: "使用指南" }).waitFor();
        await modal.getByText("Ctrl K").waitFor();
        await fits(modal);
        await p.keyboard.press("Escape");
        await modal.waitFor({ state: "hidden" });
        await preview();
        await button("取消", modal).click();
        await reload();
      }
      await preview();
      await button("确认清除", modal).click();
      await modal.waitFor({ state: "hidden" });
      await reload();
      if (!sampleItem) {
        // Only a log carried the sample flag. Its personal task must survive.
        assert.equal(await hint.count(), 0);
        await nav("待办");
        await p.getByText("合成个人待办", { exact: true }).first().waitFor();
      } else {
        await button("创建首个待办", hint).click();
        const kind = modal.getByLabel("保存位置");
        assert.equal(await kind.inputValue(), "待办");
        await button("关闭", modal).click();
        await button("收起使用提示", hint).press("Enter");
        await hint.waitFor({ state: "hidden" });
        await reload();
        assert.equal(await hint.count(), 0);
        await nav("设置");
        const guide = button("使用指南");
        await guide.click();
        await button("试试收件", modal).click();
        assert.equal(await kind.inputValue(), "收件箱");
        await button("关闭", modal).click();
        await guide.click();
        await button("写个待办", modal).click();
        assert.equal(await kind.inputValue(), "待办");
        await button("关闭", modal).click();
        await guide.click();
        await button("试试搜索", modal).click();
        await modal
          .getByRole("heading", { name: "搜索", exact: true })
          .waitFor();
        await button("关闭", modal).click();
        await guide.click();
        await button("去看回顾", modal).click();
        await button("写周报").waitFor();
        await nav("设置");
        await button("恢复首页提示").click();
        await guide.click();
        await button("去选任务", modal).click();
        await button("创建首个待办", hint).waitFor();
        await fits(hint);
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  console.log(
    "PASS start hints, preview and cancel, clear demos, preserve personal task, dismiss and restore, guide actions, keyboard and dark mobile",
  );
}
