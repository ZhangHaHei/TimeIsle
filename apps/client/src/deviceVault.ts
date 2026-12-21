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

// This database never enters the workspace, recovery points, exports or sync.
async function transact(update?: Entry | null): Promise<Entry | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("timeisle-device", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("login");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(
        "login",
        update === undefined ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("login");
      if (update) store.put(update, 1);
      if (update === null) store.delete(1);
      const request = store.get(1);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function remember(session: Session) {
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
  await transact({ key, iv, ciphertext });
}

export async function restore(point: SyncPoint): Promise<Session | null> {
  const entry = await transact();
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
export const forget = () => transact(null);
