// A profile is fixed for the lifetime of a document. Never pick a database
// from the URL or from a mutable active-id preference during an async write.
import type { browserLease } from "./browserExit";
type Lease = Awaited<ReturnType<typeof browserLease>>;
type Profile = { id: string; name: string };
export type Directory = { active: string; profiles: Profile[] };
const primary = { id: "default", name: "默认工作区" };
const initial: Directory = { active: primary.id, profiles: [primary] };
let directory = initial;
let lease: Lease;
export const currentProfile = () =>
  directory.profiles.find((p) => p.id === directory.active)!;
export const profiles = () => directory.profiles;
export const isPrimary = () => directory.active === primary.id;
export const profileKey = (key: string) =>
  isPrimary() ? key : key + "." + directory.active;
export const supportsSwitch = () => !!lease;

const validId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const normalized = (name: string) =>
  name.normalize("NFKC").trim().toLowerCase();
function validName(name: string) {
  return (
    typeof name === "string" &&
    name.length <= 36 &&
    !!normalized(name) &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name)
  );
}
export function parseDirectory(value: unknown): Directory {
  if (value === undefined) return initial;
  const catalog = value as Directory;
  const names = new Set<string>(),
    ids = new Set<string>();
  const bad = () => Error("无法核对本机工作区目录，未打开任何工作区。");
  if (
    !Array.isArray(catalog?.profiles) ||
    catalog.profiles[0]?.id !== primary.id
  )
    throw bad();
  for (const entry of catalog.profiles) {
    if (
      !entry ||
      typeof entry.id !== "string" ||
      !(entry.id === primary.id || validId.test(entry.id)) ||
      !validName(entry.name) ||
      names.has(normalized(entry.name)) ||
      ids.has(entry.id)
    )
      throw bad();
    names.add(normalized(entry.name));
    ids.add(entry.id);
  }
  if (!ids.has(catalog.active)) throw bad();
  return catalog;
}
export function selectProfile(
  from: Directory,
  choice: { id: string } | { name: string },
): Directory {
  if ("id" in choice) {
    if (
      choice.id === from.active ||
      !from.profiles.some((p) => p.id === choice.id)
    )
      throw Error("请重新选择工作区。");
    return { ...from, active: choice.id };
  }
  const name = choice.name.trim();
  if (!validName(name)) throw Error("请输入 1 至 36 个字符的工作区名称。");
  if (from.profiles.some((p) => normalized(p.name) === normalized(name)))
    throw Error("此名称已被使用。");
  const id = crypto.randomUUID();
  return { active: id, profiles: [...from.profiles, { id, name }] };
}

// Only public labels and random local identifiers live here. This is kept
// outside all workspace stores so a scoped sign-out never clears another.
async function catalog(next?: Directory, guard?: () => boolean) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("timeisle-profiles", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("directory");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<Directory>((resolve, reject) => {
      const tx = db.transaction("directory", next ? "readwrite" : "readonly");
      const store = tx.objectStore("directory");
      const get = store.get("current");
      let value: Directory;
      get.onsuccess = () => {
        try {
          value = parseDirectory(get.result);
          if (!next) return;
          if (!guard?.() || JSON.stringify(value) !== JSON.stringify(directory))
            throw Error("工作区状态已变化，请重新核对后再试。");
          store.put(next, "current");
        } catch (e) {
          reject(e);
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function prepareProfiles(held: Lease) {
  directory = await catalog();
  lease = held;
}
export async function switchProfile(
  choice: { id: string } | { name: string },
  guard: () => boolean,
) {
  if (!lease) throw Error("此浏览器不支持安全切换工作区。");
  const next = selectProfile(directory, choice);
  await lease(async () => {
    await catalog(next, guard);
  });
  // No references, credentials, invitation fragments or drafts survive this boundary.
  document.documentElement.dataset.appLocked = "true";
  window.history.replaceState(null, "", location.pathname);
  location.reload();
}
