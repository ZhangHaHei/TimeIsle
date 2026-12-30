import test from "node:test";
import assert from "node:assert/strict";
import { changesSince, delta, progress } from "../apps/client/src/syncQueue.ts";
import { seed, make } from "../apps/client/src/model.ts";
import {
  checked,
  backup,
  parseBackup,
  checkpoint,
} from "../apps/client/src/backup.ts";
import {
  reconcile,
  historical,
  historyList,
  syncOnce,
  incompatible,
} from "../apps/client/src/sync.ts";
const endpoint = "https://example.invalid";
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const simple = () => ({
  items: [],
  logs: [],
  dirs: ["钢琴"],
  pools: [],
  timer: null,
  dark: false,
});
function fixture() {
  const d = seed();
  const project = d.items.find((i) => i.kind === "项目");
  const task = d.items.find((i) => i.kind === "待办");
  Object.assign(project, {
    stage: "进行",
    goal: "完成一首曲子",
    progressMode: "amount",
    amount: 3,
    target: 8,
    watched: true,
  });
  Object.assign(task, {
    devices: ["乐器"],
    project: project.id,
    focused: true,
  });
  d.items.push(
    make("笔记", "练习", {
      note: "## 指法\n![谱例](" + png + ")",
      links: [task.id],
      url: "https://example.org",
      category: "钢琴",
    }),
  );
  d.growth = [
    {
      dir: "钢琴",
      target: 120,
      next: "合练",
      outcomes: [{ id: "o1", day: "2026-12-18", text: "右手已顺" }],
    },
  ];
  d.timer = {
    id: task.id,
    begin: 1000,
    start: 0,
    ms: 2000,
    spans: [{ start: 1000, end: 3000 }],
  };
  return checked(d);
}
test("新版项目、设备、内嵌图片、关联、目标及暂停区间可导出并原样恢复", async () => {
  const d = fixture();
  assert.deepEqual((await parseBackup(await backup(d))).data, d);
  await assert.rejects(
    backup({ ...d, items: d.items.concat(d.items[0]) }),
    /重复/,
  );
});
test("正文冲突时独立字段自动合并，另存副本保留图片且预览不显示编码", () => {
  const base = fixture(),
    l = structuredClone(base),
    r = structuredClone(base);
  const a = l.items.at(-1),
    b = r.items.at(-1);
  a.note = "左手";
  b.note += "\n右手";
  b.category = "练习日记";
  a.title = "新标题";
  const { conflicts } = reconcile(l, r, base);
  assert.equal(conflicts.length, 1);
  const [x] = conflicts;
  assert.equal(x.canCopy, true);
  assert.ok(!x.remote.includes("base64"));
  assert.equal(
    reconcile(l, r, base, { [x.key]: "local" }).data.items.at(-1).category,
    b.category,
  );
  assert.equal(
    reconcile(l, r, base, { [x.key]: "remote" }).data.items.at(-1).title,
    a.title,
  );
  const both = checked(
    reconcile(l, r, base, { [x.key]: "both" }, "unique").data,
  );
  assert.equal(both.items.length, base.items.length + 1);
  assert.equal(both.items.at(-1).note, b.note);
  assert.equal(both.items.at(-2).id, a.id);
  assert.equal(both.items.at(-2).note, a.note);
  assert.equal(both.items.at(-2).category, b.category);
  assert.equal(reconcile(both, both, base).conflicts.length, 0);
  b.note = base.items.at(-1).note;
  const merged = reconcile(l, r, base);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.data.items.at(-1).category, b.category);
});
test("已删除项目的新子项保留，计时与删除任务冲突须明确选择", () => {
  const project = make("项目", "新建项目"),
    task = make("待办", "练习", { project: project.id });
  const base = { ...simple(), items: [project] };
  const added = { ...base, items: [project, task] };
  const detached = reconcile(added, simple(), base);
  assert.deepEqual(detached.detached, [task.title]);
  assert.equal(checked(detached.data).items[0].project, "");
  const running = {
    ...added,
    timer: { id: task.id, begin: 1000, start: 1000, ms: 0 },
  };
  for (const [l, r, keep] of [
    [running, base, "local"],
    [base, running, "remote"],
  ]) {
    const [x] = reconcile(l, r, added).conflicts;
    assert.equal(x.key, "active/" + task.id);
    for (const choice of ["local", "remote"]) {
      const result = checked(reconcile(l, r, added, { [x.key]: choice }).data);
      assert.equal(!!result.timer, choice === keep);
      assert.equal(
        result.items.some((i) => i.id === task.id),
        choice === keep,
      );
    }
  }
});
test("历史计时只累计快照中已保存的时间，拒绝错空间、过期版本和异常列表", async (t) => {
  const d = fixture();
  d.timer.start = 5000;
  let reply = { space: "one", revision: 4, data: d };
  t.mock.method(globalThis, "fetch", async () =>
    reply ? Response.json(reply) : new Response(null, { status: 404 }),
  );
  const pull = () => historical(endpoint, "device", "one", 4);
  assert.deepEqual((await pull()).timer, { ...d.timer, start: 0 });
  await assert.rejects(historical(endpoint, "device", "two", 4), /不符/);
  await assert.rejects(historical(endpoint, "device", "one", 5), /不符/);
  reply = {
    space: "one",
    revision: 4,
    versions: [{ revision: 4, savedAt: null, bytes: 54 }],
  };
  assert.deepEqual(await historyList(endpoint, "device"), reply);
  reply.versions[0].revision = 5;
  await assert.rejects(historyList(endpoint, "device"), /列表/);
  reply = null;
  await assert.rejects(pull(), /过期/);
  await assert.rejects(historyList(endpoint, "device"), /升级/);
});
test("未声明支持扩展字段的旧服务不会收到新版上传", async (t) => {
  const base = simple();
  assert.equal(incompatible(base, {}), false);
  assert.equal(incompatible(fixture(), { schema: 2 }), false);
  const point = { endpoint, space: "one", revision: 1, base };
  const local = checkpoint(base, fixture(), point);
  const methods = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    methods.push(init.method);
    return Response.json({ space: "one", revision: 1, data: base });
  });
  await assert.rejects(
    syncOnce(local, "device", new AbortController().signal),
    /阻止上传/,
  );
  assert.deepEqual(methods, ["GET"]);
});

