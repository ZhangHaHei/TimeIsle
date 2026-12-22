// The dedicated build uses a hidden window and a separate application identifier.
import { mkdir, writeFile, access } from "node:fs/promises";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:net";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const file = resolve(
  process.env.CARGO_TARGET_DIR || "apps/client/src-tauri/target",
  "debug/timeisle.exe",
);
const id = "跨进程练琴 " + Date.now();

async function launch(test) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  const child = spawn(file, [], {
    windowsHide: true,
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
    },
  });
  const exited = once(child, "exit");
  let browser;
  try {
    const endpoint = "http://127.0.0.1:" + port;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null)
        throw Error("Application closed " + child.exitCode);
      if (
        await fetch(endpoint + "/json/list")
          .then((r) => r.json())
          .then((rows) =>
            rows.some(
              (x) =>
                x.url.startsWith("http://tauri.localhost") ||
                x.url.startsWith("https://tauri.localhost"),
            ),
          )
          .catch(() => false)
      )
        break;
      await wait(150);
    }
    browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
    const pages = () => browser.contexts().flatMap((c) => c.pages());
    const find = () => pages().find((p) => p.url().includes("tauri.localhost"));
    for (let attempt = 0; attempt < 50 && !find(); attempt++) await wait(100);
    const p = find();
    assert.ok(
      p,
      "Expected WebView2 window, received " +
        pages()
          .map((p) => p.url().split("?")[0].slice(0, 80))
          .join(","),
    );
    p.setDefaultTimeout(5000);
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text());
    });
    const identifier = await p.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke("plugin:app|identifier"),
    );
    assert.equal(identifier, "com.zhanghahei.timeisle.smoketest");
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).first().click();
    await click("设置");
    await p.getByText(/SQLite/).waitFor();
    await test(p, click);
    await p
      .evaluate(() => window.__TAURI_INTERNALS__.invoke("plugin:window|close"))
      .catch((e) => {
        if (!e.message.includes("closed")) throw e;
      });
    await Promise.race([
      exited,
      wait(4000).then(() => {
        throw Error("Close timed out");
      }),
    ]);
    assert.equal(child.exitCode, 0);
  } finally {
    if (child.exitCode === null) child.kill();
    await browser?.close();
  }
}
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
  await click("结束");
  await p.locator("dialog textarea").fill(id + " 练习成果");
  await click("下次继续");
  await click("统计");
  await p.getByText(id + " 练习成果", { exact: true }).waitFor();
});
console.log(
  "WebView2 + SQLite: close, restart, shortcut registration, tray, capture and paused timer passed",
);
