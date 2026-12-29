import test from "node:test";
import assert from "node:assert/strict";
import { elapsed, pause, make } from "../apps/client/src/model.ts";
import {
  configureRound,
  nextRound,
  toggleTimer,
  roundDisplay,
  settle,
  validRound,
} from "../apps/client/src/focus.ts";
import { conflicts, validSpans } from "../apps/client/src/practice.ts";
import {
  stageChange,
  projectLane,
  projectPlan,
  projectStamp,
  milestoneChange,
  blockedProjects,
} from "../apps/client/src/dayPlan.ts";
import {
  checked,
  paused,
  backup,
  parseBackup,
} from "../apps/client/src/backup.ts";
import { incompatible, reconcile } from "../apps/client/src/sync.ts";

const p = make("项目", "电路板", {
  stage: "准备",
  watched: true,
  resumeWhen: "样品到货",
  steps: [
    { text: "打样", done: true },
    { text: "测试", done: false },
  ],
});
const task = make("待办", "核对封装", { project: p.id });
const before = { id: task.id, begin: 1000, start: 1000, ms: 0, spans: [] };
const space = (timer) => ({
  timer,
  items: [task, p],
  dirs: [],
  pools: [],
  dark: false,
  logs: [],
});
const round = configureRound(before, 1000, "pomodoro", 10, 5);
test("T02a 里程碑调序与关闭阶段不修改任务或历史，暂停仍保留原阶段", () => {
  const paused = { ...p, paused: true };
  assert.equal(projectLane(paused), "准备");
  assert.deepEqual(stageChange("进行"), { stage: "进行" });
  assert.deepEqual(milestoneChange(p.steps, 1, -1), [p.steps[1], p.steps[0]]);
  assert.equal(milestoneChange(p.steps, 0, -1), p.steps);
  const stamp = projectStamp(task, [p]);
  for (const stage of ["完成", "放弃", "归档"]) {
    const moved = { ...paused, ...stageChange(stage) };
    assert.equal(projectLane(moved), "已结束");
    assert.ok(
      !moved.paused && !moved.watched && blockedProjects([moved]).has(p.id),
    );
    assert.equal(moved.steps, p.steps);
    assert.equal(moved.resumeWhen, p.resumeWhen);
    assert.equal(projectPlan(moved, [task]).next, task);
    assert.deepEqual(projectStamp(task, [moved]), stamp);
  }
});
test("A04b 运行十分钟，休息五分钟，再运行八分钟，共十八分钟且不含休息", () => {
  const at = settle(round, 601123);
  assert.equal(at.start, 0);
  assert.equal(at.focus.finishedAt, 601000);
  assert.deepEqual(settle(round, 10900000), at);
  assert.equal(toggleTimer(at, 701000), at);
  assert.equal(roundDisplay(at, 721000).display, "00:03:00");
  assert.equal(roundDisplay(at, 901000).status, "休息结束");
  const next = nextRound(at, 901000);
  assert.equal(next.focus.round, 2);
  assert.equal(nextRound(next, 902000), next);
  const final = pause(next, 1381000);
  assert.equal(final.ms, 1080000);
  assert.equal(final.begin, round.begin);
  assert.deepEqual(final.spans, [
    { start: 1000, end: 601000 },
    { start: 901000, end: 1381000 },
  ]);
  assert.ok(validSpans(final.spans, final.begin, final.ms));
  assert.equal(conflicts([], final, 601000, 901000, 1500000).length, 0);
  assert.deepEqual(checked(space(final)), space(final));
});
test("A04b 从正计时切换保留原时段，暂停延后到点，后台及补记冲突按目标封顶", () => {
  const t = configureRound(before, 2100, "countdown", 1, 0);
  assert.equal(t.focus.base, 1100);
  const stopped = toggleTimer(t, 22100);
  assert.equal(roundDisplay(stopped, 55100).display, "00:00:40");
  const running = toggleTimer(stopped, 42100);
  assert.equal(elapsed(running, 99100), 61100);
  const frozen = settle(running, 99100);
  assert.equal(frozen.focus.finishedAt, 82100);
  assert.equal(roundDisplay(frozen, 99100).status, "倒计时结束");
  assert.ok(validRound(frozen));
  assert.equal(conflicts([], running, 82100, 98000, 99100).length, 0);
  assert.equal(conflicts([], running, 81100, 98000, 99100)[0].ms, 1000);
  assert.deepEqual(paused(space(running), 99900).timer, frozen);
  assert.equal(configureRound(frozen, 99800, "open", 0, 0).focus, undefined);
  assert.throws(() => nextRound(frozen, 81100));
  assert.throws(() => configureRound(running, 41000, "pomodoro", 25, 5));
});
test("A04b 每一次结束都在本轮有效截止毫秒，双端恢复同一轮可自动合并", () => {
  const done = settle(round, 1111000),
    other = settle(round, 1100000);
  assert.deepEqual(done, other);
  const next = nextRound(done, 1123000);
  const result = reconcile(
    space(other),
    space(next),
    space(round),
    {},
    "copy",
    1160000,
  );
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(result.data.timer, next);
  const fork = reconcile(
    space(next),
    space(nextRound(other, 1125000)),
    space(round),
    {},
    "copy",
    1160000,
  );
  assert.ok(fork.conflicts.find((c) => c.key === "timer"));
  const log = {
    id: "session-" + before.begin + "-" + task.id,
    tid: task.id,
    time: before.begin,
    sec: 600,
    title: task.title,
    note: "",
    next: "",
    dir: "",
    more: true,
    spans: done.spans,
  };
  const ended = { ...space(null), logs: [log] };
  const resolved = reconcile(
    space(other),
    ended,
    space(round),
    {},
    "copy",
    1160000,
  );
  assert.equal(resolved.data.timer, null);
  assert.deepEqual(resolved.data.logs, [log]);
});
test("A04b 定时模式备份保持暂停，旧快照可读，旧服务禁止有损写入", async () => {
  const t = configureRound(pause(before, 5022), 6000, "pomodoro", 5, 1);
  const data = space(t);
  const restored = (await parseBackup(await backup(data))).data;
  assert.deepEqual(restored, data);
  assert.equal(restored.timer.start, 0);
  const old = { schema: 2, studySupported: true, planningSupported: true };
  assert.equal(incompatible(data, old), true);
  assert.equal(incompatible(data, { ...old, focusSupported: true }), false);
  assert.equal(incompatible(space(before), old), false);
  const legacy = { ...before };
  delete legacy.spans;
  assert.ok(
    validRound(settle(configureRound(legacy, 2000, "countdown", 1, 0), 100000)),
  );
});
test("A04b 仅提示的倒计时允许超时，暂停、恢复和备份保持有效时段", async () => {
  const timer = configureRound(before, 1000, "countdown", 1, 0, true);
  assert.equal(settle(timer, 91000), timer);
  assert.equal(elapsed(timer, 91000), 90000);
  assert.equal(roundDisplay(timer, 91000).display, "+00:00:30");
  assert.equal(roundDisplay(timer, 91000).fraction, 1);
  const stopped = pause(timer, 61000);
  assert.ok(validRound(stopped));
  assert.equal(stopped.focus.finishedAt, undefined);
  const again = toggleTimer(stopped, 71000);
  const late = pause(again, 101000);
  assert.ok(validRound(late));
  assert.equal(late.ms, 90000);
  assert.deepEqual(
    (await parseBackup(await backup(space(late)))).data.timer,
    late,
  );
  assert.equal(
    validRound({ ...late, focus: { ...late.focus, finishedAt: 101000 } }),
    false,
  );
});
test("A04b 非法轮次、总量、休息和完成时间不允许写入", () => {
  for (const patch of [
    { minutes: 1441 },
    { rest: 0 },
    { overtime: true },
    { mode: "countdown" },
    { round: 0 },
    { base: 1 },
    { minutes: 2.5 },
    { finishedAt: 601000 },
    { a: 1 },
  ]) {
    assert.throws(() =>
      checked(space({ ...round, focus: { ...round.focus, ...patch } })),
    );
  }
  const done = settle(round, 601000);
  assert.throws(() => checked(space({ ...done, focus: round.focus })));
  assert.throws(() =>
    checked(space({ ...done, focus: { ...done.focus, finishedAt: 601001 } })),
  );
  assert.throws(() => configureRound(before, 1000, "pomodoro", 1, 0));
  assert.throws(() => configureRound(before, 1000, "countdown", 0, 0));
});

