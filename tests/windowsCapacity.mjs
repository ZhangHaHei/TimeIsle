// Run python -B apps/server/windows_capacity_smoke.py from the repository root.
import assert from "node:assert/strict";
import { join } from "node:path";
import { launch } from "./windowsDriver.mjs";

const {
  WINDOWS_CAPACITY_ID: id,
  SMOKE_KEY: key,
  OTHER_KEY: other,
} = process.env;
assert.ok(id);
const files = JSON.parse(process.argv[3]);
assert.deepEqual(
  files.map((f) => f.size),
  [67108864, 67108864],
);
assert.notEqual(files[0].sha256, files[1].sha256);
const title = "Windows 满载跨端验证";
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();

async function transfer() {
  const { browser, errors, url, click, device, preview, confirm } =
    await import("./syncBrowser.mjs");
  try {
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(key && other && key !== other);
    const p = await device(1280);
    p.setDefaultTimeout(120000);
    await click(p, "快速记录");
    const d = p.locator("dialog[open]");
    await d.getByLabel("标题或想法").fill(title);
    await d
      .getByLabel("选择附件")
      .setInputFiles(files.map((f) => join(process.argv[2], f.name)));
    for (const file of files)
      await d.getByText(file.name, { exact: true }).waitFor();
    await click(d, "保存");
    await d.waitFor({ state: "hidden" });
    await saved(p);
    await preview(p, key);
    await confirm(p);
    await saved(p);
    assert.deepEqual(errors, []);
    console.log("S04m Chrome saved and uploaded 128 MiB");
  } finally {
    await browser.close();
  }
  await launch(async (p, _, reconnect) => {
    const observe = (page) => {
      page.setDefaultTimeout(120000);
      page.on("pageerror", (e) => errors.push(e.name));
      page.on("crash", () => errors.push("WebView2 crashed"));
    };
    observe(p);
    await preview(p, other);
    console.log("S04m WebView2 preview ready");
    const action = p.getByLabel("处理方式");
    if (await action.isVisible()) await action.selectOption("replace");
    const marker = await p.evaluate(() => {
      window.__capacityMarker = crypto.randomUUID();
      return [window.__capacityMarker, performance.timeOrigin];
    });
    await p.getByLabel("自动同步并记住此设备").uncheck();
    await click(p, "确认同步");
    const completed = (page) =>
      page.getByText("同步完成，已保存到本机", { exact: true }).waitFor();
    try {
      await completed(p);
    } catch (e) {
      if (!p.isClosed() || p.context().browser().isConnected()) throw e;
      p = await reconnect();
      observe(p);
      console.log("S04m reattached the CDP observer after the single save");
      await completed(p);
    }
    assert.deepEqual(
      await p.evaluate(() => [window.__capacityMarker, performance.timeOrigin]),
      marker,
    );
    await saved(p);
    await inventory(p);
    assert.deepEqual(errors, []);
    console.log("S04m WebView2 saved both originals in SQLite");
  }, id);
}

async function inventory(p) {
  const result = await p.evaluate(async (title) => {
    const { invoke } = window.__TAURI_INTERNALS__;
    const [, raw] = await invoke("load_workspace", { recovered: false });
    const data = JSON.parse(raw);
    return {
      revision: data.local?.sync?.revision,
      matches: data.items
        .filter((item) => item.title === title)
        .map((item) => item.files),
      sizes: await invoke("original_sizes", { recovered: false }),
    };
  }, title);
  assert.equal(result.revision, 1);
  assert.deepEqual(result.matches, [files]);
  assert.deepEqual(
    result.sizes.sort(),
    files.map((f) => [f.sha256, f.size]).sort(),
  );
}

async function offline() {
  await launch(async (p) => {
    await inventory(p);
    for (const file of files) {
      const result = await p.evaluate(async (key) => {
        const raw = await window.__TAURI_INTERNALS__.invoke("load_original", {
          key,
          recovered: false,
        });
        const bytes = raw instanceof ArrayBuffer ? raw : new Uint8Array(raw);
        const digest = await crypto.subtle.digest("SHA-256", bytes);
        return [
          bytes.byteLength,
          Array.from(new Uint8Array(digest), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join(""),
        ];
      }, file.sha256);
      assert.deepEqual(result, [file.size, file.sha256]);
      console.log("S04m offline restart verified", file.name);
    }
  }, id);
}

if (process.argv[4] === "transfer") await transfer();
else if (process.argv[4] === "offline") await offline();
else throw Error("Expected transfer or offline");
