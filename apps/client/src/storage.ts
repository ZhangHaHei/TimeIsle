import { clearSamples } from "./growth";
import { isPrimary, profileKey } from "./localProfiles";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { closeToTray } from "./desktop";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  base64Of,
  originalChanges,
  useOriginalStore,
  type OriginalChanges,
} from "./files";
import { decode } from "./validate";
import { seed, type Data } from "./model";

import {
  browserLease,
  BrowserExitError,
  exitBrowserStore,
  legacyKey,
  revisionFloor,
  type BrowserExitMode,
} from "./browserExit";
export { BrowserExitError, legacyKey };
export const stale = "stale_revision";
type Snapshot = [revision: number, payload: string];

export interface Store {
  name: string;
  load(): Promise<Snapshot | null>;
  exitBrowser?(
    mode: BrowserExitMode,
    revision: number,
    saved: string,
  ): Promise<void>;
  original?(key: string, share?: string): Promise<Blob | undefined>;
  originalSizes?(keys: string[]): Promise<Map<string, number>>;
  recover?(
    revision: number,
    payload: string,
    files: OriginalChanges,
  ): Promise<void>;
  save(
    expected: number,
    payload: string,
    files: OriginalChanges,
  ): Promise<number>;
}

// Recovery is only offered for a known unreadable original. Transient
// failures and damaged recovery copies must not switch workspaces.
export class RecoveryAvailable extends Error {
  constructor(
    readonly restore: (
      payload: string,
      files: OriginalChanges,
    ) => Promise<void>,
  ) {
    super("unreadable_workspace");
  }
}

