import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import {
  status,
  complete,
  alerts,
  onDay,
} from "../apps/client/src/planning.ts";
import { backup, parseBackup } from "../apps/client/src/backup.ts";
import { reconcile } from "../apps/client/src/sync.ts";

test("T01 计划落后与逾期分开，日历同时显示截止", () => {
  const t = make("待办", "练琴", { date: "2026-03-01" });
  assert.equal(status(t, "2026-03-02"), "待重排");
  assert.equal(status({ ...t, due: "2026-03-01" }, "2026-03-02"), "已逾期");
  assert.equal(onDay({ ...t, due: "2026-03-02" }, "2026-03-02"), true);
  assert.equal(status({ ...t, done: true }, "2026-03-02"), "");
});
test("周期按原月末锚点递进，恢复并再完成不重复，跨端合并去重", () => {
  const t = make("待办", "月结", {
    date: "2028-01-31",
    due: "2028-02-01",
    cadence: "monthly",
    steps: [{ text: "复核", done: true }],
  });
  const a = complete([t], t, t.date);
  assert.equal(a[0].date, "2028-02-29");
  assert.equal(a[0].due, "2028-03-01");
  assert.equal(a[0].steps[0].done, false);
  assert.equal(complete(a, t, t.date).length, 2);
  assert.equal(complete(a, a[0], a[0].date)[0].date, "2028-03-31");
  const base = { ...seed(), items: [t] };
  assert.equal(
    reconcile(
      { ...base, items: a },
      { ...base, items: complete([t], t, t.date) },
      base,
    ).data.items.length,
    2,
  );
});
test("已知提醒不再弹出，跨周跳过错过的日期，导出保留子项", async () => {
  const t = make("待办", "跑步", {
    date: "2026-04-01",
    remind: "2026-04-01T08:00",
    cadence: "weekly",
    priority: 2,
    steps: [{ text: "热身", done: false }],
  });
  assert.equal(alerts([t], +new Date("2026-04-01T08:01")).length, 1);
  const x = { ...t, acknowledged: true };
  const items = complete([x], x, "2026-04-20");
  assert.equal(items[0].date, "2026-04-22");
  assert.equal(items[0].remind, "2026-04-22T08:00");
  assert.equal(alerts([x, ...items], +new Date("2026-04-22T08:00")).length, 1);
  const { data } = await parseBackup(await backup({ ...seed(), items }));
  assert.equal(data.items[0].steps[0].text, "热身");
  assert.equal(data.items[0].priority, 2);
});

