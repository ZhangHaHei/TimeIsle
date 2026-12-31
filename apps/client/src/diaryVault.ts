import { base64Of, bytesOf } from "./files";

export const diaryKey = "private-diary-v1";
export const diaryBackupLimit = 16 * 1024 * 1024;

export type DiaryEntry = { day: string; text: string; updated: number };
export type DiarySession = {
  readonly entries: DiaryEntry[];
  readonly raw: string;
};

export class DiaryConflictError extends Error {
  constructor() {
    super("本机日记已更改或删除。请先另存加密备份，再重新打开日记。");
    this.name = "DiaryConflictError";
  }
}

const header = {
  format: "TimeIsleDiary",
  version: 1,
  kdf: "PBKDF2-SHA256",
  iterations: 600_000,
  cipher: "AES-256-GCM",
};
const utf8 = new TextEncoder();
const additionalData = utf8.encode(JSON.stringify(header));
type Secret = { key: CryptoKey; salt: string };
// Session objects can be inspected/serialized without exposing a CryptoKey.
// Never accept a replacement raw version supplied by a caller via object spread.
const secrets = new WeakMap<DiarySession, Secret>();
function secret(session: DiarySession) {
  const value = secrets.get(session);
  if (!value) throw Error("请重新解锁日记。");
  return value;
}
function openSession(entries: DiaryEntry[], raw: string, material: Secret) {
  const session = Object.freeze({ entries, raw });
  secrets.set(session, material);
  return session;
}

function sizeError() {
  return Error("加密日记文件不能超过 16 MiB。");
}
function formatError() {
  return Error("日记文件格式无效或版本不受支持。");
}
function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw formatError();
  }
}
function object(
  value: unknown,
  fields: string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}
function checkedEntries(input: unknown): DiaryEntry[] {
  if (!Array.isArray(input)) throw formatError();
  const days = new Set<string>();
  const entries: DiaryEntry[] = [];
  let chars = 0;
  for (const row of input) {
    if (!object(row, ["day", "text", "updated"])) throw formatError();
    const { day, text, updated } = row;
    if (
      typeof day !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      day.startsWith("0000") ||
      !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day
    )
      throw Error("日记日期无效。");
    if (days.has(day)) throw Error("日记包含重复日期。");
    days.add(day);
    if (typeof text !== "string" || text.length > 30_000 || !text.trim())
      throw Error("日记内容不能为空，每天最多 30000 个字符。");
    if (
      typeof updated !== "number" ||
      !Number.isSafeInteger(updated) ||
      updated < 0 ||
      !Number.isFinite(+new Date(updated))
    )
      throw Error("日记更新时间无效。");
    chars += text.length;
    if (chars > diaryBackupLimit) throw sizeError();
    entries.push({ day, text, updated });
  }
  return entries;
}
function decode(value: unknown, length?: number) {
  if (
    typeof value !== "string" ||
    (length && value.length !== 4 * Math.ceil(length / 3))
  )
    throw formatError();
  try {
    const binary = atob(value);
    if (
      btoa(binary) !== value ||
      (length ? binary.length !== length : binary.length < 18)
    )
      throw formatError();
    return bytesOf(binary);
  } catch {
    throw formatError();
  }
}

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<Secret> {
  if (
    typeof password !== "string" ||
    password.length > 512 ||
    !password.trim() ||
    /[\uD800-\uDFFF]/u.test(password) ||
    Array.from(password).length < 12 ||
    Array.from(password).length > 256
  )
    throw Error("请使用 12 到 256 个字符的日记密码，不能全为空格。");
  if (!globalThis.crypto?.subtle)
    throw Error("此环境不支持日记加密，请使用 HTTPS 或本机应用。");
  const base = await crypto.subtle.importKey(
    "raw",
    utf8.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: header.iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { key, salt: base64Of(salt) };
}

export async function unlockDiary(
  raw: string,
  password: string,
): Promise<DiarySession> {
  if (typeof raw !== "string") throw formatError();
  if (
    raw.length > diaryBackupLimit ||
    utf8.encode(raw).length > diaryBackupLimit
  )
    throw sizeError();
  const file = parse(raw);
  if (
    !object(file, [...Object.keys(header), "salt", "iv", "ciphertext"]) ||
    !Object.entries(header).every(([key, value]) => file[key] === value)
  )
    throw formatError();
  const salt = decode(file.salt, 16);
  const iv = decode(file.iv, 12);
  const ciphertext = decode(file.ciphertext);
  const material = await derive(password, salt);
  let text: string;
  try {
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData, tagLength: 128 },
      material.key,
      ciphertext,
    );
    text = new TextDecoder("utf-8", { fatal: true }).decode(decrypted);
  } catch {
    throw Error("密码不正确或日记文件已损坏。");
  }
  return openSession(checkedEntries(parse(text)), raw, material);
}

