import { keepCandidates } from "../apps/client/src/competingSessions.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { seed, make } from "../apps/client/src/model.ts";
import {
  bindOriginal,
  hashBytes,
  useOriginalStore,
} from "../apps/client/src/files.ts";
import {
  parseBackup,
  restoreCheckpoint,
  backup,
  checkpoint,
  checked,
  paused,
} from "../apps/client/src/backup.ts";
import {
  syncOnce,
  exchange,
  anchor,
  reconcile,
  endpointOf,
} from "../apps/client/src/sync.ts";

test("备份校验、暂停与恢复点隔离", async () => {
  const d = seed();
  d.timer = { id: d.items[0].id, begin: 100, start: 200, ms: 300 };
  assert.equal(paused(d, 1200).timer.ms, 1300);
  const next = checkpoint(d, d, {
    endpoint: "https://private.example",
    space: "test",
    revision: 1,
    base: d,
  });
  const raw = await backup(next);
  assert.ok(!raw.includes("private.example") && !raw.includes("recovery"));
  const copy = (await parseBackup(raw)).data;
  assert.equal(copy.timer.start, 0);
  assert.equal(d.timer.start, 200);
  await assert.rejects(parseBackup(raw.replace("钢琴", "管弦")), /校验失败/);
  await assert.rejects(parseBackup("{"));
  await assert.rejects(
    parseBackup(JSON.stringify({ ...d, logs: [d.logs[0], d.logs[0]] })),
    /重复/,
  );
  await assert.rejects(
    parseBackup(JSON.stringify({ ...d, timer: { ...d.timer, id: "missing" } })),
  );
  assert.throws(() => checked({ ...d, local: {} }));
  assert.equal(checkpoint(next, seed()).local.recovery.local, undefined);
});

test("D04b 恢复前核验目标和新回退点，缺件或损坏不改工作区，备份原件可修复同一文件", async (t) => {
  const content = new Blob(["same original"]);
  const ref = {
    name: "原文.md",
    size: content.size,
    sha256: await hashBytes(await content.arrayBuffer()),
  };
  const before = seed();
  before.items[0].files = [ref];
  const device = checkpoint(before, before, {
    endpoint: "https://private.example",
    space: "test",
    revision: 1,
    base: before,
  });
  const base = structuredClone(device);
  const empty = seed();
  t.after(() => useOriginalStore(undefined));
  useOriginalStore(async () => undefined);
  await assert.rejects(restoreCheckpoint(device, empty), /缺少附件原件/);
  await assert.rejects(restoreCheckpoint(empty, before), /缺少附件原件/);
  useOriginalStore(async () => new Blob(["fake original"]));
  await assert.rejects(restoreCheckpoint(device, empty), /原件校验失败/);
  assert.deepEqual(device, base);
  const remote = {
    ...device,
    cache: { onDemand: true, remote: { [ref.sha256]: 1 } },
  };
  await assert.rejects(restoreCheckpoint(remote, empty), /取回所有原件/);
  const fix = structuredClone(before);
  await bindOriginal(fix.items[0].files, content);
  const progress = [];
  const restored = await restoreCheckpoint(remote, fix, (s) =>
    progress.push(s),
  );
  assert.equal(progress.length, 1);
  assert.deepEqual(restored.cache.remote, {});
  assert.equal(restored.local.sync, undefined);
  assert.deepEqual(restored.local.recovery, before);
  assert.deepEqual(device, base);
});

test("D04b 独立核验结束后才保存计时的回退进度", async (t) => {
  const start = Date.now();
  const current = seed();
  current.timer = {
    id: current.items[0].id,
    begin: start - 1000,
    start: start - 1000,
    ms: 0,
  };
  const blob = new Blob(["文档"]);
  current.items[0].files = [
    {
      name: "材料.txt",
      size: blob.size,
      sha256: await hashBytes(await blob.arrayBuffer()),
    },
  ];
  t.after(() => useOriginalStore(undefined));
  let now = start;
  t.mock.method(Date, "now", () => now);
  useOriginalStore(async () => {
    now += 5000;
    return blob;
  });
  const next = await restoreCheckpoint(current, seed());
  assert.equal(next.local.savedAt, start + 5000);
  assert.equal(next.local.recovery.timer.ms, 6000);
  assert.equal(next.local.recovery.timer.start, 0);
  assert.equal(current.timer.start, start - 1000);
});

