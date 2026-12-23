import test from "node:test";
import assert from "node:assert/strict";
import { make, seed, date } from "../apps/client/src/model.ts";
import { findItems } from "../apps/client/src/library.ts";
import {
  buildIndex,
  lookup,
  initialFilters,
  excerpt,
} from "../apps/client/src/search.ts";
import { parseTags, validTags, tagList } from "../apps/client/src/tags.ts";
import {
  checked,
  backup,
  parseBackup,
  checkpoint,
} from "../apps/client/src/backup.ts";
import { reconcile, syncOnce } from "../apps/client/src/sync.ts";
import { actionFor } from "../apps/client/src/inbox.ts";

test("SEARCH-001 标签规范化、去重、精确匹配和收件箱转行动", () => {
  const tags = parseTags(" ＃ＰＣＢ，pcb、钢琴  #钢琴 #手作");
  assert.deepEqual(tags, ["PCB", "钢琴", "手作"]);
  assert.ok(validTags(tags));
  for (const values of [
    [""],
    ["a b"],
    ["#abc"],
    ["pCb", "ＰＣＢ"],
    ["字".repeat(25)],
    Array.from({ length: 13 }, (_, i) => String(i)),
    null,
  ])
    assert.ok(!validTags(values));
  const a = make("收件箱", "今天", { tags }),
    b = make("笔记", "笔记", { tags: ["pcb", "钢琴课"] });
  assert.deepEqual(actionFor(a, "待办").tags, tags);
  assert.equal(tagList([a, b])[0].count, 2);
  assert.deepEqual(findItems([a, b], "#钢琴 #pcb 今天"), [a]);
  assert.deepEqual(findItems([a, b], "#钢"), []);
});

test("SEARCH-001 检索历史进展与关联任务当前标签，不改历史快照", () => {
  const d = seed(),
    l = d.logs.find((l) => l.next.includes("左手"));
  const task = d.items.find((i) => i.id === l.tid);
  task.tags = ["乐器", "晚上"];
  task.title = "换过名字";
  const old = structuredClone(l);
  const index = buildIndex(d.items, d.logs);
  function run(patch) {
    return lookup(index, { ...initialFilters, ...patch }, [], date(l.time)).map(
      (h) => h.record,
    );
  }
  assert.deepEqual(
    run({
      query: "右手 左手 #乐器",
      shortcut: "待续记录",
      kind: "时间记录",
      dir: "钢琴",
      period: 1,
      tags: ["晚上"],
    }),
    [l],
  );
  assert.deepEqual(run({ query: "换过名字", kind: "时间记录" }), []);
  assert.deepEqual(run({ query: "左手", tags: ["不存在"] }), []);
  assert.deepEqual(l, old);
  assert.equal(
    lookup(
      buildIndex([], d.logs),
      { ...initialFilters, query: "右手已顺" },
      [],
      date(),
    )[0].record,
    l,
  );
});
test("SEARCH-001 标题相关度、最近访问、时间范围、图片与筛选交集", () => {
  const note = make("笔记", "飞行", {
    created: "2026-12-23",
    note: "蓝".repeat(140) + " 线稿 data:image/png;base64,QUJDRA==",
  });
  const todo = make("待办", "改飞行速度", {
    date: "2026-12-23",
    created: "2026-12-17",
    dir: "Godot",
  });
  const book = make("资料库", "读取文档", {
    note: "飞行",
    created: "2026-12-16",
  });
  const index = buildIndex([note, todo, book], []);
  const run = (patch) =>
    lookup(
      index,
      { ...initialFilters, ...patch },
      ["i/" + book.id],
      "2026-12-23",
    ).map((h) => h.record);
  assert.deepEqual(run({}), [book, note, todo]);
  assert.deepEqual(run({ query: "飞行" }), [note, todo, book]);
  assert.deepEqual(run({ period: 7 }), [note, todo]);
  assert.deepEqual(
    run({ shortcut: "今天计划", state: "未完成", dir: "Godot" }),
    [todo],
  );
  assert.deepEqual(run({ shortcut: "未读资料" }), [book]);
  assert.deepEqual(run({ shortcut: "含图片" }), [note]);
  assert.deepEqual(run({ query: "QUJDRA" }), []);
  assert.match(excerpt(index[0].body, "线稿"), /线稿/);
});
test("I03 标签随 JSON 往返，字段合并保留正文，标签冲突交给用户", async () => {
  const d = seed(),
    id = d.items[0].id;
  const a = structuredClone(d),
    b = structuredClone(d);
  a.items[0].tags = ["复盘"];
  b.items[0].note = "新进展";
  const merged = reconcile(a, b, d);
  const value = merged.data.items.find((i) => i.id === id);
  assert.equal(value.note, "新进展");
  assert.deepEqual(value.tags, ["复盘"]);
  const parsed = await parseBackup(await backup(merged.data));
  assert.deepEqual(parsed.data.items.find((i) => i.id === id).tags, ["复盘"]);
  b.items[0].tags = ["冲突"];
  assert.equal(reconcile(a, b, d).conflicts.length, 1);
  b.items[0].tags = ["A", "a"];
  assert.throws(() => checked(b));
});
test("S01 旧服务未声明支持标签时不上传", async (t) => {
  const base = seed(),
    value = structuredClone(base);
  value.items[0].tags = ["练习"];
  const d = checkpoint(base, value, {
    base,
    space: "one",
    endpoint: "https://example.invalid",
    revision: 1,
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    calls.push(init.method);
    return Response.json(
      { space: "one", revision: 1, data: base },
      { headers: { "X-TimeIsle-Schema": "2" } },
    );
  });
  await assert.rejects(
    syncOnce(d, "test", new AbortController().signal),
    /阻止上传/,
  );
  assert.deepEqual(calls, ["GET"]);
});
