import assert from "node:assert/strict";
import test from "node:test";
import { make } from "../apps/client/src/model.ts";
import {
  backup,
  checkpoint,
  checked,
  snapshot,
} from "../apps/client/src/backup.ts";
import { decode } from "../apps/client/src/validate.ts";
import { recycle, discard, restore } from "../apps/client/src/trash.ts";
import { packImages } from "../apps/client/src/imageParts.ts";

function sample() {
  const project = make("项目", "练琴");
  const task = make("待办", "慢练", {
    project: project.id,
    pool: "晚上",
    done: true,
  });
  const note = make("笔记", "曲谱", {
    links: [task.id, project.id],
    image: "data:image/png;base64,YQ==",
  });
  const log = {
    id: "unique",
    tid: task.id,
    time: 10000,
    sec: 20,
    dir: "钢琴",
    title: task.title,
    note: "进展",
    next: "左手",
    more: true,
  };
  const d = {
    items: [project, task, note],
    logs: [log],
    pools: ["晚上"],
    dirs: ["钢琴"],
    timer: null,
    dark: false,
  };
  return { project, task, note, log, d };
}
test("DATA-002 分批恢复任务、项目和关联笔记，保留图片和历史投入", () => {
  const { d, task, project, note } = sample();
  for (const order of [
    [0, 1, 2],
    [2, 1, 0],
    [1, 2, 0],
  ]) {
    let next = recycle(d, d.items, [], 100);
    assert.deepEqual(next.logs, d.logs);
    assert.equal(next.items.length, 0);
    for (const n of order) {
      next = decode(JSON.stringify(next));
      next = restore(next, [
        next.trash.find((e) => e.item.id === d.items[n].id),
      ]).data;
      checked(snapshot(next));
    }
    assert.equal(next.items.find((i) => i.id === task.id).project, project.id);
    const restored = next.items.find((i) => i.id === note.id);
    assert.deepEqual(new Set(restored.links), new Set(note.links));
    assert.equal(restored.image, note.image);
    assert.equal(next.trash.length, 0);
  }
});
test("DATA-002 解除关联后另有归属则保留，不重建已移除任务池", () => {
  const { d, project, task } = sample();
  const next = recycle(d, [project], []);
  assert.equal(next.items[0].project, "");
  const other = make("项目", "新项目");
  next.items = [{ ...next.items[0], project: other.id }, next.items[1], other];
  const result = restore(next, next.trash);
  assert.equal(result.data.items[0].project, other.id);
  assert.ok(result.warnings.length);
  const removed = recycle(d, [task], []);
  const ungrouped = restore({ ...removed, pools: [] }, removed.trash);
  assert.equal(ungrouped.data.items.find((i) => i.id === task.id).pool, "");
  assert.ok(ungrouped.warnings.length);
});
test("DATA-002 计时中和暂停时保护任务及项目，过时选择不部分执行", () => {
  const { d, task, project, note } = sample();
  for (const start of [0, 12000]) {
    const active = { ...d, timer: { id: task.id, begin: 12000, start, ms: 0 } };
    for (const item of [project, task])
      assert.throws(() => recycle(active, [note, item], []), /专注/);
  }
  assert.throws(() => recycle(d, [note, { ...task }], []), /变化/);
  assert.equal(d.items.length, 3);
  assert.equal(d.trash, undefined);
});
test("DATA-002 记录按有效区间判断重叠，恢复不改变任务完成状态", () => {
  const { d, log, task } = sample();
  const next = recycle(d, [], [log]);
  assert.equal(next.logs.length, 0);
  assert.equal(next.items[1].done, true);
  assert.throws(() => restore({ ...next, logs: [log] }, next.trash), /重复/);
  assert.throws(
    () =>
      restore(
        { ...next, timer: { id: task.id, begin: 20000, start: 20000, ms: 0 } },
        next.trash,
        25000,
      ),
    /重叠/,
  );
  const other = {
    ...log,
    id: "other",
    time: 5000,
    sec: 10,
    spans: [
      { start: 5000, end: 10000 },
      { start: 30000, end: 35000 },
    ],
  };
  const recovered = restore({ ...next, logs: [other] }, next.trash).data;
  assert.equal(recovered.logs.length, 2);
  assert.equal(recovered.items[1].done, true);
  assert.throws(
    () =>
      restore({ ...next, logs: [{ ...other, spans: undefined }] }, next.trash),
    /重叠/,
  );
  assert.equal(next.trash.length, 1);
});
test("DATA-002 本机回收站不进入同步、图片分片和 JSON，清理有范围", async () => {
  const { d, log, note } = sample();
  const next = recycle(d, [note], [log]);
  assert.equal((await packImages(next)).parts.size, 0);
  assert.ok(!(await backup(next)).includes("曲谱"));
  assert.ok(!Object.hasOwn(snapshot(next), "trash"));
  assert.throws(() => restore({ ...next, items: d.items }, next.trash), /覆盖/);
  const after = discard(next, [next.trash[1]]);
  assert.equal(after.trash.length, 1);
  assert.deepEqual(snapshot(next), snapshot(after));
  assert.throws(() => discard(after, [next.trash[1]]), /变化/);
  assert.throws(
    () => decode(JSON.stringify({ ...d, trash: [{ at: 0 }] })),
    /回收站/,
  );
});
test("S01 同空间后续版本才保留同步移除的个人副本，切换工作区不捕获", () => {
  const { d, note, log } = sample();
  const point = {
    endpoint: "https://example.org",
    space: "one",
    revision: 1,
    base: d,
  };
  const first = checkpoint(d, d, point);
  const latest = { ...d, items: d.items.slice(0, 2), logs: [] };
  const next = { ...point, revision: 2, base: latest };
  const data = checkpoint(first, latest, next);
  assert.equal(data.trash.length, 2);
  assert.equal(data.trash[0].item.id, note.id);
  assert.equal(data.trash[1].log.id, log.id);
  assert.ok(data.trash.every((e) => e.remote));
  assert.equal(
    checkpoint(first, latest, { ...next, space: "other" }).trash,
    undefined,
  );
  assert.equal(checkpoint(data, d).trash.length, 2);
  assert.equal(
    checkpoint(
      { ...first, items: [{ ...note, demo: true }], logs: [] },
      latest,
      next,
    ).trash,
    undefined,
  );
});

test("DATA-002 三千条时间记录批量恢复，批内重叠时整批不提交", () => {
  const { d, log } = sample();
  d.logs = Array.from({ length: 3000 }, (_, i) => ({
    ...log,
    time: i * 20000,
    id: String(i),
  }));
  const next = recycle(d, [], d.logs);
  assert.equal(restore(next, next.trash).data.logs.length, 3000);
  d.logs[2].time -= 1;
  const overlapping = recycle(d, [], d.logs);
  assert.throws(() => restore(overlapping, overlapping.trash), /重叠/);
  assert.equal(overlapping.logs.length, 0);
  assert.equal(overlapping.trash.length, 3000);
});