test("D02 旧版 V2 两次导入与非法日期", async () => {
  const old = {
    extra: [],
    pools: [{ id: "p", name: "下班放松" }],
    tasks: [
      { id: "a", name: "慢练两小节", c: 3, min: 20, pool: "p", repeat: true },
    ],
    logs: [
      {
        id: "l",
        tid: "a",
        name: "慢练两小节",
        c: 3,
        date: "2026-12-18",
        time: "20:00",
        sec: 1080,
        more: true,
        note: "右手已顺",
      },
    ],
    timer: null,
    goals: { 3: { goal: "双手合练", min: 120 } },
  };
  const load = async () => (await parseBackup(JSON.stringify(old))).data;
  const d = await load();
  const { data, conflicts } = reconcile(d, await load());
  assert.equal(conflicts.length, 0);
  assert.equal(data.items.length, 2);
  assert.equal(data.logs.length, 1);
  assert.equal(data.logs[0].sec, 1080);
  assert.equal(data.logs[0].tid, data.items[0].id);
  assert.equal(data.logs[0].dir, "钢琴");
  assert.match(data.items[1].note, /120/);
  assert.deepEqual(data.growth, [
    { dir: "钢琴", target: 120, next: "", outcomes: [] },
  ]);
  old.logs[0].date = "2026-02-29";
  await assert.rejects(load(), /日期/);
});

test("D03 千篇笔记、五百图片和三千实践往返", async () => {
  const d = seed();
  const items = Array.from({ length: 1000 }, (_, i) =>
    make("笔记", "笔记" + i, {
      image: i < 500 ? "data:image/png;base64,AAAA" : undefined,
    }),
  );
  const logs = Array.from({ length: 3000 }, (_, i) => ({
    ...d.logs[0],
    id: "l" + i,
  }));
  const source = { ...d, items: [...d.items, ...items], logs };
  assert.deepEqual(
    (await parseBackup(await backup(source))).data,
    JSON.parse(JSON.stringify(source)),
  );
});

test("S01 S02 多设备新增、同时修改与删除", () => {
  const base = seed(),
    id = base.items[0].id;
  const a = {
    ...base,
    items: [...base.items.slice(1), make("笔记", "本机新增")],
  };
  const b = {
    ...base,
    items: [
      { ...base.items[0], title: "另一端修改" },
      ...base.items.slice(1),
      make("笔记", "远端新增"),
    ],
  };
  const { data, conflicts } = reconcile(a, b, base, {
    ["items/" + id]: "remote",
  });
  assert.equal(conflicts.length, 1);
  assert.equal(data.items.length, base.items.length + 2);
  assert.ok(data.items.find((x) => x.title === "另一端修改"));
  assert.equal(
    reconcile(a, base, base).data.items.some((i) => i.id === id),
    false,
  );
  assert.equal(
    reconcile(base, a, base).data.items.some((i) => i.id === id),
    false,
  );
});

test("S03 同一会话重复结束只保留一条记录", () => {
  const d = seed();
  const timer = { id: d.items[0].id, begin: 123, start: 0, ms: 3000000 };
  const record = {
    ...d.logs[0],
    time: 123,
    sec: 3000,
    id: "session-123-" + timer.id,
  };
  const a = { ...d, logs: [record] },
    b = { ...d, logs: [{ ...record, note: "手机结束" }] };
  const { data, conflicts, candidates } = reconcile(a, b, {
    ...d,
    logs: [],
    timer,
  });
  assert.equal(candidates[0].note, "手机结束");
  assert.equal(conflicts[0].sameRecord, true);
  assert.equal(conflicts.length, 1);
  assert.equal(data.logs.length, 1);
  assert.equal(data.logs[0].sec, 3000);
  assert.equal(data.timer, null);
});

