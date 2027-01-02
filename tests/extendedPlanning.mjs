import assert from "node:assert/strict";

async function savedWorkspace(page) {
  await page.locator('main[aria-busy="false"]').waitFor();
  return page.evaluate(async () => {
    const read = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await read(indexedDB.open("timeisle"));
    try {
      const row = await read(
        db.transaction("workspace").objectStore("workspace").get(1),
      );
      return JSON.parse(row[1]);
    } finally {
      db.close();
    }
  });
}

export async function extendedPlanning(browser, url) {
  const p = await browser.newPage({
    viewport: { width: 360, height: 820 },
    timezoneId: "Asia/Shanghai",
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(7000);
  const press = (parent, name) =>
    parent.getByRole("button", { name, exact: true }).click();
  const nav = async (name) => {
    await press(p, "菜单");
    await press(p.locator("aside"), name);
  };
  const dialog = p.locator("dialog[open]");
  const create = async (name, day, cadence) => {
    await press(p, "新增待办");
    await dialog.getByLabel("标题或想法").fill(name);
    await dialog.getByLabel("计划日期").fill(day);
    await dialog.getByLabel("重复方式").selectOption(cadence);
  };
  const open = (title) =>
    p.locator(".row .title").filter({ hasText: title }).first().click();
  const submit = async (label = "保存") => {
    await press(dialog, label);
    await dialog.waitFor({ state: "hidden" });
    return savedWorkspace(p);
  };
  const title = "隔周节奏练习";
  const series = (snapshot) => snapshot.items.filter((t) => t.title === title);
  const month = "双月整理资料";
  const workday = "工作日清单";
  try {
    await p.clock.setFixedTime(new Date("2026-12-28T14:00:00+08:00"));
    await p.goto(url);
    await nav("待办");
    const before = await savedWorkspace(p);
    await create(title, "2026-12-28", "custom");
    await dialog.getByLabel("间隔周数").fill("2");
    await press(dialog, "周四");
    await dialog.getByText(/下期 2026-12-31/).waitFor();
    const created = await submit();
    assert.equal(series(created).length, 1);
    assert.equal(series(created)[0].repeatEvery, 2);
    assert.deepEqual(series(created)[0].weekdays, [1, 4]);

    await nav("日历");
    await press(p, "下个月");
    const cell = (day) =>
      p.locator('.calendar-grid button[aria-label^="' + day + '"]');
    assert.equal(await cell("2027-01-04").locator(".preview-dot").count(), 0);
    await cell("2027-01-11").locator(".preview-dot").waitFor();
    await cell("2027-01-11").click();
    const previews = p.getByRole("region", { name: "周期预览" });
    await previews.getByText(title, { exact: true }).waitFor();
    assert.equal(await previews.getByRole("button").count(), 0);
    await press(p.locator(".cal-switch").filter({ hasText: "对照" }), "实际");
    await previews.waitFor({ state: "hidden" });
    await press(p, "对照");
    await previews.getByText(title, { exact: true }).waitFor();
    assert.deepEqual(series(await savedWorkspace(p)), series(created));

    await nav("待办");
    await open(title);
    await dialog.getByLabel("仅本次调整计划、截止和提醒").check();
    await dialog.getByLabel("计划日期").fill("2027-01-04");
    await dialog.getByText(/下期 2027-01-11/).waitFor();
    const moved = await submit();
    assert.equal(series(moved)[0].cycleBase.date, "2026-12-28");
    await open(title);
    await dialog.locator(".cycle-skip summary").click();
    const skipped = await submit("确认跳过本次");
    assert.equal(series(skipped).length, 2);
    assert.equal(series(skipped)[1].skipped, true);
    assert.equal(series(skipped)[0].date, "2027-01-11");
    await press(p, "完成 " + title);
    const advanced = await savedWorkspace(p);
    assert.equal(series(advanced).length, 3);
    assert.equal(series(advanced)[0].date, "2027-01-14");
    assert.equal(series(advanced)[1].done, true);

    await create(month, "2027-12-31", "monthly");
    await dialog.getByLabel("间隔月数").fill("2");
    await dialog.getByText(/下期 2028-02-29/).waitFor();
    await submit();
    await press(p, "完成 " + month);
    const after = await savedWorkspace(p);
    const active = after.items.find((t) => t.title === month && !t.done);
    assert.equal(active.date, "2028-02-29");
    assert.equal(active.monthDay, 31);
    assert.equal(active.repeatEvery, 2);

    await create(workday, "2027-01-20", "monthEnd");
    await dialog.getByText(/下期 2027-02-28/).waitFor();
    await dialog.getByLabel("重复方式").selectOption("lastWeekday");
    await dialog.getByText(/下期 2027-02-26/).waitFor();
    await dialog.getByLabel("间隔月数").fill("6");
    await dialog.getByText(/下期 2027-07-30/).waitFor();
    await submit();
    await p.reload();
    await nav("待办");
    await open(workday);
    assert.equal(await dialog.getByLabel("间隔月数").inputValue(), "6");
    await dialog.getByLabel("重复方式").selectOption("");
    const cleared = await submit();
    const changed = cleared.items.find((t) => t.title === workday);
    assert.equal(changed.repeatEvery, undefined);
    assert.equal(changed.cadence, undefined);
    assert.deepEqual(cleared.logs, before.logs);
    assert.deepEqual(series(cleared), series(advanced));
    assert.deepEqual(errors, []);
    console.log(
      "PASS extended weekly and monthly recurrence, calendar previews, move, skip, reload and reset",
    );
  } finally {
    await p.context().close();
  }
}
