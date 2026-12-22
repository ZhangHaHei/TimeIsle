import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import {
  dailyBreakdown,
  periodWindow,
  monthProgress,
  distribution,
  clearSamples,
  WEEK,
  MONTH,
} from "../apps/client/src/growth.ts";
import { report } from "../apps/client/src/practice.ts";
import {
  backup,
  parseBackup,
  checked,
  checkpoint,
} from "../apps/client/src/backup.ts";
import { reconcile } from "../apps/client/src/sync.ts";
const now = +new Date("2027-01-01T12:00:00");
const start = +new Date("2026-12-31T23:30:00");
const crossing = {
  ...seed().logs[0],
  time: start,
  sec: 3600,
  spans: [{ start, end: start + 3600000 }],
};
const growth = {
  dir: "钢琴",
  target: 120,
  next: "左手",
  outcomes: [{ id: "a", day: "2026-12-31", text: "完成第一段" }],
};
test("A08 自然月以实际秒数计入，超额保留真实比例，未设置时隐藏", () => {
  assert.deepEqual(monthProgress([crossing], now, 120), {
    seconds: 1800,
    percent: 25,
  });
  assert.equal(monthProgress([crossing], now, 15).percent, 200);
  assert.equal(monthProgress([], now).percent, undefined);
  assert.equal(monthProgress([], now, 20).percent, 0);
});
test("自然周从周一开始，跨年闰月、四点日界线与滚动区间互相独立", () => {
  const week = periodWindow(now, WEEK);
  assert.equal(week.start, "2026-12-28");
  assert.equal(week.end, "2027-01-04");
  assert.equal(periodWindow(now, 7).start, "2026-12-26");
  assert.equal(periodWindow(now, MONTH, 0, -1).end, "2027-01-01");
  const feb = periodWindow(+new Date("2024-03-01T02:00:00"), MONTH, 4);
  assert.equal(feb.start, "2024-02-01");
  assert.equal(feb.end, "2024-03-01");
  const prev = periodWindow(now, MONTH, 0, -1),
    current = periodWindow(now, MONTH);
  const days = dailyBreakdown([crossing], week.start, week.end, 0);
  assert.equal(days.length, 7);
  assert.equal(
    days.reduce((sum, d) => sum + d.seconds, 0),
    3600,
  );
  assert.equal(days[3].seconds, 1800);
  assert.equal(days[4].seconds, 1800);
  const groups = distribution(report([crossing], current.from, current.to));
  assert.deepEqual(groups, [{ dir: crossing.dir, seconds: 1800, count: 0 }]);
  assert.equal(
    distribution(report([crossing], prev.from, prev.to))[0].count,
    1,
  );
  assert.deepEqual(distribution([]), []);
});
test("A10 只清示例，保留个人记录、正在使用的任务、上游项目和恢复点", () => {
  const d = seed(),
    active = d.items.find((t) => t.project);
  d.timer = { id: active.id, start: 0, ms: 0, begin: now };
  d.pools.push("私人");
  const own = make("待办", "练习", { pool: "私人" });
  d.items.push(own);
  d.logs.push({ ...d.logs[0], id: "own", demo: false });
  d.growth = [growth];
  const data = checked(clearSamples(d));
  assert.ok(data.items.some((i) => i.id === active.project));
  assert.ok(data.items.some((i) => i.id === active.id));
  assert.ok(data.items.some((i) => i.id === own.id));
  assert.ok(data.items.some((i) => i.id === d.logs[0].tid));
  assert.equal(data.logs.length, 1);
  assert.deepEqual(data.growth, d.growth);
  assert.deepEqual(data.pools, d.pools);
  assert.ok(!data.items.some((i) => i.demo));
  assert.deepEqual(clearSamples(data), data);
  assert.deepEqual(checkpoint(d, data).local.recovery, d);
});
test("方向成果备份与旧数据兼容，跨方向并行编辑合并，同方向冲突需选择", async () => {
  const d = seed(),
    a = { ...d, growth: [growth] },
    b = { ...d, growth: [{ ...growth, dir: "读书" }] };
  const { data } = await parseBackup(await backup(a));
  assert.deepEqual(data.growth, a.growth);
  assert.equal(checked(d).growth, undefined);
  assert.equal(reconcile(a, b, d).data.growth.length, 2);
  const other = { ...d, growth: [{ ...growth, target: 60 }] };
  assert.equal(reconcile(a, other, d).conflicts.length, 1);
  assert.equal(
    reconcile(a, other, d, { "growth/钢琴": "remote" }).data.growth[0].target,
    60,
  );
  for (const bad of [
    { target: -1 },
    { dir: "缺失" },
    { outcomes: [{ id: "b", day: "2026-02-30", text: "测试" }] },
  ]) {
    assert.throws(() => checked({ ...a, growth: [{ ...growth, ...bad }] }));
  }
});
