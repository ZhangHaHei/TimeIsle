import { privateRecord, PrivateRecordConflict } from "./privateRecord";

// The verifier is local UI access control. Workspace records are not encrypted by it.
export const lockKey = "app-lock-v1";
export const idleLimit = 5 * 60 * 1000;
const utf8 = new TextEncoder();
const label = utf8.encode("TimeIsle:local-app-lock:v1");
const invalid = "应用锁记录不可用，请先检查本机存储。";
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 8 || password.length > 512 || !password.trim())
    throw Error("请输入 8 至 512 个字符的应用锁密码。");
  const material = await crypto.subtle.importKey(
    "raw",
    utf8.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    material,
    { name: "HMAC", length: 256, hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
export async function makeLock(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(password, salt);
  const proof = await crypto.subtle.sign("HMAC", key, label);
  return JSON.stringify({
    version: 1,
    salt: Array.from(salt),
    proof: Array.from(new Uint8Array(proof)),
  });
}
function decode(raw: string) {
  function valid(a: unknown, n: number): a is number[] {
    return (
      Array.isArray(a) &&
      a.length === n &&
      a.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)
    );
  }
  try {
    if (raw.length > 512) throw Error();
    const data = JSON.parse(raw);
    if (data.version !== 1 || !valid(data.salt, 16) || !valid(data.proof, 32))
      throw Error();
    return {
      salt: new Uint8Array(data.salt),
      proof: new Uint8Array(data.proof),
    };
  } catch {
    throw Error(invalid);
  }
}
export async function verifyLock(raw: string, password: string) {
  const { salt, proof } = decode(raw);
  if (
    !(await crypto.subtle.verify(
      "HMAC",
      await derive(password, salt),
      proof,
      label,
    ))
  )
    throw Error("应用锁密码不正确，请重试。");
}
export async function readLock() {
  const raw = await privateRecord(lockKey);
  if (raw !== null) decode(raw);
  return raw;
}
export async function updateLock(expected: string | null, next: string | null) {
  if (next !== null) decode(next);
  try {
    await privateRecord(lockKey, { expected, next });
  } catch (err) {
    if (err instanceof PrivateRecordConflict)
      throw Error("应用锁已在其他窗口更改，请重新核对。");
    throw Error("应用锁未能保存，请检查本机存储后重试。");
  }
}
