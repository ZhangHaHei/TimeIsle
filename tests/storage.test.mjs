import test from "node:test";
import assert from "node:assert/strict";
import { openWorkspace, stale } from "../apps/client/src/storage.ts";
import { seed } from "../apps/client/src/model.ts";

function memory() {
  let row = null;
  return {
    name: "test",
    load: async () => row,
    async save(expected, payload) {
      if (expected !== (row?.[0] ?? 0)) throw stale;
      row = [expected + 1, payload];
      return expected + 1;
    },
  };
}

test("原型快照只迁移一次，保留暂停会话，依次持久化修改", async () => {
  const data = seed();
  data.timer = { id: data.items[0].id, ms: 600000, start: 0, begin: 1 };
  const store = memory();
  const w = await openWorkspace(store, () => JSON.stringify(data));
  assert.deepEqual(w.initial, data);
  const last = { ...data, dirs: ["钢琴", "Godot"] };
  await Promise.all([w.save({ ...data, dark: true }), w.save(last)]);
  const reopened = await openWorkspace(store, () => {
    throw Error("不应覆盖现有库");
  });
  assert.deepEqual(reopened.initial, last);
  assert.equal((await store.load())[0], 3);
});
test("旧版本写入冲突保留最新状态", async () => {
  const store = memory();
  const a = await openWorkspace(store, () => null),
    b = await openWorkspace(store, () => null);
  await a.save({ ...a.initial, dark: true });
  await assert.rejects(
    b.save({ ...b.initial, items: [] }),
    (reason) => reason === stale,
  );
  assert.equal(b.pending(), true);
  assert.equal((await openWorkspace(store, () => null)).initial.dark, true);
});
test("损坏的原型和数据库不被空白数据覆盖", async () => {
  const store = memory();
  await assert.rejects(openWorkspace(store, () => "{}"));
  assert.equal(await store.load(), null);
  await store.save(0, "malformed");
  await assert.rejects(openWorkspace(store, () => null));
  assert.deepEqual(await store.load(), [1, "malformed"]);
});
test("写入失败后可以重试", async () => {
  const store = memory();
  const w = await openWorkspace(store, () => null);
  const save = store.save;
  store.save = async () => {
    throw Error("full");
  };
  const edited = { ...w.initial, dark: true };
  await assert.rejects(w.save(edited));
  assert.equal(w.pending(), true);
  store.save = save;
  await w.save(edited);
  assert.equal(w.pending(), false);
  assert.deepEqual((await openWorkspace(store, () => null)).initial, edited);
});