import {
  dayPlan,
  reschedule,
  blockedProjects,
  projectPlan,
  projectStamp,
} from "../apps/client/src/dayPlan.ts";
import { add, date } from "../apps/client/src/model.ts";
test("T01 本地跨日后旧计划不挤入今天，重排只改计划，周期不继承星标", () => {
  const today = date(+new Date(2026, 2, 8, 23, 59)),
    tomorrow = add(today, 1);
  assert.equal(tomorrow, "2026-03-09");
  const t = make("待办", "寄出", {
    date: today,
    focused: true,
    due: today,
    remind: today + "T20:00",
    cadence: "daily",
  });
  const due = make("待办", "报名", { due: tomorrow });
  const next = dayPlan([t, due], tomorrow);
  assert.deepEqual(next.stale, [t]);
  assert.deepEqual(next.overdue, [t]);
  assert.deepEqual(next.due, [due]);
  assert.deepEqual(next.daily, []);
  const moved = reschedule(t, tomorrow);
  assert.equal(moved.due, today);
  assert.equal(moved.remind, t.remind);
  assert.equal(moved.cadence, "daily");
  assert.ok(!moved.focused);
  assert.ok(!reschedule(t, "").cadence);
  assert.ok(!complete([t], t, today)[0].focused);
  assert.equal(dayPlan([moved], tomorrow).daily.length, 1);
});
test("T01 离线合并最多展示三件重点，多选的条目可调整", () => {
  const tasks = Array.from({ length: 4 }, (_, i) =>
    make("待办", String(i), { date: date(), focused: true }),
  );
  const plan = dayPlan(tasks, date());
  assert.deepEqual(plan.focus, tasks.slice(0, 3));
  assert.deepEqual(plan.overflow, [tasks[3]]);
  assert.equal(plan.daily.length, 4);
});
test("T02 暂停、恢复、下一步回退与三种进度", () => {
  const p = make("项目", "桌面助手", {
    stage: "准备",
    paused: true,
    resumeWhen: "到货",
    steps: [{ text: "焊接", done: false }],
  });
  const a = make("待办", "绘制", { project: p.id }),
    b = make("待办", "测试", { project: p.id });
  assert.ok(blockedProjects([p]).has(p.id));
  const resumed = { ...p, paused: false, nextTask: b.id };
  assert.ok(!blockedProjects([resumed]).size);
  assert.ok(blockedProjects([{ ...resumed, stage: "归档" }]).size);
  assert.equal(projectPlan(resumed, [a, b]).next.id, b.id);
  const after = projectPlan(resumed, [a, { ...b, done: true }]);
  assert.equal(after.next.id, a.id);
  assert.deepEqual(after.progress, { value: 1, total: 2 });
  assert.equal(projectPlan(p, []).progress, null);
  assert.equal(
    projectPlan({ ...p, progressMode: "notes" }, [a]).progress,
    null,
  );
  assert.deepEqual(
    projectPlan({ ...p, progressMode: "amount", amount: 2, target: 5 }, [])
      .progress,
    { value: 2, total: 5 },
  );
});
test("T02 项目快照在改归属、删除和备份恢复后保持原名，兼容旧记录", async () => {
  const d = seed(),
    t = d.items.find((t) => t.project);
  const stamp = projectStamp(t, d.items);
  const log = { ...d.logs[0], id: "saved", tid: t.id, ...stamp };
  const { data } = await parseBackup(
    await backup({
      ...d,
      items: [{ ...t, project: "" }],
      logs: [log, ...d.logs],
    }),
  );
  assert.equal(data.logs[0].project, t.project);
  assert.equal(
    data.logs[0].projectTitle,
    d.items.find((p) => p.id === t.project).title,
  );
  assert.equal(data.logs[1].project, undefined);
  await assert.rejects(async () =>
    parseBackup(
      await backup({ ...d, items: [{ ...t, project: "", stage: "错误" }] }),
    ),
  );
});
import {
  skipOccurrence,
  nextDate,
  snooze,
  cycleTimes,
  ruleLabel,
  validPlan,
  reminderAt,
} from "../apps/client/src/planning.ts";
import { incompatible } from "../apps/client/src/sync.ts";
import { stateOf } from "../apps/client/src/search.ts";
const friday = () =>
  make("待办", "周报", {
    date: "2026-12-25",
    due: "2026-12-26",
    remind: "2026-12-25T09:00",
    focused: true,
    cadence: "weekdays",
    steps: [{ text: "核对", done: true }],
  });