test("不同账号、服务器和回退版本不能共用同步基线", () => {
  const d = seed(),
    endpoint = endpointOf("https://sync.example/"),
    head = { space: "A", revision: 5, data: d };
  const saved = checkpoint(d, d, {
    endpoint,
    space: "A",
    revision: 4,
    base: d,
  });
  assert.ok(anchor(saved, endpoint, head));
  assert.ok(!anchor(saved, endpoint, { ...head, space: "B" }));
  assert.ok(!anchor(saved, "https://other.example", head));
  assert.ok(!anchor(saved, endpoint, { ...head, revision: 3 }));
  for (const url of [
    "http://192.168.0.1",
    "https://example.org/path",
    "https://x:y@host",
    "file:///tmp/a",
  ])
    assert.throws(() => endpointOf(url));
});

test("自动同步只查版本，冲突、版本回退、空间不符时禁止提交", async (t) => {
  const base = seed();
  const point = {
    endpoint: "https://sync.example.com",
    space: "one",
    revision: 3,
    base,
  };
  const local = checkpoint(base, structuredClone(base), point);
  const controller = new AbortController();
  const run = () => syncOnce(local, "test", controller.signal);
  const calls = [];
  let reply = { space: "one", revision: 3 };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([url, options.method]);
    return Response.json(reply);
  });
  assert.equal(await run(), local);
  assert.deepEqual(calls, [
    [point.endpoint + "/api/v1/workspace/revision", "GET"],
  ]);
  reply.revision = 2;
  await assert.rejects(run, /版本回退/);
  reply = { space: "two", revision: 9 };
  await assert.rejects(run, /空间不符/);
  local.items[0].title = "本机修改";
  const data = structuredClone(base);
  data.items[0].title = "远端修改";
  reply = { space: "one", revision: 4, data };
  await assert.rejects(run, /冲突/);
  assert.ok(calls.every(([, method]) => method === "GET"));
  assert.equal(local.items[0].title, "本机修改");
});

test("首次合并 95df6d7 的无标记示例与新版，85 分钟不翻倍", () => {
  const a = seed(),
    b = seed();
  for (const i of a.items) {
    delete i.demo;
    delete i.completedAt;
  }
  for (const l of a.logs) delete l.demo;
  b.items.push(make("收件箱", "电脑用户新增"));
  const baseline = structuredClone(a);
  const { data, conflicts, sampleCount } = reconcile(a, b);
  assert.equal(conflicts.length, 0);
  assert.equal(sampleCount, 23);
  assert.equal(data.items.length, 21);
  assert.equal(data.logs.length, 3);
  assert.equal(
    data.logs.reduce((s, l) => s + l.sec, 0),
    5100,
  );
  assert.deepEqual(a, baseline);
  assert.deepEqual(reconcile(data, b).data, data);
});

test("只对齐默认示例，保留同名记录、修改、引用、活动计时与独立历史", () => {
  const a = seed(),
    b = seed();
  const [song, gameTask] = a.items;
  a.items.push(
    make("待办", song.title, {
      links: [song.id],
      source: song.id,
      project: gameTask.project,
    }),
  );
  a.timer = { id: song.id, begin: 1000, start: 0, ms: 0 };
  a.logs.push({ ...a.logs[0], id: "manual", demo: false, manual: true });
  a.items.at(-2).note = "个人修改";
  const { data } = reconcile(a, b);
  checked(data);
  const personal = data.items.find((i) => i.source);
  assert.equal(personal.source, b.items[0].id);
  assert.deepEqual(personal.links, [b.items[0].id]);
  assert.equal(personal.project, b.items[1].project);
  assert.equal(data.timer.id, b.items[0].id);
  assert.equal(data.logs.length, 4);
  assert.equal(data.logs.find((l) => l.id === "manual").tid, b.items[0].id);
  assert.equal(data.items.filter((i) => i.title === song.title).length, 2);
  assert.ok(data.items.some((i) => i.note === "个人修改"));
  const linked = reconcile(a, b, { ...a, items: [], logs: [], timer: null });
  assert.equal(linked.sampleCount, 0);
});