test("S01 本机净变化按条目和记录的编号统计，修改多次仅记一次，撤销后消除", () => {
  const a = make("笔记", "夜读"),
    b = make("资料库", "导读"),
    c = make("待办", "比较");
  const before = {
    ...simple(),
    items: [a, b],
    logs: [{ id: "l", title: "练习", sec: 60 }],
  };
  const next = structuredClone(before);
  next.items[0].note = "第一次";
  next.items[0].note = "第二次";
  next.items[0].files = [{ name: "笔记.txt", body: "YQ==" }];
  next.items.pop();
  next.items.unshift(c);
  next.logs[0].sec = 61;
  next.logs.push({ id: "l2", title: "阅读", sec: 120 });
  assert.deepEqual(changesSince(before, next), {
    added: 2,
    edited: 2,
    removed: 1,
    other: 0,
    total: 5,
  });
  assert.deepEqual(delta(before, next), [
    "新增 · 比较",
    "修改 · 夜读",
    "移除 · 导读",
    "修改 · 练习",
    "新增 · 阅读",
  ]);
  assert.equal(changesSince(before, structuredClone(before)).total, 0);
  assert.equal(changesSince(before, { ...before, logs: [] }).removed, 1);
  assert.equal(
    changesSince(before, { ...before, items: [c, a, b].slice(1) }).total,
    0,
  );
});
test("S01 预览与计数一致，插入和移除不误报排序，活动计时和方向按组计数", () => {
  const a = make("笔记", "a"),
    b = make("待办", "b"),
    c = make("资料库", "c");
  const before = {
    ...simple(),
    items: [a, b, c],
    logs: [
      { id: "1", title: "first" },
      { id: "2", title: "second" },
    ],
  };
  const after = {
    ...before,
    items: [b, a, c],
    logs: [...before.logs].reverse(),
    dirs: ["绘画"],
    pools: ["周末"],
    timer: { id: b.id, begin: 1000, ms: 0, start: 1000 },
    growth: [{ dir: "绘画", next: "画正方形", outcomes: [] }],
  };
  assert.deepEqual(changesSince(before, after), {
    added: 0,
    edited: 0,
    removed: 0,
    other: 6,
    total: 6,
  });
  assert.equal(delta(before, after).length, 6);
  assert.equal(changesSince(before, { ...before, items: [b, c] }).other, 0);
});
test("S01 主题、回收站、设备偏好和本机恢复点不计入同步，也不读取未上传的私有原文", () => {
  const before = fixture();
  const after = {
    ...structuredClone(before),
    dark: !before.dark,
    get cache() {
      throw Error("Unexpected cache read");
    },
    get trash() {
      throw Error("Unexpected trash read");
    },
    get local() {
      throw Error("Unexpected recovery read");
    },
  };
  assert.equal(changesSince(before, after).total, 0);
  assert.deepEqual(delta(before, after), []);
});
test("P04 先提示本机保存失败，再区分冲突、手动暂停、离线、等待重试和本轮已核对", () => {
  const live = {
    save: "saved",
    paused: false,
    offline: false,
    active: true,
    retrying: false,
    ready: true,
    synced: true,
  };
  const detail = (patch) => progress({ ...live, ...patch });
  assert.match(
    detail({ save: "failed", paused: "conflict", offline: true }),
    /本机保存失败/,
  );
  assert.match(detail({ save: "saving", retrying: true }), /正在保存到本机/);
  assert.match(detail({ paused: "conflict", retrying: true }), /冲突/);
  assert.match(detail({ paused: "attention", offline: true }), /核对连接/);
  assert.match(detail({ paused: "manual" }), /手动暂停/);
  assert.match(detail({ active: false }), /手动同步/);
  assert.match(detail({ offline: true, retrying: true }), /离线/);
  assert.match(detail({ retrying: true }), /重试/);
  assert.match(detail({ ready: false }), /操作完成后/);
  assert.match(detail({ synced: false }), /等待服务器确认/);
  assert.match(detail({}), /两端一致/);
});
