import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import { checkpoint } from "../apps/client/src/backup.ts";
import { exchange, syncOnce } from "../apps/client/src/sync.ts";
const { SMOKE_URL: endpoint, SMOKE_KEY: token } = process.env;
assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(token);
const initial = {
  items: Array.from({ length: 60 }, (_, i) =>
    make("笔记", "笔记 " + i, { note: "这部分不需要每次上传。".repeat(200) }),
  ),
  logs: [],
  dark: false,
  timer: null,
  pools: [],
  dirs: [],
};
const empty = await exchange(endpoint, token);
assert.equal(empty.revision, 0);
const first = await exchange(endpoint, token, {
  space: empty.space,
  revision: 0,
  data: initial,
});
assert.equal(first.recordsSupported, true);
const local = checkpoint(initial, structuredClone(initial), {
  endpoint,
  space: first.space,
  revision: 1,
  base: initial,
});
local.items[0].note = "只有这一条正文改变了";
local.items.splice(1, 1);
local.items.reverse();
local.items.push(make("灵感", "这条是新增的"));
const network = globalThis.fetch;
let puts = 0,
  transferred = 0;
const run = () => syncOnce(local, token, new AbortController().signal);
globalThis.fetch = async (url, init) => {
  if (init.method !== "PUT") return network(url, init);
  puts++;
  const body = JSON.parse(init.body);
  assert.equal(body.records, "id-v1");
  assert.equal(body.data.items.filter((i) => typeof i === "string").length, 58);
  transferred = Buffer.byteLength(init.body);
  const response = await network(url, init);
  assert.equal(response.status, 200);
  await response.arrayBuffer();
  throw Error("test: lost acknowledgement");
};
try {
  await assert.rejects(run(), /lost acknowledgement/);
  assert.equal(local.local.sync.revision, 1);
  const retry = await run();
  assert.equal(retry.local.sync.revision, 2);
  assert.equal(puts, 1);
  const remote = await exchange(endpoint, token);
  assert.equal(remote.revision, 2);
  assert.deepEqual(remote.data.items, local.items);
  assert.deepEqual(retry.items, local.items);
  const full = Buffer.byteLength(
    JSON.stringify({ space: first.space, revision: 1, data: remote.data }),
  );
  assert.ok(transferred < full * 0.1);
  console.log(
    "PASS 60 records: PUT body " +
      transferred +
      " bytes vs " +
      full +
      " full; lost acknowledgement, retry and history revision verified",
  );
} finally {
  globalThis.fetch = network;
}
