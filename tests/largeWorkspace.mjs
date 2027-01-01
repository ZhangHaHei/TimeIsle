import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

// node tests/largeWorkspace.mjs [path/to/TimeIsle.html]
// D03 follows the fileFlow fixture's 1 task, 1,000 linked notes and hourly practice.
const html = pathToFileURL(
  await realpath(process.argv[2] ?? "TimeIsle.html"),
).href;
const number = (i) => String(i).padStart(4, "0");
const title = (i) => "合成练习笔记" + number(i);
const note = (i) => "慢练分解和弦" + number(i);
const name = (i) => "合成曲谱批注" + number(i) + ".md";
const content = (i) => "附件节奏记号" + number(i);
const progress = (i) => "同步练习进展" + number(i);
const edited = "修改后才有的切分音";
const expected = { notes: 1000, files: 500, practices: 3000, seconds: 1678500 };
function fixture() {
  const task = {
    id: "practice",
    kind: "待办",
    title: "合成分段练习",
    note: "",
    date: "",
    created: "2025-01-01",
    dir: "钢琴",
    pool: "",
    min: 30,
    repeat: true,
    done: false,
    energy: 1,
    project: "",
  };
  const notes = Array.from({ length: expected.notes }, (_, i) => ({
    ...task,
    kind: "笔记",
    id: "note-" + i,
    title: title(i),
    note: note(i),
    min: 0,
    repeat: false,
    links: [task.id],
    ...(i % 2
      ? {
          files: [
            {
              name: name(i),
              body: Buffer.from(
                "# " + content(i) + "\n\n**合成节拍**\n",
              ).toString("base64"),
            },
          ],
        }
      : {}),
  }));
  const logs = Array.from({ length: expected.practices }, (_, i) => ({
    id: "log-" + i,
    tid: task.id,
    title: task.title,
    dir: task.dir,
    time: Date.UTC(2025, 0, 1) + i * 3600000,
    sec: 60 + (i % 1000),
    note: progress(i),
    next: "下一次从第二小节开始",
    more: true,
  }));
  return {
    items: [task, ...notes],
    logs,
    timer: null,
    dark: false,
    pools: [],
    dirs: [task.dir],
  };
}

function verifyLinks(items, logs) {
  const task = items.find((item) => item.id === "practice");
  assert.equal(task?.kind, "待办");
  const entries = new Map(items.map((item) => [item.id, item]));
  const records = new Map(logs.map((log) => [log.id, log]));
  const digest = (body) =>
    createHash("sha256").update(Buffer.from(body, "base64")).digest("hex");
  for (const row of seed.items) {
    if (row.kind !== "笔记") continue;
    const item = entries.get(row.id);
    assert.deepEqual(item?.links, row.links);
    assert.equal(item.files?.length ?? 0, row.files?.length ?? 0);
    if (row.files) {
      assert.equal(item.files[0].name, row.files[0].name);
      assert.equal(digest(item.files[0].body), digest(row.files[0].body));
    }
  }
  for (const log of seed.logs) {
    assert.equal(records.get(log.id)?.tid, log.tid);
    assert.equal(records.get(log.id)?.sec, log.sec);
  }
}
const seed = fixture();

async function counts(page) {
  const actual = await page.evaluate(async () => {
    const read = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await read(indexedDB.open("timeisle", 1));
    try {
      const row = await read(
        db.transaction("workspace").objectStore("workspace").get(1),
      );
      const { items, logs } = JSON.parse(row[1]);
      return {
        items,
        logs,
        notes: items.filter((i) => i.kind === "笔记").length,
        files: items.reduce((sum, i) => sum + (i.files?.length ?? 0), 0),
        practices: logs.length,
        seconds: logs.reduce((sum, l) => sum + l.sec, 0),
      };
    } finally {
      db.close();
    }
  });
  const { items, logs, ...totals } = actual;
  assert.deepEqual(totals, expected);
  verifyLinks(items, logs);
}

const times = {};
async function measure(label, run) {
  const start = performance.now();
  await run();
  times[label] = Math.round((performance.now() - start) * 10) / 10;
}

