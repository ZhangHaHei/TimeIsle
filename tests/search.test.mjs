import test from "node:test";
import assert from "node:assert/strict";
import { make, seed, date, add } from "../apps/client/src/model.ts";
import { findItems } from "../apps/client/src/library.ts";
import {
  buildIndex,
  searchIndex,
  lookup,
  initialFilters,
  excerpt,
} from "../apps/client/src/search.ts";
import {
  parseTags,
  validTags,
  tagList,
  termsOf,
  matches,
} from "../apps/client/src/tags.ts";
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
test("SEARCH-001 索引只复用同一对不可变数组，工作区切换和关联标签变化不串用", () => {
  const note = make("笔记", "本机条目", { id: "same", tags: ["旧标签"] });
  const log = { ...seed().logs[0], tid: note.id };
  const items = Object.freeze([note]);
  const logs = Object.freeze([log]);
  const cached = searchIndex(items, logs);
  assert.deepEqual(cached, buildIndex(items, logs));
  assert.notEqual(cached, buildIndex(items, logs));
  assert.notEqual(searchIndex(items.slice(), logs), cached);
  assert.notEqual(searchIndex(items, logs.slice()), cached);

  const changed = searchIndex(
    [{ ...note, title: "不同条目", tags: ["新标签"] }],
    logs,
  );
  assert.equal(changed[0].title, "不同条目");
  assert.deepEqual(changed[1].tags, ["新标签"]);
  const revised = searchIndex(items, [{ ...log, note: "修正历史" }]);
  assert.match(revised[1].body, /修正历史/);
  assert.equal(searchIndex(items, logs), cached);
  assert.equal(cached[0].record, note);
  assert.deepEqual(cached[1].tags, ["旧标签"]);
  assert.equal(cached[1].record, log);
});

test("SEARCH-001 附件正文只在显式传入的本次索引中可见，不复用扫描结果", () => {
  const items = [
      make("笔记", "附件", {
        id: "same",
        files: [{ name: "资料.txt", body: "QUJDRA==" }],
      }),
    ],
    logs = [];
  const plain = searchIndex(items, logs);
  const bodies = new Map();
  assert.notEqual(searchIndex(items, logs, bodies), plain);
  bodies.set("same", "仅本次的合成正文");
  const scan = searchIndex(items, logs, bodies);
  const query = (index) =>
    lookup(index, { ...initialFilters, query: "合成正文" }, [], date());
  assert.equal(query(scan).length, 1);
  assert.notEqual(searchIndex(items, logs, bodies), scan);
  bodies.set("same", "其他附件");
  assert.deepEqual(query(searchIndex(items, logs, bodies)), []);
  assert.deepEqual(query(searchIndex(items, logs)), []);
  assert.equal(searchIndex(items, logs), plain);
  assert.deepEqual(query(searchIndex(structuredClone(items), [])), []);
  assert.ok(!plain[0].text.includes("QUJDRA"));
});

// Independent reference for the original relevance / recency / day comparator.
function previousOrder(index, query, recent) {
  const words = termsOf(query);
  const whole = words.terms.join(" ");
  function score({ title }) {
    if (!whole) return 0;
    if (title === whole) return 3;
    if (title.includes(whole)) return 2;
    return words.terms.some((t) => title.includes(t)) ? 1 : 0;
  }
  const position = ({ key }) =>
    recent.includes(key) ? recent.indexOf(key) : Infinity;
  return index
    .filter((h) => matches(h.text, h.tags, words))
    .sort(
      (a, b) =>
        score(b) - score(a) ||
        position(a) - position(b) ||
        b.day.localeCompare(a.day),
    );
}

test("D03a SEARCH-001 4000 条索引与原多级排序一致，含同日、标签、重复最近访问和多词检索", () => {
  const today = "2026-12-31";
  const dirs = ["钢琴", "阅读", "木工", "剪视频", "代码"];
  const note = "状态与进展，每周留一点空白，下一次从这里继续。".repeat(12);
  const items = Array.from({ length: 1000 }, (_, i) =>
    make("笔记", i % 19 === 0 ? "钢琴练习" : dirs[i % 5] + "·学习记录 " + i, {
      id: "n" + i,
      created: add(today, -((i * 17) % 365)),
      dir: dirs[i % 5],
      note: (i % 3 === 0 ? "练习《合成曲》左手音阶" : "重看记录") + note,
      tags: i % 4 === 0 ? ["复盘", "个人"] : ["清单"],
      files:
        i < 500
          ? [
              {
                name: "学习资料-" + i + ".pdf",
                size: 1000,
                sha256: i.toString(16).padStart(64, "0"),
              },
            ]
          : undefined,
    }),
  );
  const logs = Array.from({ length: 3000 }, (_, i) => ({
    id: "r" + i,
    tid: "n" + (i % 1000),
    title: i % 7 === 0 ? "录制练习片段" : dirs[i % 5] + "·学完一节",
    dir: dirs[i % 5],
    time: +new Date(add(today, -((i * 37) % 365)) + "T12:00:00"),
    sec: 300 + i,
    note: i % 5 === 0 ? "复习音阶，下一轮继续练习左手" : "回顾记录，下一轮继续",
    next: i % 3 === 0 ? "打磨细节" : "",
    more: i % 9 === 0,
  }));
  const recent = [
    "l/r31",
    "i/n2",
    "i/n610",
    "l/r18",
    "l/r290",
    "i/n152",
    "l/r2956",
    "i/n868",
  ];
  const direct = buildIndex(items, logs);
  const cached = searchIndex(items, logs);
  const queries = [
    "",
    "继续",
    "钢琴练习",
    "练习 左手",
    "钢琴 练习",
    "#复盘",
    "#个人 复盘",
    "ＰＤＦ",
    "没有命中",
  ];
  const keys = (hits) => hits.map((h) => h.key);
  for (const query of queries) {
    const filter = { ...initialFilters, query };
    const visits = [recent[0], "i/absent", ...recent];
    const expected = keys(previousOrder(direct, query, visits));
    for (const index of [cached, direct]) {
      assert.deepEqual(
        keys(lookup(index, filter, visits, today)),
        expected,
        query,
      );
    }
  }
  const expected = keys(previousOrder(direct, "", []));
  const first = lookup(cached, initialFilters, [], today);
  first.pop();
  assert.deepEqual(keys(lookup(cached, initialFilters, [], today)), expected);
  assert.deepEqual(keys(cached), keys(direct));
  assert.equal(
    lookup(cached, { ...initialFilters, shortcut: "含附件" }, recent, today)
      .length,
    500,
  );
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
