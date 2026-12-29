import test from "node:test";
import assert from "node:assert/strict";
import { make, add } from "../apps/client/src/model.ts";
import {
  candidates,
  defaults,
  discoverable,
  initialVisits,
  missingField,
  placeOptions,
  recommend,
  revisit,
  validPresets,
  validVisits,
} from "../apps/client/src/moment.ts";
import { recentPractice } from "../apps/client/src/practice.ts";

const today = "2026-12-29";
const now = +new Date(today + "T12:00:00");
const read = make("待办", "阅读", {
  min: 15,
  dir: "读书",
  pool: "通勤",
  devices: ["手机"],
  tags: ["地点-通勤", "地点-家里"],
});
const write = make("待办", "做笔记", { min: 5, dir: "读书", pool: "通勤" });
const play = make("待办", "弹琴", {
  min: 25,
  dir: "钢琴",
  pool: "休闲",
  energy: 3,
  tags: ["地点-排练室"],
});
const items = [read, write, play];
const scene = {
  ...defaults,
  pool: "通勤",
  dir: "读书",
  place: "通勤",
  available: ["手机"],
  minutes: 15,
  energy: 1,
};
const draw = (mode, seen = [], logs = []) =>
  recommend({ ...defaults, mode }, items, seen, logs, now, () => 0.55);

test("DRAW-002 场景条件取交集，缺设备和地点冲突时不放宽，未标地点的动作通用", () => {
  const pick = (patch = {}) =>
    candidates({ ...scene, ...patch }, items, [], new Map());
  assert.deepEqual(pick(), [read, write]);
  for (const x of [{ available: [] }, { place: "办公室" }, { minutes: 5 }])
    assert.deepEqual(pick(x), [write]);
  assert.deepEqual(
    pick({ dir: "钢琴", pool: "", minutes: 0, place: "排练室" }),
    [],
  );
  assert.deepEqual(
    pick({ dir: "钢琴", pool: "", minutes: 0, place: "排练室", energy: 3 }),
    [play],
  );
  assert.ok(placeOptions(items).includes("排练室"));
});
test("DRAW-002 续做使用最新实践，不受手工补记影响，已完成或不在池内的动作不会混入", () => {
  const log = { tid: read.id, sec: 1, time: now, more: true };
  const opts = (extra = []) =>
    candidates(
      { ...scene, mode: "续做" },
      items,
      [],
      recentPractice([log, ...extra]),
    );
  assert.deepEqual(
    opts([{ ...log, time: now + 1, manual: true, more: false }]),
    [read],
  );
  assert.deepEqual(opts([{ ...log, time: now + 1, more: false }]), []);
  assert.deepEqual(
    candidates(
      { ...scene, mode: "续做" },
      [
        { ...read, done: true },
        { ...read, pool: "" },
      ],
      [],
      recentPractice([log]),
    ),
    [],
  );
});
test("DRAW-002 学习建议继续遵守地点和显式允许规则", () => {
  const study = { ...read, kind: "资料库", study: { recommend: true } };
  assert.deepEqual(
    candidates(scene, [], [study, { ...study, study: undefined }], new Map()),
    [study],
  );
  assert.deepEqual(
    candidates({ ...scene, place: "户外" }, [], [study], new Map()),
    [],
  );
});
test("DRAW-002 按方向与纯随机的抽取单位不同，短任务优先，每轮去重并避免立即抽回上一项", () => {
  assert.equal(draw("按方向推荐").id, play.id);
  assert.equal(draw("纯随机").id, write.id);
  assert.equal(draw("短任务").id, write.id);
  for (const mode of ["按方向推荐", "纯随机", "短任务", "均衡"]) {
    let seen = [];
    for (let i = 0; i < items.length; i++) seen = draw(mode, seen).seen;
    assert.equal(new Set(seen).size, 3);
    const next = draw(mode, seen);
    assert.notEqual(next.id, seen.at(-1));
    assert.deepEqual(next.seen, [next.id]);
  }
  assert.equal(recommend(defaults, [], [], [], now), undefined);
});
test("DRAW-002 均衡沿用近 7 个自然日分段统计，以当时记录的方向为准", () => {
  const start = +new Date(add(today, -6) + "T00:00:00");
  const records = [
    {
      tid: read.id,
      dir: "钢琴",
      sec: 120,
      time: start - 60000,
      spans: [{ start: start - 60000, end: start + 60000 }],
    },
    { tid: play.id, dir: "读书", sec: 70, time: now - 70000 },
    { tid: play.id, dir: "钢琴", sec: 500, time: start - 900000 },
  ];
  const result = draw("均衡", [], records);
  assert.equal(result.id, play.id);
  assert.match(result.why, /1分/);
  assert.match(draw("均衡", [play.id], records).why, /读书|1分/);
  assert.notEqual(draw("均衡", [], [records[0]]).id, play.id);
});
test("DRAW-002 预设保留设备不限与空设备的区别，失效方向、任务池和损坏值可识别", () => {
  const preset = { ...scene, name: "通勤" };
  assert.ok(
    validPresets([
      preset,
      { ...defaults, name: "家里" },
      { ...scene, name: "散步", available: [] },
    ]),
  );
  for (const bad of [
    null,
    {},
    [preset, preset],
    [{ ...preset, minutes: -5 }],
    [{ ...preset, available: ["不存在"] }],
    [{ ...preset, mode: "其他" }],
  ])
    assert.equal(validPresets(bad), false);
  assert.match(missingField(scene, [], []), /任务池/);
  assert.match(missingField(scene, ["通勤"], []), /方向/);
  assert.equal(missingField(scene, ["通勤"], ["读书"]), "");
});
const ideas = Array.from({ length: 6 }, (_, idx) =>
  make("灵感", "想法" + idx, {
    created: add(today, idx - 4),
    archived: idx === 5,
  }),
);
test("DISCOVER-001 跨刷新每天最多三条，删掉或隐藏第三条不补第四条，主动浏览不限", () => {
  const first = revisit(ideas, initialVisits, today);
  assert.equal(revisit(ideas, first, today), first);
  const second = revisit(ideas, first, today, "next");
  const third = revisit(ideas, second, today, "next");
  assert.deepEqual(
    third.shown,
    ideas.slice(0, 3).map((i) => i.id),
  );
  const hidden = revisit(ideas, third, today, "hide");
  assert.ok(validVisits(hidden));
  assert.equal(revisit(ideas.slice(3), hidden, today), hidden);
  assert.equal(revisit(ideas, hidden, today, "next"), hidden);
  assert.deepEqual(discoverable(ideas, hidden, today), [
    ideas[0],
    ideas[1],
    ideas[3],
    ideas[4],
  ]);
  assert.ok(!validVisits({ ...third, shown: ideas.map((i) => i.id) }));
  assert.ok(!validVisits({ ...third, later: [null] }));
});
test("DISCOVER-001 明天再看优先回访，关闭不消耗条数，永久隐藏及归档不再推荐", () => {
  const next = add(today, 1);
  const first = revisit(ideas, initialVisits, today);
  const later = revisit(ideas, first, today, "later");
  const hidden = revisit(ideas, later, today, "hide");
  const off = { ...hidden, off: true };
  assert.equal(revisit(ideas, off, next), off);
  const morning = revisit(ideas, hidden, next);
  assert.deepEqual(morning.shown, [ideas[0].id]);
  assert.deepEqual(morning.later, []);
  assert.ok(!discoverable(ideas, morning, next).includes(ideas[1]));
  assert.ok(!discoverable(ideas, morning, next).includes(ideas[5]));
  assert.deepEqual(revisit(ideas.slice(4), initialVisits, today).shown, []);
});
