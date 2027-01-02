import { profileKey } from "./localProfiles";
export type Write = { expected: string | null; next: string | null };
export class PrivateRecordConflict extends Error {}
export async function privateRecord(
  key: string,
  write?: Write,
): Promise<string | null> {
  let db: IDBDatabase | undefined;
  try {
    const connection = await new Promise<IDBDatabase>((resolve, reject) => {
      let blocked = false;
      const request = indexedDB.open(profileKey("timeisle"), 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("workspace");
      request.onblocked = () => {
        blocked = true;
        reject();
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () =>
        blocked ? request.result.close() : resolve(request.result);
    });
    db = connection;
    db.onversionchange = () => connection.close();
    // Do all crypto before starting this transaction. A read-write transaction
    // serializes both the exact comparison and its write across all tabs.
    return await new Promise<string | null>((resolve, reject) => {
      const tx = connection.transaction(
        "workspace",
        write ? "readwrite" : "readonly",
      );
      const store = tx.objectStore("workspace");
      const read = store.getAll(key);
      let current: string | null = null;
      let conflict = false;
      read.onsuccess = () => {
        if (read.result.length) {
          if (typeof read.result[0] !== "string") {
            tx.abort();
            return;
          }
          current = read.result[0];
        }
        if (!write) return;
        if (write.expected !== current) {
          conflict = true;
          return;
        }
        if (write.next === null) store.delete(key);
        else store.put(write.next, key);
      };
      tx.oncomplete = () =>
        conflict ? reject(new PrivateRecordConflict()) : resolve(current);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db?.close();
  }
}
