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
try {
  const key = process.env.SMOKE_KEY,
    other = process.env.OTHER_KEY;
  const a = await device(1280),
    b = await device(390);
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
    await nav(p, "此刻");
    await click(p, "帮我选一件事");
    await click(p, "开始专注");
    await p.locator("main[aria-busy=false]").waitFor();
  }
  await b.waitForTimeout(1200);
  await preview(a, key);
  await confirm(a);
  const first = await head();
  assert.ok(first.data.timer);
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
  assert.deepEqual(errors, []);
  console.log(
    "Concurrent timers: preview blocked until selection, remote retained, local candidate survives restart",
  );
} finally {
  await browser.close();
}
