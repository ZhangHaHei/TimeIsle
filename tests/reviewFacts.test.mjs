import test from "node:test";
import assert from "node:assert/strict";
import { MONTH, WEEK } from "../apps/client/src/growth.ts";
import { make } from "../apps/client/src/model.ts";
import { reviewFacts } from "../apps/client/src/reviewFacts.ts";

const at = (local) => +new Date(local);
const scope = {
  now: at("2027-01-01T12:00:00"),
  period: 1,
  offset: 0,
  hour: 0,
  selected: "",
};
const snapshot = (changes) => ({
  items: [],
  logs: [],
  pools: [],
  dirs: [],
  timer: null,
  dark: false,
  ...changes,
});
const entry = (id, overrides = {}) => ({
  id,
  tid: id,
  title: id,
  dir: "钢琴",
  time: scope.now,
  sec: 60,
  note: "",
  next: "",
  more: false,
  ...overrides,
});
const todo = (id, overrides = {}) =>
  make("待办", id, { id, dir: "钢琴", ...overrides });

test("A08c 跨年自然周、上周对照、未保存活动计时不入账", () => {
  const data = snapshot({
    logs: [
      entry("上一周", { time: at("2026-12-27T23:59:00"), sec: 42, demo: true }),
      entry("本周开始", { time: at("2026-12-28T00:00:00"), sec: 30 }),
      entry("本周补记", { manual: true, dir: "", sec: 150 }),
      entry("下周", { time: at("2027-01-04T00:00:00"), sec: 600 }),
    ],
    items: [todo("进行中")],
    timer: {
      id: "进行中",
      begin: scope.now - 3600000,
      start: scope.now - 3600000,
      ms: 0,
    },
  });
  const week = reviewFacts(data, { ...scope, period: WEEK });
  assert.equal(week.unit, "周");
  assert.equal(week.label, "2026-12-28 至 2027-01-03");
  assert.equal(week.start, "2026-12-28");
  assert.equal(week.end, "2027-01-04");
  assert.equal(week.seconds, 180);
  assert.equal(week.previousSeconds, 42);
  assert.equal(week.count, 2);
  assert.equal(week.demo, true);
  assert.deepEqual(week.groups, [
    { dir: "未分类", seconds: 150, count: 1 },
    { dir: "钢琴", seconds: 30, count: 1 },
  ]);
  const uncategorized = reviewFacts(data, {
    ...scope,
    period: WEEK,
    selected: "未分类",
  });
  assert.equal(uncategorized.seconds, 150);
  assert.equal(uncategorized.previousSeconds, 0);
  assert.equal(uncategorized.demo, false);
  assert.equal(
    reviewFacts(data, { ...scope, period: WEEK, offset: -1 }).seconds,
    42,
  );
});

test("A08c 跨 4 点按有效区间分秒，次数只在开始日，旧数据不拆分", () => {
  const edge = at("2027-01-01T04:00:00");
  const data = snapshot({
    logs: [
      entry("分段", {
        time: edge - 30000,
        sec: 60,
        spans: [
          { start: edge - 30000, end: edge - 10000 },
          { start: edge + 10000, end: edge + 50000 },
        ],
      }),
      entry("旧版", { time: edge - 12000, sec: 120 }),
      entry("跨界取整", {
        time: edge - 800,
        sec: 1,
        spans: [{ start: edge - 800, end: edge + 700 }],
      }),
    ],
  });
  const today = reviewFacts(data, { ...scope, hour: 4 });
  assert.equal(today.seconds, 41);
  assert.equal(today.previousSeconds, 140);
  assert.equal(today.count, 0);
  assert.deepEqual(today.groups, [{ dir: "钢琴", seconds: 41, count: 0 }]);
  const yesterday = reviewFacts(data, { ...scope, hour: 4, now: edge - 1 });
  assert.equal(yesterday.label, "2026-12-31");
  assert.equal(yesterday.count, 3);
  assert.equal(yesterday.seconds, 140);
});

