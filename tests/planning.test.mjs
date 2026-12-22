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