test("T05 周五跳过工作日保留历史，周一只有一个后续，不计入完成或抽取", () => {
  const t = friday();
  const rows = skipOccurrence([t], t, t.date);
  const [next, old] = rows;
  assert.equal(next.date, "2026-12-28");
  assert.equal(next.due, "2026-12-29");
  assert.equal(next.remind, "2026-12-28T09:00");
  assert.ok(old.skipped && !old.done && !old.completedAt && old.steps[0].done);
  assert.equal(stateOf(old), "已跳过");
  assert.deepEqual(dayPlan(rows, t.date).daily, []);
  assert.deepEqual(alerts(rows, +new Date("2026-12-26T11:00")), []);
  assert.ok(!next.focused && !next.steps[0].done);
  assert.equal(skipOccurrence(rows, t, t.date), rows);
  assert.equal(complete(rows, old, t.date), rows);
});
test("自选星期、跨年间隔与原月末锚点不受仅本次调整影响", () => {
  const t = friday();
  const custom = { ...t, cadence: "custom", weekdays: [2, 4, 7] };
  assert.equal(ruleLabel(custom), "每周二、四、日");
  assert.equal(nextDate(custom, t.date), "2026-12-27");
  assert.equal(nextDate(custom, "2026-12-27"), "2026-12-29");
  const n = { ...t, cadence: "interval", intervalDays: 3 };
  const moved = reschedule(n, "2027-01-01");
  assert.equal(nextDate(moved, moved.date), "2027-01-03");
  assert.deepEqual(cycleTimes(moved), cycleTimes(t));
  const unfinished = reschedule(moved, "");
  assert.ok(
    !unfinished.cycleBase && !unfinished.intervalDays && validPlan(unfinished),
  );
  const jan = {
    ...t,
    cadence: "monthly",
    date: "2028-01-31",
    remind: "2028-01-30T18:00",
    due: "2028-02-01",
  };
  const changed = {
    ...reschedule(jan, "2028-02-01"),
    remind: "2028-02-01T20:00",
    due: "",
  };
  const [leap] = complete([changed], changed, changed.date);
  assert.equal(leap.date, "2028-02-29");
  assert.equal(leap.remind, "2028-02-28T18:00");
  assert.equal(leap.due, "2028-03-01");
  assert.equal(nextDate(leap, leap.date), "2028-03-31");
});
test("推迟跨午夜、确认和完成时撤销本期提醒，保留系列时间", async () => {
  const t = friday(),
    now = +new Date("2026-12-25T23:55:00");
  const later = snooze(t, now, 10);
  assert.equal(reminderAt(later), now + 600000);
  assert.deepEqual(alerts([later], now + 599999), []);
  assert.deepEqual(alerts([later], now + 600000), [later]);
  assert.equal(snooze(later, now, 10), later);
  const items = complete([later], later, t.date, now);
  assert.equal(items[0].remind, "2026-12-28T09:00");
  assert.ok(items.every((i) => !i.snoozedUntil));
  const { data } = await parseBackup(
    await backup({ ...seed(), items: [later] }),
  );
  assert.equal(data.items[0].snoozedUntil, later.snoozedUntil);
});
test("同步合并同一期独立完成，跳过和完成冲突需选择，旧服务不接收新字段", () => {
  const t = friday(),
    base = { ...seed(), items: [t] };
  const local = { ...base, items: complete([t], t, t.date, 101) };
  const remote = { ...base, items: complete([t], t, t.date, 102) };
  const merged = reconcile(local, remote, base);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.data.items.length, 2);
  assert.equal(merged.data.items.find((i) => i.done).completedAt, 101);
  const skipped = { ...base, items: skipOccurrence([t], t, t.date) };
  const conflict = reconcile(skipped, remote, base);
  assert.equal(conflict.conflicts.length, 1);
  assert.ok(conflict.data.items.every(validPlan));
  const active = { ...base, timer: { id: t.id, begin: 1, ms: 0, start: 1 } };
  const clash = reconcile(active, skipped, base);
  assert.equal(clash.conflicts[0].key, "active/" + t.id);
  assert.ok(!clash.data.items.find((i) => i.id === t.id).skipped);
  assert.equal(
    reconcile(active, skipped, base, { ["active/" + t.id]: "remote" }).data
      .timer,
    null,
  );
  const old = {
    schema: 2,
    tagsSupported: true,
    filesSupported: true,
    originalsSupported: true,
  };
  assert.ok(incompatible(base, old));
  assert.ok(!incompatible(base, { ...old, planningSupported: true }));
});
test("无效的周期、锚点和提醒状态在备份写入前拒绝", async () => {
  for (const fields of [
    { cadence: "custom", weekdays: [] },
    { cadence: "custom", weekdays: [1, 1] },
    { cadence: "custom", weekdays: [0, 8] },
    { cadence: "interval", intervalDays: 366 },
    { cadence: "interval", intervalDays: 1.5 },
    { intervalDays: 1 },
    { cycleBase: { date: "2024-02-31", due: "", remind: "" } },
    { skipped: true, done: true },
    { snoozedUntil: 12, acknowledged: true },
  ]) {
    const item = { ...friday(), ...fields };
    assert.equal(validPlan(item), false);
    await assert.rejects(backup({ ...seed(), items: [item] }));
  }
});
import { calendarDays, stepCalendar } from "../apps/client/src/calendar.ts";
test("日周月视图按周一起算，跨午夜按实际区间拆分，保留留白与同时提醒", () => {
  const day = "2028-02-29",
    time = +new Date(day + "T23:30:00");
  const logs = [
    { id: "p", time, sec: 3600, spans: [{ start: time, end: time + 3600000 }] },
  ];
  const t = {
    ...friday(),
    date: day,
    remind: day + "T11:00",
    min: 20,
    due: day,
  };
  const items = [t, { ...t, id: "b" }, { ...t, id: "c", skipped: true }];
  const feb = calendarDays(day, "月", items, logs);
  assert.equal(feb.planCount, 2);
  assert.equal(feb.planned, 40);
  assert.equal(feb.actual, 1800);
  assert.equal(feb.current.due.length, 2);
  assert.deepEqual(feb.current.clashes, ["11:00"]);
  const march = calendarDays("2028-03-01", "日", items, logs);
  assert.equal(march.actual, 1800);
  assert.equal(march.planCount, 0);
  const week = calendarDays(day, "周", items, logs);
  assert.equal(week.cells[0].key, "2028-02-28");
  assert.equal(week.actual, 3600);
  assert.equal(stepCalendar("2028-01-31", "月", 1), day);
  assert.equal(stepCalendar("2026-12-31", "日", 1), "2027-01-01");
});

