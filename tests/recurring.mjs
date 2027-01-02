import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import {
  browser,
  errors,
  device,
  click,
  nav,
  preview,
  confirm,
  shots,
} from "./syncBrowser.mjs";
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
const dump = (p) =>
  p.evaluate(async () => {
    const get = (req) =>
      new Promise((ok, fail) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    const row = await get(
      db.transaction("workspace").objectStore("workspace").get(1),
    );
    db.close();
    return JSON.parse(row[1]);
  });
const stamp = (d) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((x) => String(x).padStart(2, "0"))
    .join("-");
const add = (day, n) => {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + n);
  return stamp(d);
};
const today = stamp(new Date()),
  tomorrow = add(today, 1);
const fri = add(today, (5 - new Date().getDay() + 7) % 7),
  mon = add(fri, 3);
const title = "提交本周周报",
  interval = "练习新的曲目",
  custom = "读两页书";
const dialog = (p) => p.locator("dialog");
async function create(p, title, day, rule) {
  await click(p, "新增待办");
  const f = dialog(p);
  await f.getByLabel("标题或想法").fill(title);
  await f.getByLabel("计划日期").fill(day);
  await f.getByLabel("重复方式").selectOption(rule);
  return f;
}
async function submit(p) {
  await click(dialog(p), "保存");
  await saved(p);
}
const find = (p, title) =>
  p.locator(".row .title").filter({ hasText: title }).first();