test("A08c 月报按闰月和选中日分别比较上月和前一天，完成日期与成果日期各自筛选", () => {
  const params = {
    ...scope,
    now: at("2024-04-01T02:00:00"),
    period: MONTH,
    offset: -1,
    hour: 4,
    selected: "钢琴",
  };
  const when = at("2024-03-01T03:59:59");
  const done = { done: true, completedAt: when };
  const data = snapshot({
    items: [
      todo("本次完成", done),
      todo("缺失日期", { done: true }),
      todo("重复", { ...done, repeat: true }),
      todo("其他方向", { ...done, dir: "读书" }),
      todo("新一天", { ...done, completedAt: when + 1000 }),
      todo("非待办", { ...done, kind: "愿望" }),
    ],
    logs: [
      entry("上月", { time: at("2024-02-01T03:59:00"), sec: 7 }),
      entry("前一天", { time: at("2024-02-28T09:00:00"), sec: 12 }),
      entry("当天", { time: at("2024-03-01T01:00:00"), sec: 50 }),
      entry("其他方向", {
        time: at("2024-03-01T01:00:00"),
        sec: 90,
        dir: "读书",
      }),
    ],
    growth: [
      {
        dir: "钢琴",
        next: "",
        outcomes: [
          { id: "a", day: "2024-02-01", text: "练习" },
          { id: "b", day: "2024-02-29", text: "演出" },
          { id: "c", day: "2024-03-01", text: "录音" },
        ],
      },
      {
        dir: "读书",
        next: "",
        outcomes: [{ id: "d", day: "2024-02-29", text: "摘录" }],
      },
    ],
  });
  const before = structuredClone(data);
  const month = reviewFacts(data, params);
  assert.equal(month.label, "2024-02");
  assert.equal(month.unit, "月");
  assert.equal(month.start, "2024-02-01");
  assert.equal(month.end, "2024-03-01");
  assert.equal(month.seconds, 62);
  assert.equal(month.previousSeconds, 7);
  assert.deepEqual(
    month.done.map((i) => i.id),
    ["本次完成"],
  );
  assert.deepEqual(
    month.outcomes.map((o) => o.id),
    ["b", "a"],
  );
  const day = reviewFacts(data, { ...params, day: "2024-02-29" });
  assert.equal(day.unit, "日");
  assert.equal(day.start, "2024-02-29");
  assert.equal(day.end, "2024-03-01");
  assert.equal(day.label, day.start);
  assert.equal(day.seconds, 50);
  assert.equal(day.previousSeconds, 12);
  assert.deepEqual(
    day.done.map((i) => i.id),
    ["本次完成"],
  );
  assert.deepEqual(day.outcomes, [
    { id: "b", day: "2024-02-29", text: "演出", dir: "钢琴" },
  ]);
  assert.deepEqual(data, before);
});

test("A08c 续做保留每项最新有效实践，不复活已完成、已跳过、已移除或被项目阻止的任务", () => {
  const eligible = ["a", "b", "c", "d"];
  const data = snapshot({
    items: [
      ...eligible.map((id) => todo(id)),
      todo("关闭"),
      todo("已完成", { done: true }),
      todo("跳过", { skipped: true }),
      todo("暂缓", { project: "p" }),
      make("项目", "暂停项目", { id: "p", paused: true }),
      todo("改方向"),
    ],
    logs: [
      ...[...eligible, "关闭", "已完成", "跳过", "暂缓", "缺失", "改方向"].map(
        (id, i) => entry(id, { more: true, savedAt: scope.now + i }),
      ),
      entry("再次", {
        tid: "a",
        time: scope.now - 3000,
        savedAt: scope.now + 50,
        more: true,
      }),
      entry("补记", { tid: "b", manual: true, time: scope.now + 5000 }),
      entry("后来完成", { tid: "关闭", time: at("2027-01-02T08:00:00") }),
      entry("其他方向的练习", {
        tid: "改方向",
        time: scope.now + 3000,
        dir: "读书",
        more: true,
      }),
    ],
  });
  const facts = reviewFacts(data, { ...scope, selected: "钢琴" });
  assert.deepEqual(
    facts.continuing.map((l) => l.id),
    ["再次", "d", "c", "b"],
  );
  assert.equal(facts.demo, false);
});

test("A08c 只含示例完成项也标注示例，空白日期无推断", () => {
  const data = snapshot({
    items: [todo("完成", { done: true, completedAt: scope.now, demo: true })],
  });
  assert.equal(reviewFacts(data, scope).demo, true);
  const prior = reviewFacts(data, { ...scope, offset: -1 });
  assert.deepEqual(prior, {
    label: "2026-12-31",
    start: "2026-12-31",
    end: "2027-01-01",
    unit: "日",
    seconds: 0,
    previousSeconds: 0,
    count: 0,
    groups: [],
    outcomes: [],
    continuing: [],
    done: [],
    demo: false,
  });
});
