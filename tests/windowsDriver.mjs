// The dedicated build uses a hidden window and a separate application identifier.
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

export async function launch(test, capacityId) {
  const smokeId = "com.zhanghahei.timeisle.smoketest";
  if (capacityId !== undefined)
    assert.match(
      capacityId,
      /^com\.zhanghahei\.timeisle\.smoketest\.s04m-[a-f0-9]{16}$/,
    );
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
    async function connect() {
      browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
      const pages = () => browser.contexts().flatMap((c) => c.pages());
      const find = () =>
        pages().find((p) => p.url().includes("tauri.localhost"));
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
        if (m.type() === "error" && !capacityId) console.log(m.text());
      });
      const identifier = await p.evaluate(() =>
        window.__TAURI_INTERNALS__.invoke("plugin:app|identifier"),
      );
      assert.equal(identifier, capacityId ?? smokeId);
      return p;
    }
    let p = await connect();
    // Very large network events can exceed the CDP transport's message limit.
    // Only the dedicated capacity test may reconnect, and only to the same
    // live process, window and document. Never reissue a save after a disconnect.
    async function reconnect() {
      assert.ok(capacityId);
      assert.equal(child.exitCode, null);
      assert.ok(!browser.isConnected());
      p = await connect();
      assert.equal(child.exitCode, null);
      return p;
    }
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).first().click();
    await click("设置");
    await p.getByText(/SQLite/).waitFor();
    await test(p, click, reconnect);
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