test("零散的老数据和曾修改的投入不能仅凭标题折叠", () => {
  const a = seed(),
    b = seed();
  a.logs[0].note = "自己记录";
  assert.equal(reconcile(a, b).data.logs.length, 4);
  const personal = {
    ...a,
    items: [{ ...a.items[0], demo: undefined }],
    logs: [],
  };
  assert.equal(reconcile(personal, b).data.items.length, 21);
});

test("S03 同一专注在另一端已结束，离线暂停不能复活它或阻止下一次开始", () => {
  const seedData = seed();
  const id = seedData.items.find((x) => x.kind === "待办").id;
  const running = { id, begin: 100, start: 100, ms: 0 };
  const base = { ...seedData, logs: [], timer: running };
  const local = { ...base, timer: { ...running, start: 0, ms: 1000 } };
  const log = {
    ...seedData.logs[0],
    time: 100,
    tid: id,
    id: "session-100-" + id,
    manual: false,
    sec: 2,
  };
  const remote = { ...base, logs: [log], timer: null };
  for (const [a, b] of [
    [local, remote],
    [remote, local],
  ]) {
    const result = reconcile(a, b, base);
    assert.deepEqual(result.conflicts, []);
    assert.deepEqual(result.data.logs, [log]);
    assert.equal(result.data.timer, null);
  }
  const next = { ...running, begin: 5000, start: 5000 };
  const renewed = reconcile(local, { ...remote, timer: next }, base);
  assert.deepEqual(renewed.data.timer, next);
  assert.equal(renewed.conflicts.length, 0);
  const manual = { ...base, logs: [{ ...log, manual: true, id: "manual" }] };
  assert.deepEqual(reconcile(local, manual, base).data.timer, local.timer);
  const other = { ...next, begin: 6500, start: 6500 };
  assert.ok(
    reconcile(
      { ...base, timer: other },
      { ...base, timer: next },
      base,
    ).conflicts.some((x) => x.key === "timer"),
  );
});

test("S03 不同设备并发计时先暂停同步，按预览冻结落选计时且本机保留", async (t) => {
  const base = { ...seed(), logs: [] };
  const [a, b] = base.items.filter((i) => i.kind === "待办");
  const left = {
    ...base,
    timer: { id: a.id, begin: 1000, start: 1000, ms: 0, spans: [] },
  };
  const right = {
    ...base,
    timer: { id: b.id, begin: 2000, start: 2000, ms: 0, spans: [] },
  };
  const local = checkpoint(base, left, {
    endpoint: "https://sync.example.com",
    space: "A",
    revision: 1,
    base,
  });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(options.method);
    return Response.json({ space: "A", revision: 2, data: right });
  });
  await assert.rejects(
    syncOnce(local, "a", new AbortController().signal),
    /计时或投入时间冲突/,
  );
  assert.deepEqual(calls, ["GET"]);
  for (const timer of ["local", "remote"]) {
    const result = reconcile(left, right, base, { timer }, "test", 6000);
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].key, "timer");
    assert.deepEqual(
      result.data.timer,
      timer === "local" ? left.timer : right.timer,
    );
    assert.equal(result.data.logs.length, 0);
    const next = keepCandidates(
      checkpoint(local, checked(result.data)),
      result.candidates,
    );
    assert.equal(next.trash.length, 1);
    assert.equal(next.trash[0].log.sec, timer === "local" ? 4 : 5);
    assert.ok(!JSON.stringify(next.local.recovery).includes("trash"));
  }
});

