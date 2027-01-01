import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cacheInventory,
  draftSpace,
  estimateSpace,
} from "../apps/client/src/storageSpace.ts";
import {
  addFiles,
  fileInventory,
  workspaceLimit,
} from "../apps/client/src/files.ts";
import {
  releasableOriginals,
  statusOf,
  syncedFiles,
} from "../apps/client/src/attachmentCenter.ts";

const original = (sha256, size) => ({ sha256, size, name: sha256 + ".pdf" });
const local = original("local", 12),
  cloud = original("cloud", 15),
  historical = original("history", 50),
  oldCloud = original("oldCloud", 100);
const row = (id, ...files) => ({ id, files });
const inline = { name: "body.md", body: "YQ==" };
const data = {
  items: [row("a", local, cloud, inline), row("b", { ...cloud })],
  local: {
    recovery: { items: [row("r", local, historical)] },
    sync: { base: { items: [row("s", local, cloud, historical, oldCloud)] } },
  },
  trash: [
    { item: row("t", historical, oldCloud) },
    { log: { id: "only-log" } },
  ],
  cache: { onDemand: true, remote: { cloud: 2, oldCloud: 1 } },
};
test("D01a 本机原件与仅历史引用分开计数，重复及内嵌不计，离线取回包含历史原件", () => {
  const prior = structuredClone(data);
  assert.deepEqual(cacheInventory(data), {
    local: 12,
    historical: 50,
    missing: 115,
    count: 2,
    historicalMissing: 1,
  });
  assert.deepEqual(cacheInventory({ items: [] }), {
    local: 0,
    historical: 0,
    missing: 0,
    count: 0,
    historicalMissing: 0,
  });
  assert.deepEqual(data, prior);
});
test("D01a 重编同一条目、跨引用复用和仅在历史副本中的原件均不重复占用", () => {
  assert.deepEqual(
    draftSpace(data, "a", [
      { ...cloud },
      inline,
      { ...historical },
      original("new", 23),
    ]),
    { projected: 88, additional: 23 },
  );
  const exact = original("full", workspaceLimit - 27);
  assert.deepEqual(draftSpace(data, "c", [exact, { ...local }, exact]), {
    projected: workspaceLimit,
    additional: workspaceLimit - 27,
  });
  assert.equal(
    draftSpace(data, "c", [exact, original("extra", 1)]).projected,
    workspaceLimit + 1,
  );
});
test("D01a 重新选择未下载的同一份原件只增加本机用量", async () => {
  const { files } = await addFiles([], [new File(["example"], "note.md")]);
  const existing = structuredClone(files[0]);
  const d = {
    items: [row("a", existing)],
    cache: { onDemand: true, remote: { [existing.sha256]: 1 } },
  };
  assert.deepEqual(draftSpace(d, "b", files), { projected: 7, additional: 7 });
  assert.deepEqual(draftSpace(d, "a", [existing]), {
    projected: 7,
    additional: 0,
  });
});
test("D01a 本机可释放清单排除内嵌、待传、异常和仅云端原件，按内容去重", () => {
  const bad = original("bad", 10),
    waiting = original("waiting", 5);
  const items = [...data.items, row("c", local, bad, waiting)];
  const { rows } = fileInventory(items);
  const synced = syncedFiles({ items: [...data.items, row("d", bad)] });
  const audit = new Map([
    ["local", 12],
    ["bad", "损坏"],
    ["waiting", 5],
  ]);
  const status = (f) => statusOf(f, synced, audit, true, data.cache.remote);
  assert.deepEqual(releasableOriginals(rows, status, true), {
    keys: new Set(["local"]),
    size: 12,
  });
  for (const enabled of [true, false]) {
    assert.equal(
      releasableOriginals(rows, enabled ? () => "待保存" : status, enabled)
        .size,
      0,
    );
  }
});
test("D01a 站点估算处理零余量、异常、无权限、超时和未知配额", async () => {
  assert.deepEqual(
    await estimateSpace(async () => ({ quota: 4096, usage: 100 })),
    { quota: 4096, usage: 100, available: 3996 },
  );
  assert.equal(
    (await estimateSpace(async () => ({ quota: 0, usage: 10 }))).available,
    0,
  );
  for (const read of [
    () => ({ usage: 1 }),
    () => ({ quota: 0 }),
    () => ({ quota: Infinity, usage: 0 }),
    () => ({ usage: -1, quota: 500 }),
    () => {
      throw new Error();
    },
    async () => {
      throw new Error();
    },
    () => new Promise(() => {}),
  ])
    assert.equal(await estimateSpace(read, 10), null);
});
