import test from "node:test";
import assert from "node:assert/strict";
import { make, eligible } from "../apps/client/src/model.ts";
import {
  parsePosition,
  positionText,
  studySuggestions,
  progressMatches,
  hasStudy,
} from "../apps/client/src/study.ts";
import { backup, parseBackup, checked } from "../apps/client/src/backup.ts";
import { reconcile, incompatible } from "../apps/client/src/sync.ts";
import {
  buildIndex,
  lookup,
  initialFilters,
} from "../apps/client/src/search.ts";
import { findItems } from "../apps/client/src/library.ts";
const ordinary = make("资料库", "水彩基础", {
  category: "绘画",
  tags: ["练习"],
  url: "https://example.org/paint",
});
const pos = parsePosition("page", "18", "120");
const mark = {
  id: "m",
  type: "question",
  at: 123,
  position: pos,
  text: "如何调色",
};
const copy = { id: "c", at: 123, text: "湿画法与干画法" };
const study = { dir: "读书", pool: "学习充电", min: 12, recommend: true };
const book = {
  ...ordinary,
  position: pos,
  study,
  studyMarks: [mark],
  readingCopies: [copy],
};
const space = (item) => ({
  items: [item],
  pools: ["学习充电"],
  dirs: ["读书"],
  timer: null,
  logs: [],
  dark: false,
});
test("I03b 位置的输入、时分秒换算、范围和未知总量", () => {
  assert.equal(positionText(pos), "第 18 页 / 120 页");
  assert.equal(positionText(parsePosition("chapter", "1", "")), "第 1 章");
  assert.equal(
    positionText(parsePosition("episode", "03", "24")),
    "第 3 集 / 24 集",
  );
  assert.equal(
    positionText(parsePosition("time", "60:01", "1:20:05")),
    "01:00:01 / 01:20:05",
  );
  assert.equal(parsePosition("time", "0:00", "").value, 0);
  for (const v of ["1:65", "2:99:59", "-30:00", "3", "", "99999:59:59"])
    assert.equal(parsePosition("time", v, ""), undefined);
  for (const v of ["12.5", "0", "-1", "1e2", "9", ""])
    assert.equal(parsePosition("page", v, "8"), undefined);
});
test("I03b 只推荐允许的入队资料，过滤已读、失效池、已有行动和不符合条件的候选", () => {
  const pool = ["学习充电"],
    dir = ["读书"];
  const pick = (items) => studySuggestions(items, pool, dir);
  assert.equal(
    pick([
      ordinary,
      { ...book, study: { ...study, recommend: false } },
      { ...book, archived: true },
      { ...book, done: true },
    ]).length,
    0,
  );
  const task = make("待办", "下一步", { source: book.id });
  assert.equal(pick([task, book]).length, 0);
  assert.equal(studySuggestions([book], [], dir).length, 0);
  assert.equal(studySuggestions([book], pool, []).length, 0);
  const choices = pick([book, { ...task, done: true }]);
  assert.equal(choices.length, 1);
  assert.equal(eligible([], 10, "", 1, undefined, choices).length, 0);
  assert.equal(eligible([], 15, "周末", 1, undefined, choices).length, 0);
  assert.equal(eligible([], 15, "", 1, undefined, choices)[0].kind, "资料库");
  assert.equal(eligible([book], 15, "", 1).length, 0);
  assert.equal(book.pool, "");
});
test("I03b 组合检索、位置和待解问题精确找到原资料", () => {
  const items = [book, make("笔记", "水彩")];
  assert.deepEqual(findItems(items, "湿画法 第 18 页 #练习"), [book]);
  assert.ok(progressMatches(book, "有待解问题"));
  assert.ok(
    !progressMatches(
      { ...book, studyMarks: [{ ...mark, type: "resolved" }] },
      "有待解问题",
    ),
  );
  for (const shortcut of ["学习队列", "待解问题"]) {
    const hits = lookup(
      buildIndex(items, []),
      { ...initialFilters, shortcut, query: "调色 干画法" },
      [],
      "2026-12-28",
    );
    assert.equal(hits.length, 1);
    assert.equal(hits[0].record, book);
  }
});
test("I03b 完整备份恢复、旧数据不变、脏字段与旧服务拦截", async () => {
  assert.ok(!hasStudy(ordinary));
  const base = space(book);
  assert.deepEqual((await parseBackup(await backup(base))).data, base);
  const old = { schema: 2, tagsSupported: true, planningSupported: true };
  assert.ok(!incompatible(space(ordinary), old));
  assert.ok(incompatible(base, old));
  assert.ok(!incompatible(base, { ...old, studySupported: true }));
  for (const patch of [
    { kind: "笔记" },
    { position: null },
    { position: { ...pos, value: 999 } },
    { position: { ...pos, unit: "unknown" } },
    { study: { ...study, min: 1.5 } },
    { study: { ...study, pool: "" } },
    { studyMarks: [mark, mark] },
    { studyMarks: [{ ...mark, type: "other" }] },
    { studyMarks: [{ ...mark, position: { ...pos, value: 0 } }] },
    { readingCopies: [{ ...copy, text: " " }] },
    { readingCopies: [{ ...copy, text: "字".repeat(100001) }] },
    { readingCopies: [{ ...copy, x: 1 }] },
  ])
    assert.throws(() => checked(space({ ...book, ...patch })));
});
test("I03b 离线标记和副本按编号合并，位置冲突保留双方新增内容", () => {
  const left = {
    ...book,
    position: { ...pos, value: 22 },
    studyMarks: [mark, { ...mark, id: "l", at: 300 }],
    readingCopies: [copy, { ...copy, id: "a", at: 300 }],
  };
  const right = {
    ...book,
    position: { ...pos, value: 23 },
    studyMarks: [mark, { ...mark, id: "r", at: 200 }],
    readingCopies: [copy, { ...copy, id: "b", at: 200 }],
  };
  const merge = (a, b, choices) =>
    reconcile(space(a), space(b), space(book), choices);
  const result = merge(left, right);
  assert.equal(result.conflicts.length, 1);
  const conflict = result.conflicts[0];
  assert.match(conflict.local, /第 22 页/);
  assert.match(conflict.remote, /第 23 页/);
  const picked = merge(left, right, { [conflict.key]: "remote" }).data.items[0];
  assert.equal(picked.position.value, 23);
  assert.deepEqual(
    picked.studyMarks.map((x) => x.id),
    ["l", "r", "m"],
  );
  assert.deepEqual(
    picked.readingCopies.map((x) => x.id),
    ["a", "b", "c"],
  );
  assert.equal(merge(left, { ...right, position: pos }).conflicts.length, 0);
  assert.equal(
    merge(
      { ...book, studyMarks: [] },
      { ...book, studyMarks: [{ ...mark, type: "resolved" }] },
    ).conflicts.length,
    1,
  );
});
