// python -B apps/server/upgrade_smoke.py --large-workspace
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  browser,
  errors,
  url,
  click,
  nav,
  preview,
  confirm,
} from "./syncBrowser.mjs";
import {
  seed,
  title,
  note,
  expected,
  counts,
  verifyWorkspace,
} from "./largeWorkspaceFixture.mjs";

const { SMOKE_KEY: key, OTHER_KEY: other } = process.env;
const times = {};
async function measure(label, run) {
  const start = performance.now();
  const result = await run();
  times[label] = Math.round(performance.now() - start);
  return result;
}
const sha = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Ignore row order and client-only metadata. Verify every attachment separately
// and compare all titles, text, task links and practice details to the fixture.
function digest({ items, logs }, edits = {}) {
  const order = (a, b) => a[0].localeCompare(b[0]);
  return sha([
    items
      .map((i) => [
        i.id,
        i.kind,
        i.title,
        edits[i.id] ?? i.note,
        i.links ?? [],
        (i.files ?? []).map((f) => [f.name, f.body]),
      ])
      .sort(order),
    logs
      .map((l) => [
        l.id,
        l.tid,
        l.title,
        l.dir,
        l.time,
        l.sec,
        l.note,
        l.next,
        l.more,
      ])
      .sort(order),
  ]);
}
const original = digest(seed);
const changeA = { "note-991": "电脑补充 · 和弦的转位" };
const changeB = { "note-997": "离线补充 · 节拍与重音" };
const both = { ...changeA, ...changeB };
const merged = digest(seed, both);
const scratch = { "note-999": "恢复前仅本机的改动" };

async function server(revision, expectedDigest) {
  // Request a complete JSON snapshot, independent of the clients' delta caches.
  const reply = await fetch(url + "/api/v1/workspace", {
    headers: {
      Authorization: "Bearer " + key,
      Accept: "application/json, application/vnd.timeisle.file-parts-v1+json",
    },
    redirect: "error",
  });
  assert.equal(reply.status, 200);
  const head = await reply.json();
  assert.equal(head.revision, revision);
  verifyWorkspace(head.data);
  assert.equal(digest(head.data), expectedDigest);
}

const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
async function client(width, initial = false) {
  const p = await browser.newPage({ viewport: { width, height: 900 } });
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(60000);
  if (initial)
    await p.addInitScript((data) => {
      if (!sessionStorage.getItem("d03b-seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(data));
        sessionStorage.setItem("d03b-seeded", "1");
      }
    }, seed);
  await p.goto(url);
  await saved(p);
  if (initial)
    await p.evaluate(() => localStorage.removeItem("timeisle-prototype-v1"));
  return p;
}

async function sync(p, token, automatic = false) {
  await preview(p, token);
  await confirm(p, automatic);
  await p.getByText("同步预览", { exact: true }).waitFor({ state: "hidden" });
  await saved(p);
}

async function edit(p, n, change) {
  await p.keyboard.press("Control+k");
  const dialog = p.locator("dialog[open]");
  await dialog.getByLabel("全局搜索").fill(title(n));
  await dialog
    .locator(".find-results b")
    .getByText(title(n), { exact: true })
    .click();
  const editor = dialog.getByLabel("Markdown 正文");
  assert.equal(await editor.inputValue(), note(n));
  await editor.fill(change["note-" + n]);
  await click(dialog, "保存");
  await dialog.waitFor({ state: "hidden" });
  await saved(p);
}

async function restore(p) {
  await nav(p, "设置");
  const bytes = await measure("exportJSON", async () => {
    const waiting = p.waitForEvent("download");
    await click(p, "导出 JSON");
    return readFile(await (await waiting).path());
  });
  const backup = JSON.parse(bytes.toString("utf8"));
  assert.equal(backup.format, "TimeIsle");
  assert.equal(sha(backup.data), backup.sha256);
  verifyWorkspace(backup.data);
  assert.equal(digest(backup.data), merged);
  assert.ok(!backup.data.local);
  const before = digest(seed, { ...both, ...scratch });
  await edit(p, 999, scratch);
  assert.equal(digest(await counts(p)), before);
  await measure("restoreJSON", async () => {
    await p.getByLabel("备份文件").setInputFiles({
      name: "large.json",
      mimeType: "application/json",
      buffer: bytes,
    });
    const review = p.getByRole("region", { name: "恢复预览" });
    await review.getByLabel("处理方式").selectOption("replace");
    await review.getByLabel("我已核对本机变化和回退方式").check();
    await click(review, "确认恢复");
    await p.getByText("已恢复到本机", { exact: true }).waitFor();
    await saved(p);
  });
  await p.reload();
  await saved(p);
  const restored = await counts(p, true);
  assert.equal(restored.revision, undefined);
  assert.equal(digest(restored), merged);
  verifyWorkspace(restored.recovery);
  assert.equal(digest(restored.recovery), before);
  return bytes.length;
}

try {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(key && other && key !== other);
  const a = await client(1280, true),
    b = await client(390);
  const synced = b.locator('.sync-badge[data-state="已同步"]');
  assert.equal(digest(await counts(a)), original);
  await measure("firstUpload", () => sync(a, key));
  await server(1, original);
  await measure("firstDownload", () => sync(b, other, true));
  await synced.waitFor();
  assert.equal(digest(await counts(b)), original);

  await b.context().setOffline(true);
  await edit(b, 997, changeB);
  assert.equal(await b.locator(".sync-badge .sync-count").innerText(), "1");
  assert.equal(digest(await counts(b)), digest(seed, changeB));
  await edit(a, 991, changeA);
  await measure("editUpload", () => sync(a, key));
  await server(2, digest(seed, changeA));

  await measure("autoReconnect", async () => {
    await b.context().setOffline(false);
    await synced.waitFor();
    await saved(b);
  });
  await server(3, merged);
  await measure("pullMerged", () => sync(a, key));
  await measure("repeatSync", () => sync(a, key));
  await server(3, merged);
  for (const p of [a, b]) {
    const savedData = await counts(p);
    assert.equal(savedData.revision, 3);
    assert.equal(digest(savedData), merged);
  }
  const backupBytes = await restore(a);
  await server(3, merged);
  assert.deepEqual(errors, []);
  console.log(
    "PASS D03b loopback, independent clients, offline edits, deduplication, JSON restore and rollback copy",
    {
      ...expected,
      revision: 3,
      backupBytes,
      contentSHA256: merged,
    },
  );
  console.log("Elapsed ms (observations only)", JSON.stringify(times));
} finally {
  await browser.close();
}
