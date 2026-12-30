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
const reads = [];
let puts = 0,
  transferred = 0;
const run = () => syncOnce(local, token, new AbortController().signal);
globalThis.fetch = async (url, init) => {
  if (init.method !== "PUT") {
    const response = await network(url, init);
    if (init.method === "GET" && new URL(url).pathname.endsWith("/workspace")) {
      const body = await response.clone().text();
      const { records, baseRevision, revision, data } = JSON.parse(body);
      const hint = new URL(url).searchParams.get("recordsFrom");
      if (hint !== null) {
        assert.equal(records, "id-v1");
        assert.equal(baseRevision, 1);
        assert.equal(
          data.items.filter((row) => typeof row === "string").length,
          revision === 1 ? 60 : 58,
        );
      } else assert.equal(records, undefined);
      reads.push({ hint, size: Buffer.byteLength(body) });
    }
    return response;
  }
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
  // Both the dirty read and the retry should use the confirmed revision,
  // with no silent second GET. The direct read above establishes the full size.
  assert.deepEqual(
    reads.map((read) => read.hint),
    ["1", "1", null],
  );
  const received = reads[1].size;
  const ordinary = reads[2].size;
  assert.ok(received < ordinary * 0.1);
  // A second, clean device fast-forwards from the same anchor. Opening the
  // manual preview must not modify its data or issue a PUT.
  const second = checkpoint(
    initial,
    structuredClone(initial),
    local.local.sync,
  );
  second.items[2].title = "本机未提交修改";
  const preview = await exchange(endpoint, token, undefined, undefined, {
    local: second,
    device: second,
  });
  assert.deepEqual(preview.data, remote.data);
  assert.equal(second.items[2].title, "本机未提交修改");
  assert.equal(second.local.sync.revision, 1);
  second.items[2].title = initial.items[2].title;
  const fast = await syncOnce(second, token, new AbortController().signal);
  assert.equal(fast.local.sync.revision, 2);
  assert.deepEqual(fast.items, remote.data.items);
  assert.equal(puts, 1);
  assert.deepEqual(
    reads.slice(3).map((read) => read.hint),
    ["1", "1"],
  );
  // A wrong same-ID baseline is never accepted as the remote content.
  const wrong = structuredClone(second);
  wrong.local.sync.base.items[2].note = "非基准正文";
  const repaired = await exchange(endpoint, token, undefined, undefined, {
    local: wrong,
    device: wrong,
  });
  assert.deepEqual(repaired.data, remote.data);
  assert.equal(wrong.local.sync.base.items[2].note, "非基准正文");
  assert.deepEqual(
    reads.slice(5).map((read) => read.hint),
    ["1", null],
  );
  console.log(
    "PASS GET response body " +
      received +
      " bytes vs " +
      ordinary +
      " full; fast-forward, manual preview and digest mismatch fallback verified",
  );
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

// A log and an item may share an identifier. Keep those namespaces separate,
// and retain image-v1 metadata for rows containing an embedded image.
const row = make("笔记", "普通笔记", { note: "测试文字".repeat(100) });
const picture = make("笔记", "图文", {
  note: "原图 data:image/png;base64,YQ==",
});
const log = (id, time) => ({
  id,
  tid: row.id,
  title: "一次练习",
  dir: "",
  time,
  sec: 5,
  note: "结束记录",
  next: "",
  more: false,
});
const prior = {
  ...initial,
  items: [row, picture],
  logs: [log("gone", 20000), log(row.id, 40000), log("edited", 50000)],
};
const previous = await exchange(endpoint, token, {
  space: first.space,
  revision: 2,
  data: prior,
});
const next = {
  ...prior,
  logs: [
    { ...prior.logs[2], note: "更正" },
    prior.logs[1],
    log("added", 60000),
  ],
};
const latest = await exchange(endpoint, token, {
  space: first.space,
  revision: previous.revision,
  data: next,
});
const mixed = checkpoint(prior, structuredClone(prior), {
  endpoint,
  space: first.space,
  revision: previous.revision,
  base: prior,
});
const queries = [];
globalThis.fetch = async (url, init) => {
  const response = await network(url, init);
  queries.push(new URL(url).search);
  const reply = await response.clone().json();
  assert.equal(reply.records, "id-v1");
  assert.deepEqual(reply.data.logs, [next.logs[0], row.id, next.logs[2]]);
  assert.equal(reply.data.items[0], row.id);
  assert.ok(Array.isArray(reply.data.items[1].note));
  return response;
};
try {
  const normal = await exchange(endpoint, token, undefined, undefined, {
    local: mixed,
    device: mixed,
  });
  assert.deepEqual(normal.data, latest.data);
  assert.deepEqual(queries, ["?recordsFrom=" + previous.revision]);
  assert.deepEqual(mixed.local.sync.base, previous.data);
  console.log(
    "PASS same-ID item and log, reordered and edited history, image-v1 cache reuse with no part request",
  );
} finally {
  globalThis.fetch = network;
}
