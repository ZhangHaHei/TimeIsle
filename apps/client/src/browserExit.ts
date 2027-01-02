import { profileKey } from "./localProfiles";
import { diaryKey } from "./diaryVault";
import { clearBrowserLogins } from "./deviceVault";

export const legacyKey = "timeisle-prototype-v1";
export const revisionFloor = "cleared-revision";
const preferences = [
  "timeisle.guideHidden.v1",
  "timeisle.scenes.v1",
  "timeisle.visits.v1",
  "timeisle.focusSignals.v1",
  "timeisle.notificationPrivacy.v1",
  legacyKey,
];

export type BrowserExitMode = "credentials" | "clear" | { clearDiary: string };

export class BrowserExitError extends Error {
  constructor(
    message: string,
    readonly signedOut = false,
  ) {
    super(message);
  }
}

const pageKey = "timeisle-workspace";
const blocked = () =>
  new BrowserExitError("请先关闭其他时光屿页面，再重试退出。");

// Every hosted tab obtains this lease before reading any local data. The
// browser releases a crashed tab's lease without a heartbeat or expiry guess.
function holdPage(locks: LockManager) {
  return new Promise<() => Promise<void>>((acquired, reject) => {
    const held = locks.request(
      pageKey,
      { mode: "shared" },
      () =>
        new Promise<void>((release) =>
          acquired(async () => {
            release();
            await held;
          }),
        ),
    );
    held.catch(reject);
  });
}

export async function browserLease() {
  if (
    !window.isSecureContext ||
    !["https:", "http:"].includes(location.protocol)
  )
    return;
  const locks = navigator.locks;
  if (!locks) return;
  let release = await holdPage(locks);

  return async (exit: () => Promise<void>) => {
    // Serialize upgrades. Two tabs trying to leave simultaneously must never
    // both surrender their shared lease and each think the other has closed.
    await locks.request(
      "timeisle-exit",
      { ifAvailable: true },
      async (gate) => {
        if (!gate) throw blocked();
        await release();
        try {
          await locks.request(pageKey, { ifAvailable: true }, async (lock) => {
            if (!lock) throw blocked();
            await exit();
          });
        } catch (error) {
          if (!(error instanceof BrowserExitError && error.signedOut)) {
            try {
              release = await holdPage(locks);
            } catch {
              throw new BrowserExitError(
                "无法确认退出状态，请关闭其他页面，重新打开时光屿后检查登录与本机数据。",
                true,
              );
            }
          }
          throw error;
        }
      },
    );
  };
}

// Check once before forgetting credentials, then check again inside the
// transaction which removes both snapshots and all of their file records.
function current(
  db: IDBDatabase,
  revision: number,
  saved: string,
  clear: boolean,
  diary: string | undefined,
) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("workspace", clear ? "readwrite" : "readonly");
    const table = tx.objectStore("workspace");
    const copies = table.count("recovered");
    const localDiary = table.get(diaryKey);
    const row = table.get(1);
    row.onsuccess = () => {
      if (
        localDiary.result !== diary ||
        copies.result ||
        row.result?.[0] !== revision ||
        row.result?.[1] !== saved
      ) {
        reject(
          new BrowserExitError(
            "本机工作区已变化。请重新打开时光屿，核对内容后再试。",
          ),
        );
        tx.abort();
        return;
      }
      if (!clear) return;
      table.clear();
      // A numeric floor keeps stale pre-clear pages from matching a newly
      // seeded replacement at the same revision. No user data is retained.
      const marker = table.put(revision, revisionFloor);
      marker.onsuccess = () => {
        try {
          for (const key of preferences)
            localStorage.removeItem(profileKey(key));
        } catch {
          tx.abort();
        }
      };
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function exitBrowserStore(
  db: IDBDatabase,
  recovered: boolean,
  mode: BrowserExitMode,
  revision: number,
  saved: string,
) {
  const diary = typeof mode === "object" ? mode.clearDiary : undefined;
  if (mode !== "credentials") {
    if (recovered)
      throw new BrowserExitError(
        "正在使用恢复副本，无法清除原工作区。请先备份，或只退出登录。",
      );
    await current(db, revision, saved, false, diary);
  }

  // The vault and workspace are separate databases. Never remove the
  // workspace first or report a successful wipe if its transaction failed.
  await clearBrowserLogins();
  try {
    if (mode !== "credentials") await current(db, revision, saved, true, diary);
  } catch {
    throw new BrowserExitError(
      "已退出登录，但本机数据未清除。请重新打开时光屿，核对本机数据后再次清理。",
      true,
    );
  } finally {
    db.close();
  }
}
