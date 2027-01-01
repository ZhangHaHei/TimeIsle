import assert from "node:assert/strict";

export async function commandsSmoke(browser, url) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    hasTouch: true,
  });
  ctx.setDefaultTimeout(6500);
  const errors = [];
  try {
    const p = await ctx.newPage();
    p.on("pageerror", (err) => errors.push(err.message));
    if (new URL(url).protocol === "file:") await ctx.setOffline(true);
    await p.goto(url);
    const modal = p.locator("dialog[open]");
    const launcher = p.locator("main button.search");
    const button = (name, root = modal) =>
      root.getByRole("button", { name, exact: true });
    const input = modal.getByLabel("全局搜索");
    const quick = modal.getByRole("combobox", { name: "查找快捷操作" });
    const title = modal.getByLabel("标题或想法");
    const options = modal.getByRole("option");
    const run = async (q) => {
      await quick.fill(q);
      await quick.press("Enter");
    };
    const closed = async () => modal.waitFor({ state: "hidden" });
    const fits = () =>
      modal.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth + 1,
      );
    const focus = (el) => el.evaluate((e) => e === document.activeElement);
    const before = async () =>
      p.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const r = indexedDB.open("timeisle", 1);
            r.onsuccess = () => {
              const db = r.result;
              const s = db
                .transaction("workspace")
                .objectStore("workspace")
                .get(1);
              s.onsuccess = () => {
                db.close();
                resolve(s.result);
              };
              s.onerror = () => reject(s.error);
            };
            r.onerror = () => reject(r.error);
          }),
      );
    await p.locator('main[aria-busy="false"]').waitFor();
    const original = await before();
    await launcher.click();
    await input.fill("钢琴");
    await button("组合筛选").click();
    const kind = modal.getByLabel("搜索类型");
    await kind.selectOption("笔记");
    await button("快捷操作").click();
    assert.ok(await focus(quick));
    assert.equal(await modal.locator("header h2").innerText(), "快捷操作");
    assert.equal(
      await modal.getByRole("option", { name: "管理中心" }).count(),
      0,
    );
    await quick.press("ArrowUp");
    assert.equal(await options.last().getAttribute("aria-selected"), "true");
    await quick.press("ArrowDown");
    assert.equal(await options.first().getAttribute("aria-selected"), "true");
    await quick.press("Escape");
    assert.equal(await input.inputValue(), "钢琴");
    assert.equal(await kind.inputValue(), "笔记");
    assert.ok(await focus(input));
    assert.equal(await modal.locator("header h2").innerText(), "搜索");
    await input.press("Control+k");
    await quick.fill("完全没有此操作");
    await quick.press("Enter");
    assert.equal(await options.count(), 0);
    await quick.fill("");
    await quick.press("Backspace");
    await input.fill("");
    await input.press("Shift+Period");
    await quick.fill("新增 笔记");
    await quick.dispatchEvent("keydown", {
      key: "Enter",
      isComposing: true,
      bubbles: true,
    });
    assert.ok(await quick.isVisible());
    await quick.press("Enter");
    await modal.getByLabel("Markdown 正文").waitFor();
    await title.fill("编辑中");
    await title.press("Shift+Slash");
    assert.equal(await title.inputValue(), "编辑中?");
    await button("取消").click();
    await closed();
    assert.ok(await focus(launcher));
    assert.deepEqual(await before(), original);
    await p.keyboard.press("Shift+Slash");
    await quick.press("Escape");
    await closed();
    assert.ok(await focus(launcher));
    await p.keyboard.press("Shift+Slash");
    await run("历史复盘");
    await button("返回回顾", p).waitFor();
    const q = p.getByRole("heading", { name: "历史复盘" });
    assert.ok(await q.isVisible());
    await p.keyboard.press("Shift+Slash");
    await run("写周报");
    await modal.locator(".review-preview").waitFor();
    await button("取消").click();
    await closed();
    await p.keyboard.press("Control+k");
    await button("快捷操作").click();
    await run("使用指南");
    await modal.getByRole("heading", { name: "使用指南" }).waitFor();
    await button("关闭").click();
    await closed();
    assert.deepEqual(await before(), original);
    await p.getByRole("button", { name: "切换主题", exact: true }).click();
    await p.locator('html[data-theme="dark"]').waitFor();
    await p.setViewportSize({ width: 320, height: 702 });
    await launcher.tap();
    await input.waitFor();
    assert.ok((await input.boundingBox()).width >= 230);
    assert.ok(await button("快捷操作").locator("span").isVisible());
    assert.ok(await fits());
    await button("快捷操作").tap();
    assert.ok(await fits());
    await quick.fill("收件");
    await modal.getByRole("option", { name: "收件箱", exact: true }).tap();
    await p.locator(".heading h1").filter({ hasText: "收件箱" }).waitFor();
    assert.ok(await focus(p.locator(".heading h1")));
    assert.deepEqual(errors, []);
    console.log(
      "PASS keyboard and touch commands, IME, preserved search filters, focus return, safe drafts and narrow dark layout",
    );
  } finally {
    await ctx.close();
  }
}
