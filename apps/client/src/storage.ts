import { invoke, isTauri } from "@tauri-apps/api/core";
import { closeToTray } from "./desktop";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { kinds, seed, type Data } from "./model";

export const legacyKey = "timeisle-prototype-v1";
export const stale = "stale_revision";
type Snapshot = [revision: number, payload: string];

export interface Store {
  name: string;
  load(): Promise<Snapshot | null>;
  save(expected: number, payload: string): Promise<number>;
}

const sqlite: Store = {
  name: "SQLite",
  load: () => invoke("load_workspace"),
  save: (expected, payload) => invoke("save_workspace", { expected, payload }),
};

async function browserStore(): Promise<Store> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("timeisle", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("workspace");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("数据库更新被其他页面阻止"));
  });
  db.onversionchange = () => db.close();
  return {
    name: "IndexedDB",
    load: () =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace");
        const req = tx.objectStore("workspace").get(1);
        tx.oncomplete = () => resolve(req.result ?? null);
        tx.onabort = () => reject(tx.error);
      }),
    save: (expected, payload) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace", "readwrite");
        const table = tx.objectStore("workspace");
        const req = table.get(1);
        req.onsuccess = () => {
          if ((req.result?.[0] ?? 0) !== expected) {
            reject(stale);
            tx.abort();
            return;
          }
          table.put([expected + 1, payload], 1);
        };
        tx.oncomplete = () => resolve(expected + 1);
        tx.onabort = () => reject(tx.error);
      }),
  };
}

// Do not seed over an unreadable database or an invalid legacy export.
function decode(raw: string): Data {
  const d = JSON.parse(raw);
  const strings = (v: unknown) =>
    Array.isArray(v) && v.every((s) => typeof s === "string");
  const number = (n: number) => Number.isFinite(n) && n >= 0;
  const valid =
    d &&
    typeof d.dark === "boolean" &&
    strings(d.dirs) &&
    strings(d.pools) &&
    Array.isArray(d.items) &&
    d.items.every(
      (i: Data["items"][number]) =>
        i &&
        kinds.includes(i.kind) &&
        strings([
          i.id,
          i.title,
          i.note,
          i.date,
          i.dir,
          i.pool,
          i.project,
          i.created,
        ]) &&
        number(i.min) &&
        number(i.energy) &&
        typeof i.done === "boolean" &&
        typeof i.repeat === "boolean" &&
        (!i.checks || strings(i.checks)),
    ) &&
    Array.isArray(d.logs) &&
    d.logs.every(
      (l: Data["logs"][number]) =>
        l &&
        strings([l.id, l.title, l.tid, l.dir, l.note, l.next]) &&
        number(l.time) &&
        number(l.sec),
    ) &&
    (d.timer === null ||
      (d.timer &&
        number(d.timer.begin) &&
        number(d.timer.start) &&
        number(d.timer.ms) &&
        d.items.some(
          (i: Data["items"][number]) =>
            i.kind === "待办" && i.id === d.timer.id,
        )));
  if (!valid) throw new Error("无效的时光屿数据");
  return d;
}

export async function openWorkspace(store: Store, legacy: () => string | null) {
  let snapshot = await store.load();
  if (!snapshot) {
    const previous = legacy();
    const initial = previous === null ? seed() : decode(previous);
    const payload = JSON.stringify(initial);
    try {
      snapshot = [await store.save(0, payload), payload];
    } catch (e) {
      if (e !== stale) throw e;
      snapshot = await store.load();
      if (!snapshot) throw e;
    }
  }
  let [revision, saved] = snapshot;
  const initial = decode(saved);
  let pending = Promise.resolve();
  let dirty = false;
  return {
    name: store.name,
    initial,
    save(data: Data) {
      const payload = JSON.stringify(data);
      dirty = true;
      // Sequence rapid edits. After a failed write the next full snapshot
      // still includes earlier edits and uses the last committed revision.
      const next = pending
        .catch(() => {})
        .then(async () => {
          if (payload !== saved) {
            revision = await store.save(revision, payload);
            saved = payload;
          }
          if (pending === next) dirty = false;
        });
      pending = next;
      return next;
    },
    pending: () => dirty,
    flush: () => pending,
  };
}

export type Workspace = Awaited<ReturnType<typeof openWorkspace>>;

export async function connect() {
  const native = isTauri();
  const workspace = await openWorkspace(
    native ? sqlite : await browserStore(),
    () => (native ? null : localStorage.getItem(legacyKey)),
  );
  if (native && !/Android|iPhone|iPad/i.test(navigator.userAgent)) {
    await getCurrentWindow().onCloseRequested(async (event) => {
      try {
        await workspace.flush();
        if (workspace.pending() || (await closeToTray()))
          event.preventDefault();
      } catch {
        if (!window.confirm("还有未保存的修改。确定放弃这些修改并退出吗？"))
          event.preventDefault();
      }
    });
  } else {
    window.addEventListener("beforeunload", (event) => {
      if (workspace.pending()) {
        event.preventDefault();
        event.returnValue = true;
      }
    });
  }
  return workspace;
}
