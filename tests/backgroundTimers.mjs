import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import {
  browser,
  click,
  nav,
  device,
  preview,
  confirm,
  errors,
  url,
} from "./syncBrowser.mjs";

const key = process.env.SMOKE_KEY;
async function head() {
  const r = await fetch(url + "/api/v1/workspace", {
    headers: { Authorization: "Bearer " + key },
  });
  assert.ok(r.ok);
  return r.json();
}
const badge = (p, state) =>
  p
    .locator('.sync-badge[data-state="' + state + '"]')
    .waitFor({ timeout: 20000 });
async function local(p) {
  return p.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("timeisle");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("workspace");
          const row = tx.objectStore("workspace").get(1);
          tx.oncomplete = () => resolve(JSON.parse(row.result[1]));
          tx.onabort = () => reject(tx.error);
          db.close();
        };
      }),
  );
}
async function startOffline(p) {
  await p.context().setOffline(true);
  await badge(p, "离线");
  await nav(p, "此刻");
  await click(p, "帮我选一件事");
  await click(p, "开始专注");
  await p.locator("main[aria-busy=false]").waitFor();
  const timer = (await local(p)).timer;
  assert.ok(timer);
  return timer;
}

async function compete(a, b) {
  await preview(a, key);
  await confirm(a, true);
  await preview(b, process.env.OTHER_KEY);
  await confirm(b, true);
  for (const p of [a, b]) await badge(p, "已同步");
  const initial = await head();
  const winner = await startOffline(a);
  const loser = await startOffline(b);
  assert.notEqual(winner.begin, loser.begin);
  await sleep(1500);
  assert.equal((await head()).revision, initial.revision);
  await a.context().setOffline(false);
  await badge(a, "已同步");
  const active = await head();
  assert.deepEqual(active.data.timer, winner);
  await b.context().setOffline(false);
  await badge(b, "已暂停");
  assert.deepEqual((await local(b)).timer, loser);
  assert.equal((await head()).revision, active.revision);
  await preview(b, process.env.OTHER_KEY);
  const conflict = b
    .locator(".decision")
    .filter({ hasText: "两端计时或投入重叠" });
  await conflict.waitFor();
  assert.ok(
    await b.getByRole("button", { name: "确认同步", exact: true }).isDisabled(),
  );
  await conflict.getByRole("radio", { name: /服务器/ }).check();
  await confirm(b, true);
  await badge(b, "已同步");
  assert.deepEqual((await local(b)).timer, winner);
  await nav(b, "回收站");
  assert.equal(await b.locator(".trash-row").count(), 1);
  const chosen = await head();
  assert.deepEqual(chosen.data.timer, winner);
  assert.equal(chosen.data.logs.length, initial.data.logs.length);
  assert.ok(!("trash" in chosen.data));
  console.log(
    "Offline starts: auto-sync paused, explicit winner and one local recovery item",
  );
  return chosen;
}

async function background(a, b, chosen) {
  const cdp = await a.context().newCDPSession(a);
  // Playwright forces page visibility. Suspend the renderer directly and verify
  // both the actual JS tick count and the absence of synchronization requests.
  await a.evaluate(() => {
    window.ticks = 0;
    setInterval(() => window.ticks++, 200);
  });
  await cdp.send("Debugger.enable");
  const ticks = async () =>
    (await cdp.send("Runtime.evaluate", { expression: "window.ticks" })).result
      .value;
  let polls = 0,
    suspendedPolls = 0,
    rejectOnce = false;
  const revision = "/api/v1/workspace/revision";
  b.on("response", (r) => {
    if (r.url().endsWith(revision) && r.ok()) polls++;
  });
  a.on("request", (r) => {
    if (r.url().endsWith(revision)) suspendedPolls++;
  });
  // Simulate a temporary outage on the first polling attempt after resume.
  await a.route("**" + revision, (route) => {
    if (!rejectOnce) return route.continue();
    rejectOnce = false;
    return route.fulfill({ status: 503, body: "{}" });
  });
  const note = "后台冻结期间由另一端结束";
  const session =
    "session-" + chosen.data.timer.begin + "-" + chosen.data.timer.id;
  const from = Date.now();
  const paused = new Promise((resolve) => cdp.once("Debugger.paused", resolve));
  await cdp.send("Debugger.pause");
  await paused;
  const frozenTicks = await ticks();
  let ended;
  try {
    await click(b, "结束");
    const dialog = b.locator("dialog");
    await dialog.getByLabel("本次成果").fill(note);
    await click(dialog, "下次继续");
    await b.locator("main[aria-busy=false]").waitFor();
    await badge(b, "已同步");
    ended = await head();
    assert.ok(!ended.data.timer);
    assert.equal(ended.data.logs.length, chosen.data.logs.length + 1);
    assert.equal(ended.data.logs.find((l) => l.id === session)?.note, note);
    const baseline = suspendedPolls;
    polls = 0;
    console.log(
      "One remote completion saved. Holding the original page frozen across four polling periods.",
    );
    await sleep(65000);
    assert.ok(polls >= 4, "insufficient background interval");
    assert.equal(suspendedPolls, baseline);
    assert.equal((await head()).revision, ended.revision);
    rejectOnce = true;
    assert.equal(await ticks(), frozenTicks);
  } finally {
    await cdp.send("Debugger.resume");
    await a.bringToFront();
  }
  console.log(
    "Frozen for",
    Date.now() - from,
    "ms with",
    polls,
    "foreground polls and no JS ticks",
  );
  await badge(a, "重试中");
  assert.equal(rejectOnce, false);
  await badge(a, "已同步");
  for (const p of [a, b]) {
    for (const reloaded of [false, true]) {
      if (reloaded) {
        await p.reload();
        await badge(p, "已同步");
      }
      const data = await local(p);
      assert.ok(!data.timer);
      assert.equal(data.local.sync.revision, ended.revision);
      assert.equal(data.logs.length, ended.data.logs.length);
      assert.equal(
        data.logs.filter((l) => l.id === session && l.note === note).length,
        1,
      );
    }
  }
  await nav(b, "回收站");
  assert.equal(await b.locator(".trash-row").count(), 1);
  assert.equal((await head()).revision, ended.revision);
  assert.deepEqual(errors, []);
  console.log(
    "Wake: transient 503 retried, both clients persisted one completion after restart without a duplicate write",
  );
}
try {
  const a = await device(1280),
    b = await device(390);
  const chosen = await compete(a, b);
  await background(a, b, chosen);
} finally {
  await browser.close();
}
