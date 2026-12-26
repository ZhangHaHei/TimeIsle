import { invoke, isTauri } from "@tauri-apps/api/core";
import { closeToTray } from "./desktop";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { decode } from "./validate";
import { seed, type Data } from "./model";

export const legacyKey = "timeisle-prototype-v1";
export const stale = "stale_revision";
type Snapshot = [revision: number, payload: string];

export interface Store {
  name: string;
  load(): Promise<Snapshot | null>;
  recover?(revision: number, payload: string): Promise<void>;
  save(expected: number, payload: string): Promise<number>;
}

// Recovery is only offered for a known unreadable original. Transient
// failures and damaged recovery copies must not switch workspaces.
export class RecoveryAvailable extends Error {
  constructor(readonly restore: (payload: string) => Promise<void>) {
    super("unreadable_workspace");
  }
}

async function sqliteStore(): Promise<Store> {
  const recovered = await invoke<boolean>("recovered_workspace");
  return {
    name: recovered ? "SQLite · 恢复副本" : "SQLite",
    async load() {
      let row: Snapshot | null;
      try {
        row = await invoke("load_workspace", { recovered });
      } catch (e) {
        if (!recovered && (e === "empty_database" || e === "damaged_database"))
          throw new RecoveryAvailable((payload) =>
            invoke("recover_workspace", { expected: null, payload }),
          );
        throw e;
      }
      return row;
    },
    recover: recovered
      ? undefined
      : (expected, payload) =>
          invoke("recover_workspace", { expected, payload }),
    save: (expected, payload) =>
      invoke("save_workspace", { expected, payload, recovered }),
  };
}

function validRow(row: unknown): row is Snapshot {
  if (
    !Array.isArray(row) ||
    row.length !== 2 ||
    !Number.isSafeInteger(row[0]) ||
    row[0] < 1 ||
    typeof row[1] !== "string"
  )
    return false;
  return true;
}

function readable(row: unknown) {
  if (!validRow(row)) return false;
  try {
    decode(row[1]);
    return true;
  } catch {
    return false;
  }
}

const recoveryKey = "recovered";
function recoverBrowser(db: IDBDatabase, payload: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("workspace", "readwrite");
    const table = tx.objectStore("workspace");
    const original = table.openCursor(1);
    original.onsuccess = () => {
      if (!original.result || readable(original.result.value)) {
        reject(stale);
        tx.abort();
        return;
      }
      // add is exclusive even when two failed tabs confirm at the same time.
      table.add([1, payload], recoveryKey);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export function saveFailure(reason: unknown) {
  if (reason === stale)
    return "另一个窗口已修改数据。请导出当前修改后重新打开。";
  if (
    (reason instanceof DOMException && reason.name === "QuotaExceededError") ||
    reason === "storage_full"
  )
    return "本机存储空间不足，修改尚未保存。请先导出，再释放空间并重试。";
  return "写入失败，修改尚未保存。请先导出，再重试。";
}

async function browserStore(): Promise<Store> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("timeisle", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("workspace");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("数据库更新被其他页面阻止"));
  });
  db.onversionchange = () => db.close();
  const recovered = await new Promise<boolean>((resolve, reject) => {
    const tx = db.transaction("workspace");
    const req = tx.objectStore("workspace").count(recoveryKey);
    tx.oncomplete = () => resolve(req.result === 1);
    tx.onabort = () => reject(tx.error);
  });
  const key = recovered ? recoveryKey : 1;
  return {
    recover: recovered
      ? undefined
      : (_, payload) => recoverBrowser(db, payload),
    name: recovered ? "IndexedDB · 恢复副本" : "IndexedDB",
    load: () =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace");
        const req = tx.objectStore("workspace").openCursor(key);
        tx.oncomplete = () => {
          if (!req.result) return recovered ? reject(stale) : resolve(null);
          const row = req.result.value;
          if (!validRow(row))
            return reject(
              recovered
                ? new Error("恢复副本格式不正确")
                : new RecoveryAvailable((payload) =>
                    recoverBrowser(db, payload),
                  ),
            );
          resolve(row);
        };
        tx.onabort = () => reject(tx.error);
      }),
    save: (expected, payload) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace", "readwrite");
        const table = tx.objectStore("workspace");
        const active = table.count(recoveryKey);
        const req = table.get(key);
        req.onsuccess = () => {
          if (
            active.result !== Number(recovered) ||
            (req.result?.[0] ?? 0) !== expected
          ) {
            reject(stale);
            tx.abort();
            return;
          }
          try {
            table.put([expected + 1, payload], key);
          } catch (error) {
            reject(error);
            tx.abort();
          }
        };
        tx.oncomplete = () => resolve(expected + 1);
        tx.onabort = () => reject(tx.error);
      }),
  };
}

// Do not seed over an unreadable database or an invalid legacy export.
export async function openWorkspace(store: Store, legacy: () => string | null) {
  let snapshot = await store.load();
  let fresh = false;
  if (!snapshot) {
    const previous = legacy();
    const initial = previous === null ? seed() : decode(previous);
    const payload = JSON.stringify(initial);
    try {
      snapshot = [await store.save(0, payload), payload];
      fresh = previous === null;
    } catch (e) {
      if (e !== stale) throw e;
      snapshot = await store.load();
      if (!snapshot) throw e;
    }
  }
  let [revision, saved] = snapshot;
  let initial: Data;
  try {
    initial = decode(saved);
  } catch (error) {
    const recover = store.recover;
    if (recover)
      throw new RecoveryAvailable((payload) => recover(revision, payload));
    throw error;
  }
  let pending = Promise.resolve();
  let dirty = false;
  return {
    name: store.name,
    fresh,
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
    native ? await sqliteStore() : await browserStore(),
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
