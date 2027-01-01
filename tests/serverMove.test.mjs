import test from "node:test";
import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import { checkpoint, snapshot } from "../apps/client/src/backup.ts";
import { previewMove } from "../apps/client/src/serverMove.ts";
import { useOriginalStore, hashBytes } from "../apps/client/src/files.ts";

const origin = "https://source.invalid";
const target = "https://target.invalid";
const prior = "fixture-source-only";
const token = "fixture-target-only";
const ready = () => new AbortController().signal;
function fixture(files) {
  const base = {
    items: [
      make("笔记", "合成迁移内容", {
        tags: ["迁移"],
        ...(files ? { files } : {}),
      }),
    ],
    logs: [],
    timer: null,
    pools: [],
    dirs: [],
    dark: false,
  };
  const data = checkpoint(
    { ...base, items: [make("笔记", "仅回退")] },
    structuredClone(base),
    { endpoint: origin, space: "old", revision: 18, base },
  );
  data.trash = [{ item: make("笔记", "仅回收站") }];
  return { saved: true, automatic: false, data };
}
function inspect(state, addr = target, key = token, signal = ready()) {
  return previewMove(
    () => state,
    addr,
    key,
    [prior],
    signal,
    () => {},
  );
}
function server(t) {
  const remote = {
    revision: 0,
    space: "new",
    calls: [],
    data: null,
    tags: true,
    headers: true,
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).origin, target);
    assert.equal(init.headers.Authorization, "Bearer " + token);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    remote.calls.push(init.method);
    if (init.method === "POST") {
      assert.ok(url.endsWith("/parts"));
      const body = JSON.parse(init.body);
      assert.equal(body.space, remote.space);
      assert.equal(body.revision, 0);
      const reply = { space: remote.space, revision: 0 };
      if (body.action === "stage") {
        remote.staged = body.parts;
        reply.stored = Object.keys(body.parts);
      } else {
        if (body.action === "checkFiles") remote.keys = body.hashes;
        reply.missing = body.hashes;
      }
      return Response.json(reply);
    }
    if (init.method === "PUT") {
      const payload = JSON.parse(init.body);
      assert.equal(payload.revision, 0);
      assert.equal(payload.space, "new");
      if (remote.reject) return new Response(null, { status: remote.reject });
      if (remote.lost === "before") throw new TypeError("offline");
      remote.revision = 1;
      remote.data = payload.data;
      if (remote.lost === "after") throw new TypeError("interrupted");
    }
    const { space, revision, data } = remote;
    return Response.json(
      url.endsWith("/history")
        ? {
            space,
            revision,
            versions: revision ? [{ revision, savedAt: 1, bytes: 3 }] : [],
          }
        : { space, revision, data },
      {
        headers: {
          "X-TimeIsle-Schema": remote.headers ? "2" : "1",
          "X-TimeIsle-Tags": remote.tags ? "1" : "0",
          "X-TimeIsle-Files": "1",
          "X-TimeIsle-Originals": "1",
        },
      },
    );
  });
  return remote;
}
test("S02e 已保存且无待发的本机快照单独确认后才提交，保留回滚和原身份，换绑从版本 1 开始", async (t) => {
  const service = server(t);
  const old = fixture();
  const copy = structuredClone(old);
  const plan = await inspect(old);
  assert.equal(plan.endpoint, target);
  assert.equal(plan.space, "new");
  assert.deepEqual(service.calls, ["GET", "GET"]);
  assert.ok(!JSON.stringify(plan).includes(token));
  const next = await plan.finish(ready());
  assert.deepEqual(service.calls, ["GET", "GET", "GET", "GET", "PUT"]);
  assert.deepEqual(service.data, snapshot(old.data));
  assert.deepEqual(next.local.sync, {
    endpoint: target,
    space: "new",
    revision: 1,
    base: service.data,
  });
  assert.deepEqual(next.trash, old.data.trash);
  assert.deepEqual(next.local.recovery, old.data.local.recovery);
  assert.deepEqual(old, copy);
  assert.ok(!JSON.stringify(next).includes(token));
  await assert.rejects(plan.finish(ready()), /已完成/);
});
test("S02e 相同地址、原凭证、待发、未保存、活动计时、仅云端及缺失原件在请求前阻止", async (t) => {
  const service = server(t);
  const old = fixture();
  await assert.rejects(inspect(old, origin + "/"), /不同/);
  await assert.rejects(inspect(old, target, "  " + prior + " "), /原令牌/);
  await assert.rejects(inspect({ ...old, saved: false }), /保存/);
  await assert.rejects(inspect({ ...old, automatic: true }), /暂停/);
  await assert.rejects(
    inspect({ ...old, data: snapshot(old.data) }),
    /首次同步/,
  );
  for (const patch of [
    { logs: [{ id: "changed" }] },
    { items: [] },
    { dirs: ["新方向"] },
  ])
    await assert.rejects(
      inspect({ ...old, data: { ...old.data, ...patch } }),
      /待发/,
    );
  await assert.rejects(
    inspect({ ...old, data: { ...old.data, timer: { start: 0 } } }),
    /计时/,
  );
  await assert.rejects(
    inspect({ ...old, data: { ...old.data, cache: { remote: { key: 18 } } } }),
    /取回/,
  );
  const original = { name: "plain.txt", size: 12, sha256: "a".repeat(64) };
  await assert.rejects(inspect(fixture([original])), /缺少附件原件/);
  assert.deepEqual(service.calls, []);
});
test("S02e 目标在预览前后非空、换空间、协议不兼容、工作区变更和取消均不提交", async (t) => {
  const state = fixture();
  const target = server(t);
  target.revision = 2;
  await assert.rejects(inspect(state), /不能覆盖/);
  assert.deepEqual(target.calls, ["GET"]);
  target.revision = 0;
  target.headers = false;
  await assert.rejects(inspect(state), /阻止上传/);
  target.headers = true;
  const plan = await inspect(state);
  target.tags = false;
  await assert.rejects(plan.finish(ready()), /阻止上传/);
  target.tags = true;
  target.revision = 1;
  await assert.rejects(plan.finish(ready()), /不能覆盖/);
  target.revision = 0;
  target.space = "other";
  await assert.rejects(plan.finish(ready()), /失效/);
  target.space = "new";
  const cancel = new AbortController();
  cancel.abort();
  await assert.rejects(plan.finish(cancel.signal), { name: "AbortError" });
  state.data = structuredClone(state.data);
  await assert.rejects(plan.finish(ready()), /失效/);
  assert.ok(target.calls.every((m) => m === "GET"));
});
test("S02e 独立原件在确认后分片传输，回收站的原件不提交", async (t) => {
  const service = server(t);
  const known = new Map();
  async function local(name, text) {
    const blob = new Blob([text]);
    const sha256 = await hashBytes(await blob.arrayBuffer());
    known.set(sha256, blob);
    return { name, sha256, size: blob.size };
  }
  const current = await local("文档.md", "工作区正文");
  const state = fixture([current]);
  state.data.trash[0].item.files = [await local("回收站.md", "不发送的原件")];
  useOriginalStore(async (hash) => known.get(hash));
  t.after(() => useOriginalStore(undefined));
  const plan = await inspect(state);
  assert.deepEqual(service.calls, ["GET", "GET"]);
  const result = await plan.finish(ready());
  assert.deepEqual(service.keys, [current.sha256]);
  assert.deepEqual(Object.values(service.staged), [
    Buffer.from("工作区正文").toString("base64"),
  ]);
  assert.equal(result.local.sync.revision, 1);
  assert.equal(result.trash[0].item.files.length, 1);
});
test("S02e 预览后丢失的本机原件阻止提交", async (t) => {
  const service = server(t);
  const file = new Blob(["hello"]);
  const state = fixture([
    {
      name: "hello.txt",
      size: file.size,
      sha256: await hashBytes(await file.arrayBuffer()),
    },
  ]);
  useOriginalStore(async () => file);
  t.after(() => useOriginalStore(undefined));
  const plan = await inspect(state);
  useOriginalStore(undefined);
  await assert.rejects(plan.finish(ready()), /缺少附件原件/);
  assert.deepEqual(service.calls, ["GET", "GET"]);
});
test("S02e 回执丢失仅核对精确副本，不会盲目重传或接管另一工作区", async (t) => {
  const state = fixture();
  const service = server(t);
  const plan = await inspect(state);
  service.lost = "after";
  await assert.rejects(plan.finish(ready()), TypeError);
  assert.equal(plan.uncertain, true);
  const data = service.data;
  service.data = { ...data, items: [] };
  await assert.rejects(plan.finish(ready()), /不一致/);
  service.data = data;
  const next = await plan.finish(ready());
  assert.equal(next.local.sync.endpoint, target);
  assert.equal(service.calls.filter((m) => m === "PUT").length, 1);
});
test("S02e 冲突不能换绑，传输中断后检查到空空间仍需重新确认", async (t) => {
  const state = fixture();
  const service = server(t);
  const plan = await inspect(state);
  service.reject = 409;
  await assert.rejects(plan.finish(ready()), /远端已变化/);
  assert.equal(plan.uncertain, false);
  service.reject = 0;
  service.lost = "before";
  await assert.rejects(plan.finish(ready()), TypeError);
  assert.equal(plan.uncertain, true);
  await assert.rejects(plan.finish(ready()), /重新确认/);
  assert.equal(plan.uncertain, false);
  assert.equal(service.calls.filter((m) => m === "PUT").length, 2);
});