import { signalPlan, dueSignal } from "../apps/client/src/focusSignals.ts";
test("A04c 专注和休息分别提示，重开、过期、暂停和换模式不补响", () => {
  const plan = signalPlan(round);
  assert.deepEqual(plan, { end: 601000, rest: 901000, overtime: false });
  assert.deepEqual(signalPlan(settle(round, 650000)), plan);
  assert.equal(dueSignal(plan, 600000, 601000).text, "专注结束，休息一下");
  assert.equal(dueSignal(plan, 601000, 602000), undefined);
  assert.equal(dueSignal(plan, 600000, 661000), undefined);
  assert.equal(
    dueSignal(plan, 600000, 904000).text,
    "休息结束，可以开始下一轮",
  );
  assert.equal(dueSignal(plan, 901000, 902000), undefined);
  const paused = pause(round, 21000);
  assert.ok(!signalPlan(paused).end);
  assert.equal(signalPlan(toggleTimer(paused, 28000)).end, 608000);
  const early = nextRound(settle(round, 602000), 651000);
  assert.equal(signalPlan(early).end, 1251000);
  for (const t of [null, before, configureRound(round, 3000, "open", 0, 0)])
    assert.deepEqual(signalPlan(t), { end: 0, rest: 0, overtime: false });
});
test("A04c 倒计时超时后暂停再继续不再次安排到点提示", () => {
  const t = configureRound(before, 1000, "countdown", 1, 0, true);
  assert.equal(
    dueSignal(signalPlan(t), 60000, 61000).text,
    "倒计时结束，仍在计时",
  );
  assert.equal(signalPlan(toggleTimer(pause(t, 71000), 81000)).end, 0);
});