async function seal(
  material: Secret,
  entries: DiaryEntry[],
): Promise<DiarySession> {
  const checked = checkedEntries(entries);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = utf8.encode(JSON.stringify(checked));
  const file = {
    ...header,
    salt: material.salt,
    iv: base64Of(iv),
    ciphertext: "",
  };
  // The outer JSON is ASCII. Include the GCM tag and Base64 padding in the limit.
  if (
    JSON.stringify(file).length + 4 * Math.ceil((payload.length + 16) / 3) >
    diaryBackupLimit
  )
    throw sizeError();
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 },
    material.key,
    payload,
  );
  file.ciphertext = base64Of(new Uint8Array(ciphertext));
  return openSession(checked, JSON.stringify(file), material);
}

export async function sealDiary(
  session: DiarySession,
  entries: DiaryEntry[],
): Promise<string> {
  return (await seal(secret(session), entries)).raw;
}

type Write = { expected: string | null; next: string | null };
async function transact(write?: Write): Promise<string | null> {
  let db: IDBDatabase | undefined;
  try {
    const connection = await new Promise<IDBDatabase>((resolve, reject) => {
      let blocked = false;
      const request = indexedDB.open("timeisle", 1);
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
      const read = store.getAll(diaryKey);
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
        if (write.next === null) store.delete(diaryKey);
        else store.put(write.next, diaryKey);
      };
      tx.oncomplete = () =>
        conflict ? reject(new DiaryConflictError()) : resolve(current);
      tx.onabort = () => reject(tx.error);
    });
  } catch (error) {
    if (error instanceof DiaryConflictError) throw error;
    throw Error(
      write
        ? "无法保存日记，请检查可用空间和存储权限。"
        : "无法读取本机日记，请检查存储权限或关闭其他页面后重试。",
    );
  } finally {
    db?.close();
  }
}

// Locked views can back up even a malformed string byte for byte without opening it.
export async function readDiary(): Promise<string | null> {
  return transact();
}

async function initialize(
  password: string,
  entries: DiaryEntry[],
): Promise<DiarySession> {
  const material = await derive(
    password,
    crypto.getRandomValues(new Uint8Array(16)),
  );
  const session = await seal(material, entries);
  await transact({ expected: null, next: session.raw });
  return session;
}

export async function createDiary(password: string): Promise<DiarySession> {
  return initialize(password, []);
}

export async function saveDiary(
  session: DiarySession,
  entries: DiaryEntry[],
): Promise<DiarySession> {
  const next = await seal(secret(session), entries);
  await transact({ expected: session.raw, next: next.raw });
  return next;
}

export async function importDiary(
  raw: string,
  password: string,
): Promise<DiarySession> {
  const unlocked = await unlockDiary(raw, password);
  // Re-key every import. Reinstalling an old ciphertext would make stale editors
  // from before deletion eligible to overwrite the restored diary.
  return initialize(password, unlocked.entries);
}

export async function deleteDiary(session: DiarySession): Promise<void> {
  secret(session);
  await transact({ expected: session.raw, next: null });
}
