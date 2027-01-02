import { profileKey } from "./localProfiles";
import type { SyncPoint } from "./model";

export type Session = Pick<SyncPoint, "endpoint" | "space"> & {
  token: string;
  remembered: boolean;
};
type Entry = {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};
const encoder = new TextEncoder();
function context(point: Pick<Session, "endpoint" | "space">) {
  return encoder.encode(JSON.stringify([point.endpoint, point.space]));
}

// Prevent a late encryption callback or an old sign-out from modifying the
// next user's saved logins. A new page starts a new module instance.
let signedOut = false;

// This database never enters the workspace, recovery points, exports or sync.
async function transact(
  update?: Entry | null | "exit",
  slot = 1,
): Promise<Entry | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(profileKey("timeisle-device"), 1);
    req.onupgradeneeded = () => req.result.createObjectStore("login");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    // Check after opening the database. All earlier transactions on this
    // store finish before the exclusive login clear, including pending writes.
    if (signedOut && update !== "exit") throw Error("此页面已退出");
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        "login",
        update === undefined ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("login");
      if (update === "exit") store.clear();
      else if (update) store.put(update, slot);
      if (update === null) store.delete(slot);
      const request = store.get(slot);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearBrowserLogins() {
  if (signedOut) throw Error("此页面已退出");
  signedOut = true;
  try {
    await transact("exit");
  } catch (error) {
    signedOut = false;
    throw error;
  }
}

async function save(session: Session, slot: number) {
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: context(session) },
    key,
    encoder.encode(session.token),
  );
  await transact({ key, iv, ciphertext }, slot);
}

async function load(
  point: Pick<Session, "endpoint" | "space">,
  slot: number,
): Promise<Session | null> {
  const entry = await transact(undefined, slot);
  if (!entry) return null;
  const token = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: entry.iv, additionalData: context(point) },
    entry.key,
    entry.ciphertext,
  );
  return {
    endpoint: point.endpoint,
    space: point.space,
    token: new TextDecoder().decode(token),
    remembered: true,
  };
}
export const remember = (session: Session) => save(session, 1);
export const restore = (point: SyncPoint) => load(point, 1);
export const forget = () => transact(null);

// A web management login never enables background sync. Bind it to this origin.
const webPoint = () => ({
  endpoint: location.origin,
  space: "web-device-management",
});
export const saveManager = (token: string) =>
  save({ ...webPoint(), token, remembered: true }, 2);
export const loadManager = async () => (await load(webPoint(), 2))?.token;
export const forgetManager = () => transact(null, 2);