test("S03 不同设备离线结束只隔离交集，暂停空档及相邻区间保留", () => {
  const base = { ...seed(), logs: [] };
  const log = (id, time, sec) => ({
    ...seed().logs[0],
    id,
    time,
    sec,
    demo: false,
  });
  const a = {
    ...log("left", 1000, 3),
    spans: [
      { start: 1000, end: 2000 },
      { start: 4000, end: 6000 },
    ],
  };
  const b = log("right", 5000, 2);
  const free = log("gap", 2000, 2);
  const left = { ...base, logs: [a] },
    right = { ...base, logs: [b, free] };
  assert.equal(
    reconcile(left, { ...right, logs: [free] }, base).conflicts.length,
    0,
  );
  for (const pick of ["local", "remote"]) {
    const result = reconcile(left, right, base, { overlappingLogs: pick });
    assert.equal(result.conflicts[0].key, "overlappingLogs");
    assert.ok(result.data.logs.includes(free));
    assert.equal(result.data.logs.length, 2);
    const local = checkpoint(base, left, {
      endpoint: "https://sync.example.com",
      space: "A",
      revision: 1,
      base,
    });
    const next = keepCandidates(
      checkpoint(local, checked(result.data), {
        ...local.local.sync,
        revision: 2,
        base: result.data,
      }),
      result.candidates,
    );
    assert.equal(next.trash.length, 1);
    assert.deepEqual(next.trash[0].log, pick === "local" ? b : a);
  }
});

test("S03 一端新计时另一端新记录重叠时不静默双算", () => {
  const base = { ...seed(), logs: [] };
  const left = {
    ...base,
    timer: { id: base.items[0].id, begin: 1000, start: 1000, ms: 0 },
  };
  const right = {
    ...base,
    logs: [{ ...seed().logs[0], time: 1500, sec: 2, demo: false, id: "saved" }],
  };

  const result = reconcile(
    left,
    right,
    base,
    { timer: "remote" },
    "test",
    5000,
  );
  assert.equal(result.conflicts[0].key, "timer");
  assert.equal(result.data.timer, null);
  assert.equal(result.data.logs.length, 1);
  assert.equal(result.candidates[0].sec, 4);
});

function historicalLog(id, second, length = 5) {
  const time = second * 1000;
  return {
    id,
    title: "旧记录 " + id,
    tid: "task-" + id,
    dir: "方向",
    time,
    sec: length,
    spans: [{ start: time, end: time + length * 1000 }],
    more: false,
    next: "",
    note: "原文 " + id,
  };
}

test("S03 改时与异端新增重叠，选新增侧恢复旧时间，改动仅留本机", async (t) => {
  const old = historicalLog("a", 10),
    moved = { ...historicalLog("a", 30), note: "改动" },
    added = historicalLog("b", 31);
  const base = { ...seed(), logs: [old] };
  const point = {
    endpoint: "https://sync.example.com",
    space: "A",
    revision: 1,
    base,
  };
  const local = checkpoint(base, { ...base, logs: [moved] }, point);
  const remote = { ...base, logs: [added, old] };
  const methods = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    methods.push(options.method);
    return Response.json({ space: "A", revision: 2, data: remote });
  });
  await assert.rejects(
    syncOnce(local, "a", new AbortController().signal),
    /冲突/,
  );
  assert.deepEqual(methods, ["GET"]);
  for (const [left, right, choice] of [
    [local, remote, "remote"],
    [remote, local, "local"],
  ]) {
    const plan = reconcile(left, right, base, { overlappingLogs: choice });
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].historical, true);
    assert.deepEqual(plan.data.logs, [added, old]);
    assert.deepEqual(plan.candidates, [moved]);
    const next = keepCandidates(
      checkpoint(local, checked(plan.data), {
        ...point,
        revision: 3,
        base: plan.data,
      }),
      plan.candidates,
    );
    assert.deepEqual(
      next.trash.map((e) => e.log),
      [moved],
    );
    assert.ok(!("trash" in next.local.sync.base));
  }
  const other = reconcile(local, remote, base, { overlappingLogs: "local" });
  assert.deepEqual(other.data.logs, [moved]);
  assert.deepEqual(other.candidates, [added]);
});

