import assert from "node:assert/strict";

async function snapshot(page) {
  await page.locator('main[aria-busy="false"]').waitFor();
  return page.evaluate(async () => {
    const get = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    try {
      const entry = await get(
        db.transaction("workspace").objectStore("workspace").get(1),
      );
      return JSON.parse(entry[1]);
    } finally {
      db.close();
    }
  });
}

export async function quickIntent(browser, url) {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    timezoneId: "Asia/Shanghai",
  });
  const errors = [];
  const requests = [];
  try {
    ctx.setDefaultTimeout(5500);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-31T16:00:00+08:00"));
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("quick-intent-seeded")) {
        localStorage.setItem(
          "timeisle-prototype-v1",
          JSON.stringify({
            items: [],
            logs: [],
            timer: null,
            pools: [],
            dirs: [],
            dark: true,
          }),
        );
        sessionStorage.setItem("quick-intent-seeded", "1");
      }
    });
    if (new URL(url).protocol === "file:") {
      await ctx.setOffline(true);
      await ctx.route(/^https?:/, (route) => {
        requests.push(route.request().resourceType());
        return route.abort();
      });
    }
    await page.goto(url);
    const modal = page.locator("dialog[open]");
    const button = (name, root = modal) =>
      root.getByRole("button", { name, exact: true });
    const capture = () => button("记下此刻的想法…", page).click();
    const title = modal.getByLabel("标题或想法");
    const note = modal.getByPlaceholder("补充细节、网址或下一步…");
    const kind = modal.getByLabel("保存位置");
    const date = modal.getByLabel("计划日期");
    const minutes = modal.getByLabel("预计分钟");
    const remind = modal.locator('input[type="datetime-local"]');
    const apply = button("带入待办草稿");
    const undo = button("撤销带入");
    const original = "明晚八点提醒我练琴30分钟";
    const paste = async (text) =>
      title.evaluate((input, value) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", value);
        input.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, text);
    const before = await snapshot(page);
    await capture();
    await paste(original + "\nhttps://example.invalid/intro");
    assert.equal(await kind.inputValue(), "收件箱");
    assert.equal(await title.inputValue(), original);
    assert.equal(await apply.count(), 0);
    await button("取消").click();

    await capture();
    await paste(original + "\n手填备注");
    await modal
      .getByText("2027-01-01 · 20:00 提醒 · 30 分钟", { exact: true })
      .waitFor();
    assert.equal(await kind.inputValue(), "收件箱");
    assert.equal(await note.inputValue(), "手填备注");
    await apply.press("Enter");
    assert.equal(await kind.inputValue(), "待办");
    assert.equal(await title.inputValue(), "练琴");
    assert.equal(await date.inputValue(), "2027-01-01");
    assert.equal(await remind.inputValue(), "2027-01-01T20:00");
    assert.equal(await minutes.inputValue(), "30");
    assert.equal(await note.inputValue(), "手填备注\n原文 · " + original);
    assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
    await undo.click();
    assert.equal(await kind.inputValue(), "收件箱");
    assert.equal(await title.inputValue(), original);
    assert.equal(await note.inputValue(), "手填备注");
    await apply.click();
    await button("取消").click();
    assert.deepEqual(await snapshot(page), before);

    await capture();
    await kind.selectOption("待办");
    await date.fill("2027-01-08");
    await title.fill(original);
    await modal.getByText(/已保留手填内容/).waitFor();
    assert.equal(await apply.count(), 0);
    await date.fill("");
    await minutes.fill("45");
    await remind.fill("2027-01-01T18:30");
    await apply.click();
    assert.equal(await minutes.inputValue(), "45");
    assert.equal(await remind.inputValue(), "2027-01-01T18:30");
    await minutes.fill("35");
    await undo.click();
    assert.equal(await minutes.inputValue(), "35");
    assert.equal(await date.inputValue(), "");
    await button("取消").click();

    await capture();
    await title.fill("明天八点或九点练琴");
    assert.equal(await apply.count(), 0);
    await title.fill(original);
    await note.fill("音阶");
    await apply.click();
    await minutes.fill("25");
    await button("保存").click();
    await modal.waitFor({ state: "hidden" });
    await page.locator('main[aria-busy="false"]').waitFor();
    await page.reload();
    const after = await snapshot(page);
    assert.equal(after.items.length, 1);
    const [task] = after.items;
    assert.equal(task.kind, "待办");
    assert.equal(task.title, "练琴");
    assert.equal(task.note, "音阶\n原文 · " + original);
    assert.equal(task.date, "2027-01-01");
    assert.equal(task.remind, "2027-01-01T20:00");
    assert.equal(task.min, 25);
    assert.deepEqual(after.logs, before.logs);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, []);
    console.log(
      "PASS CAP-001 local date/time suggestions, no automatic changes, paste, manual overrides, undo and explicit save",
    );
  } finally {
    await ctx.close();
  }
}
