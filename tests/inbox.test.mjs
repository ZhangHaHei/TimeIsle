import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import {
  organize,
  undoOrganization,
  actionFor,
} from "../apps/client/src/inbox.ts";
import { backup, parseBackup } from "../apps/client/src/backup.ts";

test("I02 分流、跳过和撤销保留原文、链接、图片与新收件", async () => {
  const data = seed();
  const original = make("收件箱", "课程链接", {
    note: "https://example.org/notes",
  });
  const photo = make("收件箱", "照片", {
    image:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  });
  const skip = make("收件箱", "以后再想");
  const before = [original, skip, photo];
  const { items, undo } = organize(before, [
    { original, to: "待办" },
    { original: photo, to: "项目" },
  ]);
  const [task, project, link, skipped, idea] = items;
  assert.equal(link.id, original.id);
  assert.equal(link.kind, "资料库");
  assert.equal(link.note, original.note);
  assert.equal(task.source, link.id);
  assert.equal(task.min, 15);
  assert.equal(task.date, "");
  assert.equal(idea.kind, "灵感");
  assert.equal(idea.image, photo.image);
  assert.equal(project.source, photo.id);
  assert.equal(project.image, undefined);
  assert.equal(skipped, skip);
  const reopened = (await parseBackup(await backup({ ...data, items }))).data;
  assert.deepEqual(reopened.items, items);
  const extra = make("收件箱", "同时收到的新内容");
  assert.deepEqual(
    undoOrganization({ ...data, items: [extra, ...items] }, undo),
    [extra, ...before],
  );
});

test("I02 同一灵感生成两项独立待办，归档再撤销后仍是一份原文", () => {
  const data = seed();
  const original = make("收件箱", "做一个记事器");
  const { items } = organize([original], [{ original, to: "待办" }]);
  const [one, source] = items;
  const two = actionFor(source, "待办");
  assert.notEqual(one.id, two.id);
  const mail = make("收件箱", "另一个想法");
  const all = [...items, two, mail];
  const archived = organize(all, [{ original: mail, to: "归档" }]);
  const restored = undoOrganization(
    { ...data, items: archived.items },
    archived.undo,
  );
  assert.equal(restored.filter((i) => i.id === original.id).length, 1);
  assert.deepEqual(
    restored.filter((i) => i.source === original.id),
    [one, two],
  );
});

test("I02 任一条失效则整批不提交，撤销不删除已编辑、使用或关联的内容", () => {
  const data = seed();
  const a = make("收件箱", "甲"),
    b = make("收件箱", "乙");
  const moves = [
    { original: a, to: "待办" },
    { original: b, to: "项目" },
  ];
  assert.equal(organize([a], moves), null);
  assert.equal(organize([a, { ...b, note: "已更新" }], moves), null);
  assert.equal(organize([a, b], [...moves, moves[0]]), null);
  const { items, undo } = organize([a, b], moves);
  const [task, project] = items;
  for (const patch of [
    { timer: { id: task.id, begin: 1, start: 0, ms: 1000 } },
    { logs: [{ tid: task.id }] },
    {
      items: items.map((i) => (i.id === task.id ? { ...i, title: "修改" } : i)),
    },
    { items: items.concat(make("待办", "后续", { project: project.id })) },
    { items: items.slice(1) },
  ])
    assert.equal(undoOrganization({ ...data, items, ...patch }, undo), null);
});

test("I02 移入笔记、愿望、灵感或资料库后撤销，保留在表单中改好的原文", () => {
  const original = make("收件箱", "未命名");
  const edited = { ...original, title: "旅行", note: "新备注" };
  for (const to of ["笔记", "愿望", "灵感", "资料库"]) {
    const { items, undo } = organize([original], [{ original, edited, to }]);
    assert.equal(items[0].kind, to);
    assert.deepEqual(undoOrganization({ ...seed(), items }, undo), [edited]);
  }
});
