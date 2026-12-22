import test from "node:test";
import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import { backup, parseBackup, checkpoint } from "../apps/client/src/backup.ts";
import { exchange, syncOnce, historical } from "../apps/client/src/sync.ts";
import {
  inventory,
  partSize,
  packImages,
  sendImages,
  receiveImages,
} from "../apps/client/src/imageParts.ts";
const image = "data:image/webp;base64," + "A".repeat(partSize) + "BBB=";
const note = make("笔记", "来源", {
  note: "前言\n![图](" + image + ")\n![同图](" + image + ")\n后记",
});
const data = {
  items: [note, make("资料库", "同图", { image })],
  logs: [],
  dirs: [],
  pools: [],
  timer: null,
  dark: false,
};
const endpoint = "https://test.invalid";
const headers = { "X-TimeIsle-Schema": "2" };
const head = { space: "one", revision: 1 };
test("相同内嵌图与配图只列一张，原始备份保留所有引用", async () => {
  const stats = inventory(data.items);
  assert.equal(stats.images.length, 1);
  assert.equal(stats.count, 3);
  assert.equal(stats.images[0].owners.length, 2);
  assert.equal(stats.size, Buffer.from(image.split(",")[1], "base64").length);
  assert.deepEqual((await parseBackup(await backup(data))).data, data);
  const packed = await packImages(data);
  assert.equal(packed.parts.size, 2);
  assert.equal(JSON.stringify(packed.data).includes("base64"), false);
  assert.deepEqual(
    await receiveImages(packed.data, data, () =>
      assert.fail("unexpected download"),
    ),
    data,
  );
});
test("只传缺少的分片，拒绝异常请求、丢失回执及损坏下载", async () => {
  const packed = await packImages(data);
  const [a, b] = packed.parts.keys();
  const calls = [];
  await sendImages(packed.parts, async (op) => {
    calls.push(op.action);
    if (op.action === "missing") return { missing: [b] };
    assert.deepEqual(Object.keys(op.parts), [b]);
    return { stored: [b] };
  });
  assert.deepEqual(calls, ["missing", "stage"]);
  await assert.rejects(
    sendImages(packed.parts, async () => ({ missing: ["unknown"] })),
    /校验/,
  );
  await assert.rejects(
    sendImages(packed.parts, async () => ({ missing: [a], stored: [] })),
    /校验/,
  );
  await assert.rejects(
    receiveImages(packed.data, undefined, async () => ({
      parts: { [a]: "changed" },
    })),
    /校验/,
  );
  assert.deepEqual(
    await receiveImages(packed.data, undefined, async () => ({
      parts: Object.fromEntries(packed.parts),
    })),
    data,
  );
});
test("未声明分片能力时保留完整快照接口", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, endpoint + "/api/v1/workspace");
    if (calls++) assert.deepEqual(JSON.parse(init.body), { ...head, data });
    return Response.json({ ...head, data }, { headers });
  });
  const prior = await exchange(endpoint, "device");
  assert.equal(prior.incremental, false);
  await exchange(endpoint, "device", {
    ...head,
    data,
    incremental: prior.incremental,
  });
  assert.equal(calls, 2);
});
test("自动同步只改文字不重传图片，历史恢复也复用本机图片", async (t) => {
  const base = structuredClone(data),
    local = structuredClone(data);
  local.items[0].title = "只改标题";
  const current = checkpoint(base, local, { endpoint, ...head, base });
  const packed = await packImages(base);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = init.body && JSON.parse(init.body);
    calls.push(body?.action || init.method);
    if (body?.action === "missing")
      return Response.json({ ...head, missing: [] }, { headers });
    if (init.method === "PUT") {
      assert.equal(body.parts, "image-v1");
      assert.ok(init.body.length < 2048);
      return Response.json({ ...body, revision: 2 }, { headers });
    }
    return Response.json(
      { ...head, data: packed.data, parts: "image-v1" },
      { headers },
    );
  });
  const next = await syncOnce(current, "device", new AbortController().signal);
  assert.equal(next.local.sync.revision, 2);
  assert.deepEqual(
    await historical(endpoint, "device", "one", 1, { local: next }),
    base,
  );
  assert.deepEqual(calls, ["GET", "missing", "PUT", "GET"]);
});
test("分片回执空间错误时不提交工作区", async (t) => {
  const methods = [];
  t.mock.method(globalThis, "fetch", async (_, init) => {
    methods.push(init.method);
    return Response.json({ ...head, space: "other", missing: [] }, { headers });
  });
  await assert.rejects(
    exchange(endpoint, "device", { ...head, data, incremental: true }),
    /工作区/,
  );
  assert.deepEqual(methods, ["POST"]);
});
