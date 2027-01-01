import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const number = (i) => String(i).padStart(4, "0");
const title = (i) => "合成练习笔记" + number(i);
const note = (i) => "慢练分解和弦" + number(i);
const name = (i) => "合成曲谱批注" + number(i) + ".md";
const content = (i) => "附件节奏记号" + number(i);
const progress = (i) => "同步练习进展" + number(i);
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

function verifyWorkspace({ items, logs }) {
  const totals = {
    notes: items.filter((i) => i.kind === "笔记").length,
    files: items.reduce((sum, i) => sum + (i.files?.length ?? 0), 0),
    practices: logs.length,
    seconds: logs.reduce((sum, l) => sum + l.sec, 0),
  };
  assert.deepEqual(totals, expected);
  assert.equal(items.length, seed.items.length);
  verifyLinks(items, logs);
}
async function counts(page, includeRecovery = false) {
  const actual = await page.evaluate(async (includeRecovery) => {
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
      const { items, logs, local } = JSON.parse(row[1]);
      return {
        items,
        logs,
        revision: local?.sync?.revision,
        ...(includeRecovery ? { recovery: local?.recovery } : {}),
      };
    } finally {
      db.close();
    }
  }, includeRecovery);
  verifyWorkspace(actual);
  return actual;
}

export {
  seed,
  title,
  note,
  name,
  content,
  progress,
  expected,
  verifyWorkspace,
  counts,
};