async function exercise(profile, first) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: process.env.BROWSER_CHANNEL || "chrome",
    headless: true,
    viewport: { width: 1280, height: 900 },
    timezoneId: "Asia/Shanghai",
  });
  try {
    context.setDefaultTimeout(30000);
    await context.setOffline(true);
    const page = context.pages()[0] ?? (await context.newPage());
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date("2025-06-01T18:00:00+08:00"));
    if (first)
      await page.addInitScript(
        (data) =>
          localStorage.setItem("timeisle-prototype-v1", JSON.stringify(data)),
        seed,
      );
    // Browser process startup is excluded. The first navigation includes the
    // legacy import. Query timing includes Playwright input and a visible match.
    await measure(first ? "openImport" : "openRestart", async () => {
      await page.goto(html);
      await page
        .locator('main[aria-busy="false"] .top .search:enabled')
        .waitFor();
    });
    await counts(page);
    const dialog = page.locator("dialog[open]");
    const input = dialog.getByLabel("全局搜索");
    const result = dialog.locator(".find-results button");
    const press = (name) =>
      dialog.getByRole("button", { name, exact: true }).click();
    const open = (label) =>
      measure(label, async () => {
        await page.keyboard.press("Control+k");
        await input.waitFor();
        await dialog.locator(".find-results b").first().waitFor();
      });
    const lookup = async (label, query, expectedTitle) => {
      await measure(label, async () => {
        await input.fill(query);
        await result
          .locator("b")
          .getByText(expectedTitle, { exact: true })
          .waitFor();
      });
      assert.equal(await result.count(), 1);
    };
    if (first) {
      // Restarts must read the changed database, not this legacy seed.
      await page.evaluate(() =>
        localStorage.removeItem("timeisle-prototype-v1"),
      );
      await open("ctrlK");
      await lookup("title", title(998), title(998));
      await lookup("noteBody", note(991), title(991));
      await lookup("fileName", name(997), title(997));
      await input.fill(content(999));
      await dialog.getByText(/没有匹配的内容/).waitFor();
      await measure("scanMarkdown", async () => {
        await press("搜索本机附件正文");
        await dialog
          .getByText("正文命中 · " + name(999), { exact: true })
          .waitFor();
      });
      await dialog.getByText("已读 500 个", { exact: true }).waitFor();
      assert.equal(await result.locator("b").innerText(), title(999));
      await press("关闭附件正文搜索");
      await lookup("practice", progress(2999), "合成分段练习");
      await result.click();
      assert.equal(
        await dialog.getByLabel("进展备注").inputValue(),
        progress(2999),
      );
      await press("取消");
      await dialog.waitFor({ state: "hidden" });
      await open("reopen");
      await lookup("repeatNoteBody", note(991), title(991));
      await result.click();
      const editor = dialog.getByLabel("Markdown 正文");
      assert.equal(await editor.inputValue(), note(991));
      await editor.fill(edited);
      await press("保存");
      await dialog.waitFor({ state: "hidden" });
      await page.locator('main[aria-busy="false"]').waitFor();
    }
    await open(first ? "ctrlKAfterEdit" : "ctrlKRestart");
    await input.fill(note(991));
    await dialog.getByText(/没有匹配的内容/).waitFor();
    await lookup(first ? "updatedBody" : "restartedBody", edited, title(991));
    await result.click();
    assert.equal(await dialog.getByLabel("Markdown 正文").inputValue(), edited);
    await counts(page);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

const parent = await realpath(tmpdir());
const profile = await mkdtemp(join(parent, "timeisle-d03-"));
try {
  await exercise(profile, true);
  await exercise(profile, false);
  console.log(
    "PASS D03 offline import, links, all attachment digests, searches, edit and browser restart",
    expected,
  );
  console.log("Elapsed ms (observations only)", JSON.stringify(times));
} finally {
  const path = await realpath(profile);
  if (
    path === profile &&
    dirname(path) === parent &&
    basename(path).startsWith("timeisle-d03-")
  )
    await rm(path, {
      recursive: true,
      force: true,
      maxRetries: 4,
      retryDelay: 200,
    });
}
