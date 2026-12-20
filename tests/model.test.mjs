import test from "node:test";
import assert from "node:assert/strict";
import {
  make,
  draw,
  eligible,
  elapsed,
  pause,
  date,
  add,
  clock,
  seed,
} from "../apps/client/src/model.ts";
const task = (dir, min = 15, options = {}) =>
  make("待办", dir, { pool: "通勤", dir, min, ...options });
test("A01 A02 条件与不限时的边界", () => {
  const a = task("读书"),
    b = task("剪视频", 45);
  const items = [
    a,
    b,
    task("读书", 10, { done: true }),
    task("编程", 15, { pool: "周末" }),
    task("练习", 10, { energy: 3 }),
  ];
  assert.deepEqual(eligible(items, 30, "通勤", 2), [a]);
  assert.equal(eligible([b], 15, "通勤", 1).length, 0);
  assert.deepEqual(eligible(items, 0, "通勤", 1), [a, b]);
});
test("A03 先抽方向，轮内不重复", () => {
  const items = [task("读书"), task("读书"), task("钢琴")];
  assert.equal(draw(items, [], () => 0.55).dir, "钢琴");
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push(draw(items, ids, () => 0).id);
  assert.equal(new Set(ids).size, 3);
  assert.notEqual(draw(items, ids).id, ids.at(-1));
  assert.equal(draw([], []), undefined);
});
test("A04 暂停五分钟，刷新恢复，累计十八分钟", () => {
  const minute = 60000;
  const timer = { id: "piano", begin: 1, start: 1, ms: 0 };
  const held = JSON.parse(JSON.stringify(pause(timer, 1 + 10 * minute)));
  assert.equal(elapsed(held, 1 + 15 * minute), 10 * minute);
  const end = pause({ ...held, start: 1 + 15 * minute }, 1 + 23 * minute);
  assert.equal(end.ms, 1080000);
  assert.equal(clock(end.ms / 1000), "00:18:00");
});
test("日历跨年与闰日", () => {
  assert.equal(add("2026-12-31", 1), "2027-01-01");
  assert.equal(add("2024-03-01", -1), "2024-02-29");
});
test("示例引用与汇总一致", () => {
  const d = seed();
  assert.ok(
    d.logs.every(
      (l) => d.items.some((t) => t.id === l.tid) && date(l.time) === date(),
    ),
  );
  assert.equal(
    d.logs.reduce((n, l) => n + l.sec, 0),
    85 * 60,
  );
});