test("S03 两端分别改时，退回旧位置要纳入关联移位，其他调整不回退", () => {
  const a = historicalLog("a", 10),
    b = historicalLog("b", 30),
    c = historicalLog("c", 50),
    d = historicalLog("d", 60);
  const base = { ...seed(), logs: [a, b, c, d] };
  const x = historicalLog("a", 100),
    y = historicalLog("b", 102),
    z = historicalLog("c", 30),
    unrelated = historicalLog("d", 80);
  const local = { ...base, logs: [x, b, c, d] },
    remote = { ...base, logs: [a, y, z, unrelated] };
  const chosen = reconcile(local, remote, base, { overlappingLogs: "local" });
  assert.deepEqual(chosen.data.logs, [x, unrelated, c, b]);
  assert.deepEqual(chosen.candidates, [y, z]);
  assert.match(chosen.conflicts[0].remote, /旧记录 c/);
  assert.doesNotMatch(chosen.conflicts[0].remote, /旧记录 d/);
  const alternate = reconcile(local, remote, base, {
    overlappingLogs: "remote",
  });
  assert.deepEqual(alternate.data.logs, [y, unrelated, z, a]);
  assert.deepEqual(alternate.candidates, [x]);
});

test("S03 保留同端已有重叠、基线交集与分段空档，不因改备注触发时间冲突", () => {
  const a = historicalLog("a", 10),
    b = historicalLog("b", 11),
    base = { ...seed(), logs: [a, b] };
  const changed = { ...a, note: "仅改备注" },
    shortened = historicalLog("b", 12, 4);
  const local = { ...base, logs: [changed, b] },
    remote = { ...base, logs: [a, shortened] };
  assert.deepEqual(reconcile(local, remote, base).conflicts, []);
  const oneSide = { ...base, logs: [a, b, historicalLog("c", 13)] };
  assert.deepEqual(reconcile(local, oneSide, base).conflicts, []);
  const multi = {
    ...a,
    sec: 10,
    spans: [...a.spans, { start: 30000, end: 35000 }],
  };
  assert.deepEqual(
    reconcile(
      { ...base, logs: [multi, b] },
      { ...base, logs: [a, historicalLog("b", 15, 15)] },
      base,
    ).conflicts,
    [],
  );
  const conflict = reconcile(
    { ...base, logs: [multi, b] },
    { ...base, logs: [a, historicalLog("b", 15, 16)] },
    base,
  );
  assert.equal(conflict.conflicts[0].historical, true);
});

test("S03 已改时与另一端活动计时只保留选中的记录版本，未选计时进入回收站", () => {
  const original = historicalLog("one", 1),
    changed = historicalLog("one", 50),
    base = { ...seed(), logs: [original] };
  const local = { ...base, logs: [changed] },
    remote = {
      ...base,
      timer: {
        id: base.items[0].id,
        start: 50000,
        begin: 50000,
        ms: 0,
        spans: [],
      },
    };
  const plan = reconcile(local, remote, base, { timer: "remote" }, "x", 55000);
  assert.deepEqual(plan.data.logs, [original]);
  assert.deepEqual(plan.data.timer, remote.timer);
  assert.deepEqual(plan.candidates, [changed]);
  const other = reconcile(local, remote, base, { timer: "local" }, "x", 55000);
  assert.deepEqual(other.data.logs, [changed]);
  assert.equal(other.data.timer, null);
  assert.equal(other.candidates[0].sec, 5);
});