let stage = "begin";
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  for (const p of [a, b]) p.setDefaultTimeout(9000);
  await nav(a, "待办");
  const f = await create(a, title, fri, "weekdays");
  await f.getByText(new RegExp("下期 " + mon)).waitFor();
  await f.getByLabel("截止日期").fill(fri);
  await submit(a);
  stage = "skip";
  const before = await dump(a);
  await find(a, title).click();
  await f.locator(".cycle-skip summary").click();
  await click(f, "确认跳过本次");
  await saved(a);
  const first = await dump(a);
  const cycle = first.items.filter((x) => x.title === title);
  assert.equal(cycle.length, 2);
  assert.equal(cycle[0].date, mon);
  assert.equal(cycle[1].skipped, true);
  assert.equal(cycle[1].done, false);
  assert.deepEqual(first.logs, before.logs);
  await click(a, "已跳过");
  await find(a, title).click();
  await click(f, "返回");
  await click(a, "待做");
  stage = "custom days";
  await create(a, custom, today, "custom");
  await f.locator(".weekday-choices [aria-pressed=true]").click();
  await click(f, "保存");
  await f.getByText("请至少选择一天。").waitFor();
  await click(f, "周二");
  await click(f, "周日");
  await f.getByLabel("应用内提醒").fill(tomorrow + "T08:00");
  await shots(a, ".cycle-panel", "custom-cycle");
  await submit(a);
  stage = "interval snooze";
  await create(a, interval, today, "interval");
  await f.getByLabel("间隔天数").fill("3");
  await f.getByLabel("应用内提醒").fill(add(today, -1) + "T09:00");
  await submit(a);
  await click(a, "稍后提醒");
  const now = Date.now();
  await click(a, "10 分钟后");
  await saved(a);
  const snoozed = (await dump(a)).items.find((t) => t.title === interval);
  assert.ok(
    snoozed.snoozedUntil >= now + 600000 &&
      snoozed.snoozedUntil < Date.now() + 601000,
  );
  await a.reload();
  await nav(a, "待办");
  assert.equal(await a.locator(".task-reminder").count(), 0);
  stage = "drag";
  await nav(a, "日历");
  const source = a.getByLabel("改期 " + interval);
  async function dragInterval(day) {
    const target = a.locator(
      '.calendar-grid button[aria-label^="' + day + '"]',
    );
    // Keep both ends of the gesture visible even when aiming at the first row.
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    await a.evaluate(
      (center) => window.scrollBy(0, center - innerHeight / 2),
      (from.y + from.height + to.y) / 2,
    );
    await source.dragTo(target, { scroll: "none", steps: 12 });
    assert.equal(await a.getByLabel("新计划日期").inputValue(), day);
  }
  await dragInterval(tomorrow);
  await click(a.locator(".cal-move"), "取消");
  assert.equal(
    (await dump(a)).items.find((t) => t.title === interval).date,
    today,
  );
  // A click defaults to tomorrow. Only a drop should propose the day after.
  const dropDay = add(today, 2);
  await dragInterval(dropDay);
  await click(a, "确认调整");
  await saved(a);
  const moved = (await dump(a)).items.find((t) => t.title === interval);
  assert.equal(moved.date, dropDay);
  assert.equal(moved.cycleBase.date, today);
  assert.equal(moved.remind, snoozed.remind);
  assert.equal(moved.snoozedUntil, snoozed.snoozedUntil);
  await click(a, "周视图");
  assert.equal(await a.locator(".calendar-grid button").count(), 7);
  await shots(a, ".cal-switch", "calendar-week");
  await click(a, "日视图");
  await click(a, "实际");
  assert.equal(await a.locator(".cal-plans").count(), 0);
  await click(a, "对照");
  await click(a, "月视图");
  await click(a, "回今天");
  assert.equal(await a.locator(".calendar-grid button").count(), 42);
  console.log(
    "PASS skip without completion, weekday preview, custom days, snooze, reload, drag, cancellation and calendar views",
  );
  stage = "habits";
  const name = "每周慢练";
  const card = (p) => p.locator(".habit-card").filter({ hasText: name });
  await nav(a, "习惯");
  await click(a, "新增习惯");
  await f.getByLabel("标题或想法").fill(name);
  await f.getByLabel("目标周期").selectOption("week");
  await f.getByLabel("衡量方式").selectOption("minutes");
  await f.getByLabel("目标值").fill("90");
  await f
    .getByLabel("关联待办")
    .selectOption({ label: "慢练《诀别书》前两小节" });
  await submit(a);
  const habit = card(a);
  await habit.getByText(/关联记录 18 分钟/).waitFor();
  await habit.getByLabel("当天累计").fill("20");
  await click(habit, "记下");
  await saved(a);
  await habit.getByText("20 分钟 / 90 分钟", { exact: true }).waitFor();
  await click(habit, "休假");
  await saved(a);
  assert.equal(await habit.getByLabel("当天累计").count(), 0);
  await a.reload();
  await nav(a, "习惯");
  await click(habit, "结束休假");
  await saved(a);
  await habit.locator("summary").click();
  await shots(a, ".habit-list", "habit-log");
  assert.deepEqual((await dump(a)).logs, before.logs);
  stage = "sync";
  await preview(a, process.env.SMOKE_KEY);
  await confirm(a);
  await preview(b, process.env.OTHER_KEY);
  await confirm(b);
  const copy = await dump(b);
  assert.deepEqual(copy.items.find((i) => i.title === custom).weekdays, [2, 7]);
  assert.ok(copy.items.find((i) => i.skipped && i.title === title));
  assert.equal(
    copy.items.find((i) => i.title === interval).snoozedUntil,
    snoozed.snoozedUntil,
  );
  await nav(b, "习惯");
  await card(b).getByText("20 分钟 / 90 分钟", { exact: true }).waitFor();
  assert.equal(await card(b).getByLabel("当天累计").inputValue(), "20");
  await card(b).getByLabel("当天累计").fill("0");
  await click(card(b), "记下");
  await saved(b);
  await card(b).getByText("18 分钟 / 90 分钟", { exact: true }).waitFor();
  console.log(
    "PASS habit linked practice, manual day total, pause and resume, reload, transfer and clear",
  );
  stage = "simultaneous completion";
  for (const p of [a, b]) {
    await nav(p, "待办");
    await click(p, "待做");
    await click(p, "完成 " + interval);
    await saved(p);
  }
  await preview(a, process.env.SMOKE_KEY);
  await confirm(a);
  await preview(b, process.env.OTHER_KEY);
  await confirm(b);
  const after = await dump(b);
  const tasks = after.items.filter((t) => t.title === interval);
  assert.equal(tasks.length, 2);
  const next = tasks.find((t) => !t.done);
  assert.equal(next.date, add(today, 3));
  assert.equal(next.remind, add(today, 2) + "T09:00");
  assert.ok(tasks.every((t) => !t.snoozedUntil && !t.skipped));
  stage = "one time";
  await nav(b, "待办");
  await click(b, "待做");
  await find(b, title).click();
  const g = dialog(b);
  await g.getByLabel("仅本次调整计划、截止和提醒").check();
  await g.getByLabel("计划日期").fill(add(mon, 1));
  await g.getByLabel("截止日期").fill(add(mon, 5));
  await submit(b);
  await click(b, "完成 " + title);
  await saved(b);
  const following = (await dump(b)).items.find(
    (t) => !t.done && !t.skipped && t.title === title,
  );
  assert.equal(following.due, add(mon, 2));
  assert.equal(following.date, add(mon, 2));
  await nav(b, "日历");
  await click(b, "改期 " + custom);
  await b.getByLabel("新计划日期").fill(tomorrow);
  await click(b, "确认调整");
  await saved(b);
  assert.equal(
    (await dump(b)).items.find((t) => t.title === custom).date,
    tomorrow,
  );
  const stable = (logs) => [...logs].sort((x, y) => x.id.localeCompare(y.id));
  assert.deepEqual(stable((await dump(b)).logs), stable(copy.logs));
  assert.deepEqual((await dump(b)).logs, after.logs);
  assert.deepEqual(errors, []);
  console.log(
    "PASS two independent completions, one successor, preserved cadence and original reminder, mobile date change without time edits",
  );
} catch (e) {
  console.log("Failed at", stage, errors.slice(0, 2));
  throw e;
} finally {
  await browser.close();
}
