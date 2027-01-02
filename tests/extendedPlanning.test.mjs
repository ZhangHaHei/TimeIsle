import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import { calendarDays } from "../apps/client/src/calendar.ts";
import {
  advancedPlan,
  complete,
  extendedPlan,
  nextDate,
  ruleLabel,
  skipOccurrence,
  validPlan,
} from "../apps/client/src/planning.ts";
import { reschedule } from "../apps/client/src/dayPlan.ts";
import { decode } from "../apps/client/src/validate.ts";
import { backup, parseBackup } from "../apps/client/src/backup.ts";
import { incompatible, reconcile } from "../apps/client/src/sync.ts";

const fortnight = () =>
  make("待办", "隔周练习", {
    date: "2026-12-28",
    cadence: "custom",
    weekdays: [1, 4],
    repeatEvery: 2,
    due: "2026-12-29",
    remind: "2026-12-28T19:15",
    min: 20,
  });
const monthly = () =>
  make("待办", "双月复盘", {
    date: "2027-12-31",
    cadence: "monthly",
    repeatEvery: 2,
  });

test("隔周同一周多次，按周一锚定，跨年和延后完成均不补建", () => {
  const t = fortnight();
  assert.equal(ruleLabel(t), "每 2 周的周一、四");
  const rows = complete([t], t, t.date, 1);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].date, "2026-12-31");
  const skipped = skipOccurrence(rows, rows[0], rows[0].date);
  assert.deepEqual(
    skipped.map((i) => i.date),
    ["2027-01-11", "2026-12-31", "2026-12-28"],
  );
  assert.equal(skipped[0].due, "2027-01-12");
  assert.equal(skipped[0].remind, "2027-01-11T19:15");
  assert.equal(skipped[1].skipped, true);
  assert.equal(skipped[1].done, false);
  assert.equal(skipped[2].completedAt, 1);
  assert.equal(nextDate(t, "2027-01-06"), "2027-01-11");
  assert.equal(nextDate(t, "2027-01-12"), "2027-01-14");
  const late = complete([t], t, "2027-01-21");
  assert.equal(late.length, 2);
  assert.equal(late[0].date, "2027-01-25");
  assert.equal(complete(late, t, "2027-01-21"), late);
});

test("每 N 个月保留原日号，短月回弹，月底和最后工作日分开计算", () => {
  let current = monthly();
  for (const target of [
    "2028-02-29",
    "2028-04-30",
    "2028-06-30",
    "2028-08-31",
  ]) {
    [current] = complete([current], current, current.date);
    assert.equal(current.date, target);
    assert.equal(current.monthDay, 31);
  }
  const base = { ...monthly(), date: "2027-01-20" };
  assert.equal(
    nextDate({ ...base, cadence: "monthEnd" }, base.date),
    "2027-03-31",
  );
  assert.equal(
    nextDate({ ...base, cadence: "monthEnd" }, "2027-04-10"),
    "2027-05-31",
  );
  assert.equal(
    nextDate({ ...base, cadence: "monthEnd" }, "2027-05-31"),
    "2027-07-31",
  );
  const weekday = { ...base, cadence: "lastWeekday", repeatEvery: undefined };
  assert.equal(nextDate(weekday, weekday.date), "2027-02-26");
  assert.equal(nextDate(weekday, "2027-02-26"), "2027-03-31");
  assert.equal(
    nextDate({ ...weekday, repeatEvery: 6 }, weekday.date),
    "2027-07-30",
  );
  assert.equal(
    nextDate({ ...base, repeatEvery: 365 }, base.date),
    "2057-06-20",
  );
  assert.equal(nextDate({ ...base, date: "9999-12-31" }, "9999-12-31"), "");
});

test("跨多周或多月仅移动本期，保持截止及提醒偏移，移出计划清空周期", () => {
  const original = fortnight();
  const moved = {
    ...reschedule(reschedule(original, "2027-01-04"), "2027-01-15"),
    due: "2027-01-20",
    remind: "2027-01-17T11:35",
  };
  const [next, prior] = skipOccurrence([moved], moved, moved.date);
  assert.equal(prior.date, moved.date);
  assert.equal(prior.remind, moved.remind);
  assert.equal(next.date, "2027-01-25");
  assert.equal(next.due, "2027-01-26");
  assert.equal(next.remind, "2027-01-25T19:15");
  assert.equal(next.cycleBase, undefined);
  const movedMonth = reschedule(monthly(), "2028-03-03");
  assert.equal(nextDate(movedMonth, movedMonth.date), "2028-04-30");
  const backlog = reschedule(moved, "");
  assert.ok(validPlan(backlog));
  assert.ok(!extendedPlan(backlog));
  for (const field of [
    "series",
    "cycleBase",
    "monthDay",
    "cadence",
    "weekdays",
    "repeatEvery",
  ])
    assert.ok(!(field in backlog));
});

