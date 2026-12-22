import test from "node:test";
import assert from "node:assert/strict";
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
