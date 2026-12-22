import test from "node:test";
import assert from "node:assert/strict";
import { make, date, eligible, pause, seed } from "../apps/client/src/model.ts";
import {
  conflicts,
  recentPractice,
  resumeList,
  report,
  reportWindow,
  validSpans,
} from "../apps/client/src/practice.ts";
import { backup, parseBackup, checked } from "../apps/client/src/backup.ts";

const minute = 60000;
const start = +new Date("2026-04-30T20:00:00");
const task = make("待办", "采访", {
  min: 25,
  pool: "周末",
  dir: "视频",
  devices: ["手机", "耳机"],
  energy: 2,
});
const log = {
  id: "1",
  title: task.title,
  tid: task.id,
  dir: task.dir,
  time: start,
  sec: 1800,
  more: true,
  note: "",
  next: "继续",
  spans: [{ start, end: start + 30 * minute }],
};
test("凌晨的真实续点优先于当天上午的示例，完成后不复活示例", () => {
  const sample = { ...log, demo: true, id: "seed", time: start + 3600000 };
  for (const rows of [
    [sample, log],
    [log, sample],
  ]) {
    assert.equal(recentPractice(rows).get(log.tid), log);
  }
  const done = { ...log, more: false };
  assert.deepEqual(
    resumeList(recentPractice([sample, done]), [task], new Set()),
    [],
  );
  const other = { ...task, id: "other" };
  const older = { ...sample, tid: other.id };
  assert.deepEqual(
    resumeList(recentPractice([older, log]), [task, other], new Set()),
    [log, older],
  );
});

test("设备必须齐全，不限时仍检查精力和设备，空集只保留无需设备的任务", () => {
  const free = { ...task, id: "2", devices: undefined };
  const items = [task, free];
  assert.deepEqual(eligible(items, 25, "", 2, ["手机", "耳机"]), items);
  assert.deepEqual(eligible(items, 24, "", 3), []);
  assert.deepEqual(eligible(items, 0, "", 1), []);
  assert.deepEqual(eligible(items, 0, "", 3, ["手机"]), [free]);
  assert.deepEqual(eligible(items, 0, "", 3, []), [free]);
  assert.deepEqual(eligible(items, 0, "", 3), items);
});
test("T03 补记交集 15 分钟，边界相接有效，修正跳过自身，旧记录仅估算", () => {
  const check = (records, offset, skip) =>
    conflicts(
      records,
      null,
      start + offset * minute,
      start + (offset + 30) * minute,
      Date.now(),
      skip,
    );
  assert.equal(check([log], 15)[0].ms, 15 * minute);
  assert.deepEqual(check([log], 30), []);
  assert.deepEqual(check([log], 15, "1"), []);
  assert.ok(check([{ ...log, spans: undefined }], 15)[0].estimated);
});
test("A04 活动和已保存的计时都排除暂停时间，备份恢复保持区间", async () => {
  const t = pause(
    { id: task.id, begin: start, start, ms: 0, spans: [] },
    start + 10 * minute,
  );
  const resumed = { ...t, start: start + 15 * minute };
  const now = start + 23 * minute;
  const end = pause(resumed, now);
  assert.equal(end.ms, 1080000);
  assert.deepEqual(pause(end, now), end);
  assert.deepEqual(
    conflicts([], resumed, start + 10 * minute, start + 15 * minute, now),
    [],
  );
  assert.equal(conflicts([], resumed, start, now, now)[0].ms, end.ms);
  const saved = { ...log, sec: 1080, spans: end.spans, savedAt: now };
  assert.deepEqual(
    conflicts([saved], null, start + 10 * minute, start + 15 * minute, now),
    [],
  );
  const d = {
    ...seed(),
    dirs: [task.dir],
    pools: [task.pool],
    items: [task],
    logs: [saved],
    timer: end,
  };
  const { data } = await parseBackup(await backup(d));
  assert.deepEqual(data.items[0].devices, task.devices);
  assert.deepEqual(data.timer, end);
  assert.deepEqual(data.logs[0], saved);
  assert.throws(() => checked({ ...d, logs: [{ ...saved, sec: 1 }] }));
  assert.throws(() => checked({ ...d, items: [{ ...task, devices: ["网"] }] }));
  assert.throws(() =>
    checked({ ...d, timer: { ...end, start: start + minute } }),
  );
  assert.equal(
    validSpans(
      [
        { start, end: start + 2 },
        { start, end: start + 3 },
      ],
      start,
      5,
    ),
    false,
  );
});
test("T04 跨月拆分只计一次实践，凌晨四点换日、旧版与不足整秒边界", () => {
  const time = +new Date("2026-04-30T23:30:00");
  const l = {
    ...log,
    time,
    sec: 3600,
    spans: [{ start: time, end: time + 3600000 }],
  };
  const testDay = (s, hour = 0, record = l) => {
    const { from, to } = reportWindow(+new Date(s + "T12:00:00"), 1, hour);
    return report([record], from, to);
  };
  assert.equal(testDay("2026-04-30")[0].seconds, 1800);
  assert.equal(testDay("2026-05-01")[0].seconds, 1800);
  assert.equal(testDay("2026-05-01")[0].started, false);
  assert.equal(testDay("2026-04-30", 4)[0].seconds, 3600);
  assert.equal(
    testDay("2026-04-30", 0, { ...l, spans: undefined })[0].seconds,
    3600,
  );
  const cross = {
    ...l,
    time: time + 1800000 - 800,
    sec: 1,
    spans: [{ start: time + 1800000 - 800, end: time + 1800000 + 700 }],
  };
  assert.equal(
    testDay("2026-04-30", 0, cross)[0].seconds +
      testDay("2026-05-01", 0, cross)[0].seconds,
    1,
  );
});
test("T04 纽约夏令时切换日按实际的 23 与 25 小时统计", () => {
  const old = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const [s, hours] of [
      ["2026-03-08", 23],
      ["2026-11-01", 25],
    ]) {
      const { from, to } = reportWindow(+new Date(s + "T12:00:00"), 1);
      assert.equal(date(from), s);
      assert.equal(to - from, hours * 3600000);
    }
  } finally {
    if (old === undefined) delete process.env.TZ;
    else process.env.TZ = old;
  }
});
test("A05 续点按保存顺序去重，补记不干扰，删除后回退，完成和暂停项目不出现", () => {
  const last = {
    ...log,
    id: "2",
    time: start - 1,
    savedAt: start + 9000000,
    more: false,
  };
  const manual = { ...last, id: "3", time: start + 10000000, manual: true };
  const resume = (logs, t = task, blocked = new Set()) =>
    resumeList(recentPractice(logs), [t], blocked);
  assert.deepEqual(resume([log, last, manual]), []);
  assert.deepEqual(resume([manual, log]), [log]);
  assert.deepEqual(resume([log], { ...task, done: true }), []);
  assert.deepEqual(
    resume([log], { ...task, project: "p" }, new Set(["p"])),
    [],
  );
  const tasks = Array.from({ length: 5 }, (_, i) => ({
    ...task,
    id: String(i),
  }));
  const entries = tasks.map((t, i) => ({
    ...log,
    tid: t.id,
    savedAt: start + i,
  }));
  assert.deepEqual(
    resumeList(recentPractice(entries), tasks, new Set()).map((x) => x.tid),
    ["4", "3", "2"],
  );
});