test("日周月按需推演，不生成计划、提醒或实践，跳过后改为下一期的实际计划", () => {
  const t = fortnight();
  const originals = [t];
  const before = structuredClone(originals);
  const future = "2027-01-11";
  for (const view of ["日", "周", "月"]) {
    const board = calendarDays(future, view, originals, [], t.date);
    assert.deepEqual(board.current.previews, [t]);
    assert.equal(board.current.plans.length, 0);
    assert.equal(board.current.reminders.length, 0);
    assert.equal(board.current.matches.length, 0);
    assert.equal(board.planCount, 0);
    assert.equal(board.planned, 0);
    assert.equal(board.actual, 0);
  }
  assert.deepEqual(originals, before);
  assert.equal(
    calendarDays("2027-01-04", "日", originals, [], t.date).current.previews
      .length,
    0,
  );
  assert.equal(
    calendarDays(future, "日", originals, [], future).current.previews.length,
    0,
  );
  const moved = reschedule(t, "2027-01-04");
  const rows = skipOccurrence([moved], moved, moved.date);
  const live = calendarDays(future, "日", rows, [], t.date);
  assert.equal(live.planCount, 1);
  assert.equal(live.current.previews.length, 0);
  assert.equal(live.current.reminders.length, 1);
  assert.equal(live.planned, 20);
  const reopened = [...rows, t];
  const next = calendarDays("2027-01-14", "日", reopened, [], t.date);
  assert.deepEqual(next.current.previews, [rows[0]]);
});

test("旧版日期计划与原工作区兼容，扩展规则单独协商，非法组合拒绝加载", async () => {
  const old = make("待办", "旧周期", {
    date: "2026-12-28",
    cadence: "monthly",
  });
  const current = fortnight();
  const data = {
    ...seed(),
    items: [old, current, { ...monthly(), cadence: "lastWeekday" }],
  };
  const legacy = {
    schema: 2,
    tagsSupported: true,
    planningSupported: true,
    filesSupported: true,
    originalsSupported: true,
  };
  assert.equal(incompatible({ ...data, items: [old] }, legacy), false);
  assert.equal(incompatible(data, legacy), true);
  assert.equal(
    incompatible(data, { ...legacy, extendedPlanningSupported: true }),
    false,
  );
  for (const cadence of ["lastWeekday", "monthEnd"]) {
    const t = { ...old, cadence };
    assert.ok(validPlan(t) && extendedPlan(t) && advancedPlan(t));
  }
  const restored = (await parseBackup(await backup(data))).data;
  assert.deepEqual(restored.items, data.items);
  assert.ok(!Object.hasOwn(restored.items[0], "repeatEvery"));
  for (const bad of [1, 0, -1, 2.5, 366, "2", true, null]) {
    assert.throws(() =>
      decode(
        JSON.stringify({ ...data, items: [{ ...current, repeatEvery: bad }] }),
      ),
    );
  }
  for (const cadence of [
    undefined,
    "weekly",
    "daily",
    "interval",
    "weekdays",
  ]) {
    const task = { ...old, cadence, repeatEvery: 2 };
    if (cadence === "interval") task.intervalDays = 2;
    assert.ok(!validPlan(task));
  }
});

test("离线两端完成同一期只创建一个后继，改周期与移动本期不会拼成混合规则", () => {
  const t = fortnight();
  const data = { ...seed(), items: [t] };
  const left = { ...data, items: complete([t], t, t.date, 1) };
  const right = { ...data, items: complete([t], t, t.date, 2) };
  const merged = reconcile(left, right, data);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.data.items.length, 2);
  assert.equal(merged.data.items.filter((i) => !i.done).length, 1);
  const edit = { ...data, items: [{ ...t, repeatEvery: 3 }] };
  const moved = { ...data, items: [reschedule(t, "2027-01-01")] };
  const conflicting = reconcile(edit, moved, data);
  assert.equal(conflicting.conflicts.length, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(conflicting.data.items)),
    edit.items,
  );
});
