import { mkdir, writeFile, access } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { launch } from "./windowsDriver.mjs";
const id = "跨进程练琴 " + Date.now();

// Throwaway profiles can contain a link to a prior loopback port.
if (process.env.SMOKE_URL)
  await launch(async (p, click) => {
    await click("恢复初始示例");
    await click("确认");
    await p.locator('main[aria-busy="false"]').waitFor();
  });
const queue = resolve(
  process.env.APPDATA,
  "com.zhanghahei.timeisle.smoketest",
  "incoming",
);
await mkdir(queue, { recursive: true });
const shared = resolve(queue, crypto.randomUUID() + ".json");
await writeFile(
  shared,
  JSON.stringify({ title: "分享 " + id, note: "https://example.org" }),
  { flag: "wx" },
);
await launch(async (p, click) => {
  if (process.env.SMOKE_URL) {
    await p.locator(".syncbox summary").click();
    await p.getByLabel("服务器地址").fill(process.env.SMOKE_URL);
    await p.getByLabel("设备令牌").fill(process.env.SMOKE_KEY);
    await click("预览同步");
    await p.getByText("同步预览", { exact: true }).waitFor();
    await p.getByLabel("处理方式").selectOption("merge");
    await click("确认同步");
    await p.getByText("同步完成，已保存到本机", { exact: true }).waitFor();
    await p.locator('.sync-badge[data-state="已同步"]').waitFor();
    await p.getByText("停止同步并忘记此设备", { exact: true }).waitFor();
    await click("收件箱");
    await p.getByText("手机离线记录", { exact: true }).first().waitFor();
    await click("设置");
  }
  await p.locator("#global-key").selectOption("i");
  await p.getByText(/已注册 · 托盘已启用/).waitFor();
  await p.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "desktop-action",
      payload: ["capture", true],
    }),
  );
  await p.locator("dialog input").first().fill(id);
  if (!process.env.SMOKE_URL) {
    await p
      .locator("dialog")
      .getByLabel("选择附件")
      .setInputFiles({
        name: "跨进程附件.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.concat([
          Buffer.from("%PDF-1.7\n"),
          Buffer.alloc(5 * 1024 * 1024, 65),
        ]),
      });
    await p
      .locator("dialog")
      .getByText("跨进程附件.pdf", { exact: true })
      .waitFor();
  }
  await click("保存");
  await p.locator('main[aria-busy="false"]').waitFor();
  await click("此刻");
  await click("帮我选一件事");
  await click("开始专注");
  await wait(1200);
  await click("暂停");
  await p.getByText(/已暂停/).waitFor();
});
await launch(async (p, click) => {
  if (process.env.SMOKE_URL) {
    await p.locator(".syncbox summary").click();
    await p.getByText(/已同步 ·/).waitFor({ timeout: 10000 });
    await click("停止同步并忘记此设备");
    await p.getByLabel("设备令牌").waitFor();
    console.log("WebView2 login restored after process restart and forgotten");
  }
  assert.equal(await p.locator("#global-key").inputValue(), "i");
  await p.locator("#global-key").selectOption("off");
  await p.getByText(/已关闭 · 托盘已启用/).waitFor();
  await click("收件箱");
  if (process.env.SMOKE_URL)
    await p.getByText("手机离线记录", { exact: true }).first().waitFor();
  await p.getByText(id, { exact: true }).waitFor();
  await p.getByText("分享 " + id, { exact: true }).waitFor();
  await assert.rejects(access(shared), { code: "ENOENT" });
  if (!process.env.SMOKE_URL) {
    const ok = await p.evaluate(async (title) => {
      const { invoke } = window.__TAURI_INTERNALS__;
      const [, payload] = await invoke("load_workspace", { recovered: false });
      const file = JSON.parse(payload).items.find((i) => i.title === title)
        .files[0];
      const raw = await invoke("load_original", {
        key: file.sha256,
        recovered: false,
      });
      const bytes = new Uint8Array(raw);
      const header = new TextEncoder().encode("%PDF-1.7\n");
      return (
        file.body === undefined &&
        file.size === bytes.length &&
        bytes.length === 5 * 1024 * 1024 + header.length &&
        bytes.every((b, i) => b === (header[i] ?? 65))
      );
    }, id);
    assert.ok(ok, "native attachment did not survive restart");
    console.log(
      "WebView2 + SQLite: independent 5 MiB original verified after restart",
    );
  }
  await click("结束");
  await p.locator("dialog textarea").fill(id + " 练习成果");
  await click("下次继续");
  await click("统计");
  await p.getByText(id + " 练习成果", { exact: true }).waitFor();
});
console.log(
  "WebView2 + SQLite: close, restart, shortcut registration, tray, capture and paused timer passed",
);