test("S03 选边不能复活此前删除且无改动的历史记录", () => {
  const old = historicalLog("deleted", 10),
    prior = historicalLog("prior", 30);
  const base = { ...seed(), logs: [old, prior] };
  const moved = historicalLog("prior", 12, 10),
    added = historicalLog("added", 20);
  const local = { ...base, logs: [moved] },
    remote = { ...base, logs: [old, prior, added] };
  const plan = reconcile(local, remote, base, { overlappingLogs: "remote" });
  assert.equal(plan.conflicts.length, 1);
  assert.deepEqual(plan.data.logs, [prior, added]);
  assert.deepEqual(plan.candidates, [moved]);
  assert.doesNotMatch(plan.conflicts[0].remote, /deleted/);
});

test("S04h 同空间已核对的版本支持编号引用，旧服务保留全量上传，回执仍按原文核对", async (t) => {
  const base = seed();
  base.items.push(
    make("笔记", "固定原文", { note: "不重复上传".repeat(14000) }),
  );
  const endpoint = "https://example.org",
    point = { endpoint, space: "one", revision: 7, base };
  const updated = structuredClone(base);
  updated.items[0].title = "更改一条任务";
  updated.items.splice(1, 1);
  updated.items.push(make("笔记", "本次新增"));
  updated.logs.reverse();
  const local = checkpoint(base, updated, point);
  let support = false,
    mismatch = false;
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_, opts) => {
    const put = opts.method === "PUT";
    if (put) bodies.push(opts.body);
    const headers = {
      "X-TimeIsle-Schema": "2",
      "X-TimeIsle-Planning": "1",
      "X-TimeIsle-Tags": "1",
      ...(support ? { "X-TimeIsle-Records": "1" } : {}),
    };
    return Response.json(
      {
        space: "one",
        revision: put ? 8 : 7,
        data: put && !mismatch ? updated : base,
      },
      { headers },
    );
  });
  const run = () => syncOnce(local, "token", new AbortController().signal);
  await run();
  assert.deepEqual(
    JSON.parse(bodies[0]).data,
    JSON.parse(JSON.stringify(updated)),
  );
  support = true;
  const saved = await run();
  const reduced = JSON.parse(bodies[1]);
  assert.equal(reduced.records, "id-v1");
  assert.equal(reduced.data.items[0].title, updated.items[0].title);
  assert.equal(reduced.data.items.at(-2), base.items.at(-1).id);
  assert.deepEqual(
    reduced.data.logs,
    updated.logs.map((l) => l.id),
  );
  assert.ok(Buffer.byteLength(bodies[1]) < Buffer.byteLength(bodies[0]) / 10);
  assert.equal(saved.local.sync.revision, 8);
  mismatch = true;
  await assert.rejects(run(), /回执/);
  assert.equal(local.local.sync.revision, 7);
});

test("S04i 仅向已确认的端点提示版本，旧服务和首次同步仍接收普通快照", async (t) => {
  const base = seed();
  const endpoint = "https://sync.example.com";
  const point = { endpoint, space: "private-space", revision: 7, base };
  const device = checkpoint(base, structuredClone(base), point);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(url);
    assert.equal(init.method, "GET");
    return Response.json({ space: point.space, revision: 8, data: base });
  });
  for (const [host, opts] of [
    [endpoint, {}],
    ["https://different.example.com", { device }],
    [endpoint, { device }],
  ]) {
    const head = await exchange(host, "token", undefined, undefined, opts);
    assert.equal(head.revision, 8);
    assert.equal(head.recordsSupported, false);
    assert.deepEqual(head.data, JSON.parse(JSON.stringify(base)));
  }
  assert.deepEqual(calls, [
    endpoint + "/api/v1/workspace",
    "https://different.example.com/api/v1/workspace",
    endpoint + "/api/v1/workspace?recordsFrom=7",
  ]);
});

