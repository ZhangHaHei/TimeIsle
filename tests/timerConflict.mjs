import assert from "node:assert/strict";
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
async function check(a) {
  const key = process.env.SMOKE_KEY,
    other = process.env.OTHER_KEY;
  const b = await device(390);
  await preview(a, key);
  await confirm(a);
  await preview(b, other);
  await confirm(b);
  const head = async () =>
    (
      await fetch(url + "/api/v1/workspace", {
        headers: { Authorization: "Bearer " + key },
      })
    ).json();
  const before = await head();
  for (const p of [a, b]) {
    await p.context().setOffline(true);
    await p.waitForFunction(() => !navigator.onLine);
    await nav(p, "此刻");
    await click(p, "帮我选一件事");
    await click(p, "开始专注");
    await p.locator("main[aria-busy=false]").waitFor();
  }
  await b.waitForTimeout(1200);
  assert.equal((await head()).revision, before.revision);
  await a.context().setOffline(false);
  await a.waitForFunction(() => navigator.onLine);
  await preview(a, key);
  await confirm(a);
  const first = await head();
  assert.ok(first.data.timer);
  await b.context().setOffline(false);
  await b.waitForFunction(() => navigator.onLine);
  await preview(b, other);
  const conflict = b
    .locator(".decision")
    .filter({ hasText: "两端计时或投入重叠" });
  await conflict.waitFor();
  assert.ok(
    await b.getByRole("button", { name: "确认同步", exact: true }).isDisabled(),
  );
  assert.equal((await head()).revision, first.revision);
  await conflict.getByRole("radio", { name: /服务器/ }).check();
  await confirm(b);
  const after = await head();
  assert.deepEqual(after.data.timer, first.data.timer);
  assert.equal(after.data.logs.length, before.data.logs.length);
  assert.ok(!("trash" in after.data));
  await b.reload();
  await nav(b, "回收站");
  await b.locator(".trash-row").first().waitFor();
  assert.equal(await b.locator(".trash-row").count(), 1);
  // Inject a server-side historical correction against a real shared revision.
  // The other client fills a previously free slot while still offline.
  const put = async (state) => {
    const response = await fetch(url + "/api/v1/workspace", {
      method: "PUT",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(state),
    });
    assert.equal(response.status, 200);
  };
  const from = await b.evaluate(() => +new Date("2020-01-14T12:00:00"));
  const old = {
    ...after.data.logs[0],
    id: "test-retimed",
    title: "改时测试",
    note: "原先的记录",
    manual: true,
    demo: false,
    time: from,
    sec: 600,
    spans: [{ start: from, end: from + 600000 }],
  };
  after.data.logs.unshift(old);
  await put(after);
  await preview(b, other);
  await confirm(b);
  const shared = await head();
  const moved = shared.data.logs.find((l) => l.id === old.id);
  moved.time += 3600000;
  moved.spans = [{ start: moved.time, end: moved.time + 600000 }];
  moved.note = "从服务器改到一点";
  await put(shared);
  await nav(b, "统计");
  await click(b, "补记");
  const dialog = b.locator("dialog");
  await dialog.getByLabel("关联待办").selectOption({ index: 1 });
  await dialog.getByLabel("日期").fill("2020-01-14");
  await dialog.getByLabel("开始时间").fill("13:00:00");
  await dialog.getByLabel("投入分钟").fill("10");
  await dialog.getByLabel("进展备注").fill("另一端的补记");
  await click(dialog, "保存补记");
  await preview(b, other);
  await conflict.getByText(/包含已改时间的历史记录/).waitFor();
  assert.ok(
    await b.getByRole("button", { name: "确认同步", exact: true }).isDisabled(),
  );
  assert.equal((await head()).revision, shared.revision + 1);
  await conflict.getByRole("radio", { name: /本机/ }).check();
  await confirm(b);
  const resolved = await head();
  assert.deepEqual(
    resolved.data.logs.find((l) => l.id === old.id),
    old,
  );
  assert.equal(
    resolved.data.logs.filter((l) => l.note === "另一端的补记").length,
    1,
  );
  assert.equal(resolved.data.logs.length, before.data.logs.length + 2);
  assert.ok(!("trash" in resolved.data));
  await b.reload();
  await nav(b, "回收站");
  await b.locator(".trash-row").filter({ hasText: "改时测试" }).waitFor();
  assert.equal(await b.locator(".trash-row").count(), 2);
  console.log(
    "History correction conflict: retain original slot, archive losing move locally",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Concurrent timers: preview blocked until selection, remote retained, local candidate survives restart",
  );
}
try {
  if (process.argv.includes("--windows")) {
    const { launch } = await import("./windowsDriver.mjs");
    await launch(async (p, click) => {
      await click("恢复初始示例");
      await click("确认");
      await p.locator('main[aria-busy="false"]').waitFor();
      await check(p);
    });
  } else await check(await device(1280));
} finally {
  await browser.close();
}
