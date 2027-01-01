import test from "node:test";
import assert from "node:assert/strict";
import {
  deviceObservation,
  deviceReporter,
} from "../apps/client/src/deviceStatus.ts";
import { retryPlan, recoveryHint } from "../apps/client/src/syncRecovery.ts";
import {
  RetrySync,
  SyncConflict,
  SyncRevoked,
} from "../apps/client/src/sync.ts";

const session = {
  token: "ti_paired_synthetic",
  endpoint: "https://example.invalid",
  space: "private",
  remembered: true,
};
const base = {
  online: true,
  verified: true,
  saved: "saved",
  paused: false,
  retrying: false,
  synced: true,
  pending: 0,
};
const observation = (args = {}) => deviceObservation({ ...base, ...args });

test("S02d 状态取自已保存且经过确认的工作区，报告不含正文和错误原文", () => {
  for (const args of [
    { online: false },
    { verified: false },
    { saved: "failed" },
    { saved: "saving" },
    { pending: -1 },
    { pending: 0.5 },
    { pending: 2 ** 31 },
    { synced: false },
  ])
    assert.equal(observation(args), undefined);
  assert.deepEqual(observation({ note: "secret" }), {
    state: "synced",
    pending: 0,
  });
  assert.deepEqual(observation({ pending: 2 }), {
    state: "pending",
    pending: 2,
  });
  assert.deepEqual(observation({ pending: 1, retrying: true }), {
    state: "retry",
    pending: 1,
  });
  assert.deepEqual(observation({ paused: true, retrying: true }), {
    state: "paused",
    pending: 0,
  });
});

test("S02d 只允许配对凭证报告，旧服务停发，重复核对限频", async (t) => {
  let now = 10;
  t.mock.method(Date, "now", () => now);
  const sent = [];
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push({ url, init });
    return new Response("", { status });
  });
  const admin = deviceReporter({ ...session, token: "root-synthetic" });
  await admin.submit(observation());
  assert.equal(sent.length, 0);
  const reporter = deviceReporter(session);
  await reporter.submit({ ...observation(), note: "secret" });
  await reporter.submit(observation());
  assert.equal(sent.length, 1);
  const [{ url, init }] = sent;
  assert.equal(url, session.endpoint + "/api/v1/devices/status");
  assert.equal(init.headers.Authorization, "Bearer " + session.token);
  assert.equal(init.credentials, "omit");
  assert.equal(init.redirect, "error");
  assert.equal(init.referrerPolicy, "no-referrer");
  assert.deepEqual(JSON.parse(init.body), { state: "synced", pending: 0 });
  now += 120001;
  await reporter.submit(observation());
  assert.equal(sent.length, 2);
  status = 404;
  await reporter.submit(observation({ pending: 1 }));
  status = 200;
  await reporter.submit(observation());
  assert.equal(sent.length, 3);
});

test("S02d 上报互斥并合并中途变化，退出会中止在途请求，临时错误不影响下次上报", async (t) => {
  const sent = [];
  let release;
  t.mock.method(globalThis, "fetch", async (_, init) => {
    sent.push(init);
    if (sent.length === 1) throw new TypeError("network");
    if (sent.length === 2)
      await new Promise((resolve) => {
        release = resolve;
      });
    return new Response("", { status: 200 });
  });
  const reporter = deviceReporter(session);
  await reporter.submit(observation());
  const first = reporter.submit(observation());
  await reporter.submit(observation({ pending: 1 }));
  await reporter.submit(observation({ pending: 3 }));
  assert.equal(sent.length, 2);
  release();
  await first;
  assert.equal(sent.length, 3);
  assert.deepEqual(JSON.parse(sent[2].body), { state: "pending", pending: 3 });
  reporter.stop();
  assert.equal(sent[2].signal.aborted, true);
  await reporter.submit(observation());
  assert.equal(sent.length, 3);
});

test("P04d 区分限流、版本变化、超时、网络与明确暂停，重连加速且延迟封顶", () => {
  assert.equal(retryPlan(new RetrySync("bad"), 1).delay, 2000);
  assert.equal(retryPlan(new RetrySync("bad"), 2).delay, 4000);
  assert.equal(retryPlan(new TypeError(), 999).delay, 60000);
  assert.equal(retryPlan(new TypeError(), 5, true).delay, 100);
  assert.match(retryPlan(new RetrySync("bad", "limited"), 1).reason, /频繁/);
  assert.match(
    retryPlan(new RetrySync("bad", "changed"), 1).reason,
    /最新版本/,
  );
  assert.match(
    retryPlan(new DOMException("", "TimeoutError"), 1).reason,
    /超时/,
  );
  assert.match(retryPlan(new TypeError(), 1).reason, /网络/);
  assert.equal(retryPlan(new SyncConflict(), 1), null);
  assert.equal(retryPlan(new SyncRevoked(), 1), null);
  assert.match(recoveryHint(new SyncRevoked()), /扫码加入/);
  assert.match(recoveryHint(new SyncConflict()), /核对冲突/);
});