async function nativeFiles(files: OriginalChanges) {
  const originals: Record<string, string> = {};
  for (const [key, blob] of files.writes)
    originals[key] = base64Of(new Uint8Array(await blob.arrayBuffer()));
  return { originals, keep: files.keep, queued: files.queued };
}
async function sqliteStore(): Promise<Store> {
  const recovered = await invoke<boolean>("recovered_workspace");
  return {
    name: recovered ? "SQLite · 恢复副本" : "SQLite",
    async originalSizes() {
      return new Map(
        await invoke<[string, number][]>("original_sizes", { recovered }),
      );
    },
    async original(key, share) {
      const raw = await invoke<ArrayBuffer | null>("load_original", {
        key,
        share,
        recovered,
      });
      if (!raw) return undefined;
      const blob = new Blob([
        raw instanceof ArrayBuffer ? raw : new Uint8Array(raw),
      ]);
      return blob.size ? blob : undefined;
    },
    async load() {
      let row: Snapshot | null;
      try {
        row = await invoke("load_workspace", { recovered });
      } catch (e) {
        if (!recovered && (e === "empty_database" || e === "damaged_database"))
          throw new RecoveryAvailable(async (payload, files) =>
            invoke("recover_workspace", {
              expected: null,
              payload,
              ...(await nativeFiles(files)),
            }),
          );
        throw e;
      }
      return row;
    },
    recover: recovered
      ? undefined
      : async (expected, payload, files) =>
          invoke("recover_workspace", {
            expected,
            payload,
            ...(await nativeFiles(files)),
          }),
    save: async (expected, payload, files) =>
      invoke("save_workspace", {
        expected,
        payload,
        recovered,
        ...(await nativeFiles(files)),
      }),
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
// Keep binary records in the same transaction as the revision check. The
// recovery workspace has a distinct namespace and never sweeps the original.
function saveOriginals(
  table: IDBObjectStore,
  recovered: boolean,
  files: OriginalChanges,
) {
  const prefix = recovered ? "restored-file/" : "file/";
  const keep = new Set(files.keep);
  const keys = table.getAllKeys(IDBKeyRange.bound(prefix, prefix + "~"));
  keys.onsuccess = () => {
    for (const key of keys.result) {
      const sha = String(key).slice(prefix.length);
      if (!keep.delete(sha)) table.delete(key);
    }
    for (const key of keep)
      if (!files.writes.has(key)) {
        table.transaction.abort();
        return;
      }
    for (const [key, blob] of files.writes) table.put(blob, prefix + key);
  };
}
function recoverBrowser(
  db: IDBDatabase,
  payload: string,
  files: OriginalChanges,
): Promise<void> {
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
      saveOriginals(table, true, files);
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
    return "本机存储空间不足，修改尚未保存。请保留窗口，先导出修改，再腾出设备空间并重试。请勿清除应用或站点数据。";
  return "写入失败，修改尚未保存。请先导出，再重试。";
}

async function browserStore(
  lease: Awaited<ReturnType<typeof browserLease>>,
): Promise<Store> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(profileKey("timeisle"), 1);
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
    exitBrowser: lease
      ? (mode, revision, saved) =>
          lease(() => exitBrowserStore(db, recovered, mode, revision, saved))
      : undefined,
    recover: recovered
      ? undefined
      : (_, payload, files) => recoverBrowser(db, payload, files),
    // Read Blob metadata in one transaction. No file text or binary is decoded.
    originalSizes: (keys) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace");
        const table = tx.objectStore("workspace");
        const result = new Map<string, number>();
        const prefix = recovered ? "restored-file/" : "file/";
        for (const sha of keys) {
          const req = table.get(prefix + sha);
          req.onsuccess = () => {
            if (req.result !== undefined)
              result.set(
                sha,
                req.result instanceof Blob ? req.result.size : -1,
              );
          };
        }
        tx.oncomplete = () => resolve(result);
        tx.onabort = () => reject(tx.error);
      }),
    original: (sha) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace");
        const req = tx
          .objectStore("workspace")
          .get((recovered ? "restored-file/" : "file/") + sha);
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      }),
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
                : new RecoveryAvailable((payload, files) =>
                    recoverBrowser(db, payload, files),
                  ),
            );
          resolve(row);
        };
        tx.onabort = () => reject(tx.error);
      }),
    save: (expected, payload, files) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction("workspace", "readwrite");
        const table = tx.objectStore("workspace");
        const active = table.count(recoveryKey);
        const floor = expected === 0 ? table.get(revisionFloor) : null;
        let next = expected + 1;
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
            if (floor?.result !== undefined) {
              next = floor.result + 1;
              if (!Number.isSafeInteger(next) || next <= 1) throw stale;
              table.delete(revisionFloor);
            }
            saveOriginals(table, recovered, files);
            table.put([next, payload], key);
          } catch (error) {
            reject(error);
            tx.abort();
          }
        };
        tx.oncomplete = () => resolve(next);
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
    const initial =
      previous !== null
        ? decode(previous)
        : isPrimary()
          ? seed()
          : clearSamples(seed());
    const payload = JSON.stringify(initial);
    try {
      snapshot = [
        await store.save(0, payload, originalChanges(initial)),
        payload,
      ];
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
      throw new RecoveryAvailable((payload, files) =>
        recover(revision, payload, files),
      );
    throw error;
  }
  let pending = Promise.resolve();
  let dirty = false;
  let exiting = false;
  return {
    name: store.name,
    async exitBrowser(mode: BrowserExitMode) {
      if (!store.exitBrowser)
        throw new BrowserExitError(
          "此环境无法安全清理。请分别退出管理与同步登录，关闭所有时光屿页面后检查站点数据。",
        );
      if (dirty)
        throw new BrowserExitError("还有未保存的更改。请先保存到本机。");
      if (exiting) throw new BrowserExitError("此页面正在退出或已经退出。");
      exiting = true;
      try {
        await store.exitBrowser(mode, revision, saved);
      } catch (e) {
        exiting = e instanceof BrowserExitError && e.signedOut;
        if (e instanceof BrowserExitError) throw e;
        throw new BrowserExitError(
          "退出未完成，请检查浏览器的存储权限后重试。",
        );
      }
    },
    async originalSizes(keys: string[]) {
      if (!store.originalSizes) throw Error("本机存储不支持检查附件");
      return store.originalSizes(keys);
    },
    fresh,
    initial,
    save(data: Data) {
      if (exiting) return Promise.reject(stale);
      const payload = JSON.stringify(data);
      dirty = true;
      // Sequence rapid edits. After a failed write the next full snapshot
      // still includes earlier edits and uses the last committed revision.
      const next = pending
        .catch(() => {})
        .then(async () => {
          if (payload !== saved) {
            const changes = originalChanges(data);
            revision = await store.save(revision, payload, changes);
            changes.release();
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

export async function connect(
  lease?: Awaited<ReturnType<typeof browserLease>>,
) {
  const native = isTauri();
  const store = native ? await sqliteStore() : await browserStore(lease);
  useOriginalStore(store.original);
  const workspace = await openWorkspace(store, () =>
    native || !isPrimary() ? null : localStorage.getItem(legacyKey),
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