import {
  habitProgress,
  logHabit,
  toggleVacation,
  validHabit,
  initialHabit,
  vacation,
} from "../apps/client/src/habits.ts";
test("HABIT-001 打卡兼容、按周重置、按天取较大值，删除关联记录不改手记", async () => {
  const t = friday(),
    day = t.date;
  const legacy = make("习惯", "练琴", { checks: [day, day] });
  assert.equal(habitProgress(legacy, day, [], []).total, 1);
  assert.equal(habitProgress(logHabit(legacy, day, 0), day, [], []).total, 0);
  const practice = make("习惯", "钢琴", {
    habit: {
      metric: "minutes",
      period: "week",
      unit: "分钟",
      target: 60,
      task: t.id,
    },
  });
  const h = logHabit(practice, day, 20);
  const l = {
    ...seed().logs[0],
    tid: t.id,
    time: +new Date(day + "T09:00:00"),
    sec: 900,
  };
  const second = { ...l, id: "extra", time: l.time + 1800000, sec: 600 };
  assert.equal(habitProgress(h, day, [t], [l]).total, 20);
  assert.equal(habitProgress(h, day, [t], [l, second]).total, 25);
  assert.equal(habitProgress(h, day, [t], []).total, 20);
  assert.equal(habitProgress(h, add(day, 3), [t], [l]).total, 0);
  assert.equal(habitProgress(logHabit(h, day, 0), day, [t], [l]).total, 15);
  assert.equal(
    habitProgress(
      { ...h, habit: { ...initialHabit, task: t.id } },
      day,
      [t],
      [l, second],
    ).total,
    1,
  );
  const data = { ...seed(), items: [t, h], logs: [l, second] };
  const restored = await parseBackup(await backup(data));
  assert.deepEqual(restored.data.items[1].habitEntries, h.habitEntries);
});
test("休假不补欠，计次按开始日、计时按区间，周期后续待办也能归到同一习惯", () => {
  const parent = friday(),
    day = parent.date;
  const t = { ...parent, id: "child", series: parent.id };
  const begin = +new Date(day + "T23:55:00");
  const l = {
    tid: t.id,
    time: begin,
    spans: [{ start: begin, end: begin + 600000 }],
    sec: 600,
  };
  const h = make("习惯", "练习", {
    habit: {
      metric: "minutes",
      unit: "分钟",
      period: "day",
      target: 10,
      task: parent.id,
    },
  });
  assert.equal(habitProgress(h, day, [t], [l]).total, 5);
  assert.equal(habitProgress(h, add(day, 1), [t], [l]).total, 5);
  const count = { ...h, habit: { ...h.habit, metric: "count", unit: "次" } };
  assert.equal(habitProgress(count, add(day, 1), [t], [l]).total, 0);
  const paused = toggleVacation(count, begin - 1);
  assert.ok(vacation(paused));
  assert.equal(logHabit(paused, day, 10), paused);
  const back = toggleVacation(paused, begin + 1);
  assert.equal(habitProgress(back, day, [t], [l]).total, 0);
  assert.equal(
    habitProgress(back, day, [t], [{ ...l, time: begin + 10 }]).total,
    1,
  );
  assert.ok(
    !validHabit({
      ...back,
      habitPauses: [
        { start: 312, end: 0 },
        { start: 313, end: 0 },
      ],
    }),
  );
});
test("数量单位独立，手记改值可撤销，格式与周期上限受保护", () => {
  const t = make("习惯", "读书", {
    habit: {
      ...initialHabit,
      period: "month",
      metric: "quantity",
      unit: "页",
      target: 100,
    },
  });
  const h = logHabit(logHabit(t, "2028-01-31", 2), "2028-01-31", 9);
  assert.ok(validHabit(h));
  assert.equal(habitProgress(h, "2028-01-31", [], []).total, 9);
  assert.equal(
    habitProgress(
      { ...h, habit: { ...h.habit, unit: "章" } },
      "2028-01-31",
      [],
      [],
    ).total,
    0,
  );
  assert.equal(habitProgress(h, "2028-02-01", [], []).total, 0);
  assert.ok(!validHabit({ ...t, habit: { ...initialHabit, target: 2 } }));
  assert.ok(!validHabit({ ...t, habit: { ...t.habit, task: "x" } }));
  assert.ok(
    !validHabit({ ...h, habitEntries: [...h.habitEntries, ...h.habitEntries] }),
  );
});

test("两端记录不同日期的习惯手记自动合并，同日累计不同需明确选择", () => {
  const h = make("习惯", "翻书", {
    habit: { ...initialHabit, metric: "count", unit: "次", target: 2 },
  });
  const base = { ...seed(), items: [h] };
  const set = (day, n) => ({ ...base, items: [logHabit(h, day, n)] });
  const merged = reconcile(set("2026-12-21", 1), set("2026-12-22", 2), base);
  assert.equal(merged.conflicts.length, 0);
  assert.deepEqual(
    merged.data.items[0].habitEntries.map((i) => i.value),
    [1, 2],
  );
  assert.equal(
    reconcile(set("2026-12-21", 1), set("2026-12-21", 2), base).conflicts
      .length,
    1,
  );
});