test("S04i 未知、重复、跨类型、跨空间或错误版本的引用只回退一次，未经确认的回复绝不覆盖本机", async (t) => {
  const base = seed();
  const endpoint = "https://sync.example.com",
    space = "one";
  const device = checkpoint(base, structuredClone(base), {
    endpoint,
    space,
    revision: 3,
    base,
  });
  device.items[0].title = "保持本机内容";
  const valid = { space, revision: 4, data: base };
  const ids = {
    ...base,
    items: base.items.map((i) => i.id),
    logs: base.logs.map((l) => l.id),
  };
  const bad = {
    ...valid,
    records: "id-v1",
    baseRevision: 3,
    data: ids,
    sha256: "0".repeat(64),
  };
  const reply = (data) =>
    Response.json(data, { headers: { "X-TimeIsle-Records": "1" } });
  const path = endpoint + "/api/v1/workspace";
  const calls = [];
  let manifest,
    fallback = valid;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(url);
    assert.equal(init.method, "GET");
    return reply(url === path ? fallback : manifest);
  });
  const read = () =>
    exchange(endpoint, "token", undefined, undefined, {
      local: device,
      device,
    });
  for (manifest of [
    bad,
    { ...bad, records: "id-v2" },
    { ...bad, space: "other" },
    { ...bad, baseRevision: 2 },
    { ...bad, revision: 2 },
    { ...bad, data: { ...ids, items: ["unknown"] } },
    { ...bad, data: { ...ids, logs: [ids.items[0]] } },
    { ...bad, data: { ...ids, items: [ids.items[0], base.items[0]] } },
    { ...bad, data: { ...ids, items: [null] } },
  ]) {
    const result = await read();
    assert.equal(result.data.items[0].title, base.items[0].title);
    assert.deepEqual(calls.splice(0), [path + "?recordsFrom=3", path]);
  }
  for (fallback of [
    { ...valid, space: "other" },
    { ...valid, revision: 2 },
  ]) {
    await assert.rejects(read, /当前工作区已关联其他空间/);
    assert.deepEqual(calls.splice(0), [path + "?recordsFrom=3", path]);
  }
  fallback = bad;
  await assert.rejects(read, /未请求的增量记录/);
  assert.deepEqual(calls, [path + "?recordsFrom=3", path]);
  assert.equal(device.items[0].title, "保持本机内容");
  assert.equal(device.local.sync.revision, 3);
});

test("S04l 同步不重排无变化的记录，单端新增或调序保留原序并合并另一端备注", () => {
  const a = historicalLog("one", 10),
    b = historicalLog("two", 30),
    c = historicalLog("three", 50),
    changed = { ...a, note: "另一端备注" };
  const base = { ...seed(), logs: [a, b] };
  const copy = structuredClone(base);
  assert.deepEqual(reconcile(base, copy, copy).data.logs, [a, b]);
  for (const ordered of [[a, c, b], [b, a], [a, c], [b]]) {
    const edited = { ...base, logs: ordered },
      noted = { ...base, logs: [changed, b] };
    if (!ordered.includes(a)) noted.logs = [a, b];
    for (const [left, right] of [
      [edited, noted],
      [noted, edited],
    ]) {
      const plan = reconcile(left, right, base);
      assert.deepEqual(plan.conflicts, []);
      assert.deepEqual(
        plan.data.logs,
        ordered.map((row) => (row === a ? changed : row)),
      );
      assert.deepEqual(
        reconcile(plan.data, structuredClone(plan.data), plan.data).data.logs,
        plan.data.logs,
      );
    }
  }
  assert.deepEqual(base, copy);
});
test("S04l 双侧同时新增的实践仍按时间合并，重复同步顺序稳定", () => {
  const a = historicalLog("one", 10),
    b = historicalLog("two", 30),
    c = historicalLog("three", 50);
  const base = { ...seed(), logs: [a] };
  const merged = reconcile(
    { ...base, logs: [a, b] },
    { ...base, logs: [c, a] },
    base,
  );
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.data.logs, [c, b, a]);
  assert.deepEqual(reconcile(merged.data, merged.data, merged.data).data.logs, [
    c,
    b,
    a,
  ]);
});
