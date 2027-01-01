import type { Item, Data, Snapshot } from "./model";

export type InlineFile = { name: string; body: string };
export type Original = { name: string; size: number; sha256: string };
export type ItemFile = InlineFile | Original;
export const originalLimit = 64 * 1024 * 1024;
export const workspaceLimit = 128 * 1024 * 1024;
const hashPattern = /^[a-f0-9]{64}$/;

export const fileCount = 8;
const maxBytes = 4 * 1024 * 1024;
export const maxEncodedBytes = Math.ceil(maxBytes / 3) * 4;
const signatures = new Map([
  ["pdf", "%PDF-"],
  ["png", "\x89PNG\r\n\x1a\n"],
  ["jpg", "\xff\xd8\xff"],
  ["jpeg", "\xff\xd8\xff"],
  ["webp", "RIFF"],
  ["docx", "PK\x03\x04"],
  ["xlsx", "PK\x03\x04"],
  ["pptx", "PK\x03\x04"],
  ["md", ""],
  ["txt", ""],
]);
export const fileAccept = [...signatures.keys()].map((x) => "." + x).join(",");

function extension(name: string) {
  const dot = name.lastIndexOf(".");
  if (
    name.length > 240 ||
    [...name].length > 120 ||
    dot < 1 ||
    !/[^.\p{White_Space}]/u.test(name.slice(0, dot)) ||
    /^\p{White_Space}|\p{White_Space}$/u.test(name) ||
    /[\p{Cc}\p{Cs}\p{Bidi_Control}\ufeff<>:"/\\|?*]/u.test(name) ||
    /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])\p{White_Space}*\./iu.test(
      name,
    )
  )
    return "";
  const suffix = name.slice(dot + 1);
  return /^[a-z]+$/i.test(suffix) ? suffix.toLowerCase() : "";
}

export function bytesOf(binary: string) {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Check the declared format without rendering documents or opening ZIP entries.
function matchesFormat(ext: string, binary: string) {
  const signature = signatures.get(ext);
  if (signature === undefined) return false;
  if (signature)
    return (
      binary.startsWith(signature) &&
      (ext !== "webp" || binary.slice(8, 12) === "WEBP")
    );
  if (binary.includes("\0")) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytesOf(binary));
    return true;
  } catch {
    return false;
  }
}

export function validFiles(value: unknown): value is ItemFile[] {
  if (!Array.isArray(value) || !value.length || value.length > fileCount)
    return false;
  const seen = new Set<string>();
  const inline = new Set<string>();
  for (const file of value) {
    if (
      !file ||
      typeof file !== "object" ||
      Array.isArray(file) ||
      !Object.hasOwn(file, "name") ||
      typeof file.name !== "string"
    )
      return false;
    if (Object.hasOwn(file, "sha256")) {
      if (
        Object.keys(file).length !== 3 ||
        !Object.hasOwn(file, "size") ||
        !Number.isSafeInteger(file.size) ||
        file.size < 1 ||
        file.size > originalLimit ||
        !signatures.has(extension(file.name)) ||
        typeof file.sha256 !== "string" ||
        !hashPattern.test(file.sha256) ||
        seen.has(file.sha256)
      )
        return false;
      seen.add(file.sha256);
      continue;
    }
    if (Object.keys(file).length !== 2 || !Object.hasOwn(file, "body"))
      return false;
    const { name, body } = file;
    if (
      typeof name !== "string" ||
      typeof body !== "string" ||
      !body.length ||
      body.length > maxEncodedBytes ||
      inline.has(body)
    )
      return false;
    try {
      const binary = atob(body);
      if (
        binary.length > maxBytes ||
        btoa(binary) !== body ||
        !matchesFormat(extension(name), binary)
      )
        return false;
    } catch {
      return false;
    }
    inline.add(body);
  }
  return true;
}

export function base64Of(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
export async function hashBytes(buffer: ArrayBuffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}

// A draft or sync preview keeps its own bytes. Cancelling it never writes to disk.
const pending = new WeakMap<Original, Blob>();
// A native share already has durable bytes. Keep the private queue id out of
// items, sync payloads and backups. SQLite imports directly from the queue.
const queued = new WeakMap<Original, string>();

export function hasPendingOriginal(file: Original) {
  return pending.has(file) || queued.has(file);
}
export function markQueued(refs: Original[], id: string) {
  for (const ref of refs) queued.set(ref, id);
}
let load:
  ((key: string, share?: string) => Promise<Blob | undefined>) | undefined;
export function useOriginalStore(reader: typeof load) {
  load = reader;
}
export function groupOriginals(items: Item[]) {
  const groups = new Map<string, Original[]>();
  for (const i of items)
    for (const f of i.files ?? [])
      if ("sha256" in f) {
        const group = groups.get(f.sha256);
        if (group) group.push(f);
        else groups.set(f.sha256, [f]);
      }
  return groups;
}
export function originalSize(items: Item[]) {
  const groups = groupOriginals(items);
  let total = 0;
  for (const group of groups.values()) {
    if (group.some((f) => f.size !== group[0].size)) return Infinity;
    total += group[0].size;
  }
  return groups.size > 8192 ? Infinity : total;
}

async function checkType(file: Original, blob: Blob) {
  const ext = extension(file.name);
  if (!signatures.has(ext) || blob.size !== file.size)
    throw Error("附件信息不符 · " + file.name);
  if (ext === "txt" || ext === "md") {
    const reader = blob.stream().getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (decoder.decode(value, { stream: true }).includes("\0"))
          throw Error();
      }
      decoder.decode();
    } catch {
      throw Error(file.name + " 需要使用 UTF-8 纯文本。");
    } finally {
      reader.releaseLock();
    }
  } else {
    const header = String.fromCharCode(
      ...new Uint8Array(await blob.slice(0, 12).arrayBuffer()),
    );
    if (!matchesFormat(ext, header))
      throw Error(file.name + " 的内容与扩展名不符。");
  }
}

export async function verifyOriginal(refs: Original[], blob: Blob) {
  if (
    blob.size !== refs[0].size ||
    (await hashBytes(await blob.arrayBuffer())) !== refs[0].sha256
  )
    throw Error("附件原件校验失败 · " + refs[0].name);
  const types = new Set<string>();
  for (const f of refs) {
    if (f.size !== blob.size || f.sha256 !== refs[0].sha256)
      throw Error("附件信息不一致");
    const ext = extension(f.name);
    if (!types.has(ext)) await checkType(f, blob);
    types.add(ext);
  }
}
export async function bindOriginal(refs: Original[], blob: Blob) {
  await verifyOriginal(refs, blob);
  for (const f of refs) pending.set(f, blob);
}
export async function localOriginal(refs: Original[]) {
  for (const f of refs) if (pending.has(f)) return pending.get(f)!;
  const source = refs.find((f) => queued.has(f));
  return load?.(refs[0].sha256, source && queued.get(source));
}
export async function originalBlob(refs: Original[]) {
  const blob = await localOriginal(refs);
  if (!blob) throw Error("缺少附件原件，请从备份恢复 · " + refs[0].name);
  await verifyOriginal(refs, blob);
  return blob;
}

// JSON validation returns fresh objects, so preserve verified draft bytes explicitly.
export function carryOriginals(source: Snapshot, target: Snapshot) {
  const groups = groupOriginals(source.items);
  for (const [key, refs] of groupOriginals(target.items)) {
    const old = groups.get(key)?.find((f) => pending.has(f));
    if (old) for (const f of refs) pending.set(f, pending.get(old)!);
    const staged = groups.get(key)?.find((f) => queued.has(f));
    if (staged) markQueued(refs, queued.get(staged)!);
  }
}
export function workspaceOriginals(data: Data) {
  return groupOriginals([
    ...data.items,
    ...(data.local?.recovery?.items ?? []),
    ...(data.local?.sync?.base?.items ?? []),
    ...(data.trash ?? []).flatMap((e) => ("item" in e ? [e.item] : [])),
  ]);
}
export function localCache(data: Data) {
  const prefs = data.cache;
  if (!prefs || !Object.keys(prefs.remote).length) return data;
  const groups = workspaceOriginals(data);
  const entries = Object.entries(prefs.remote).filter(([key]) => {
    const refs = groups.get(key);
    return refs && !refs.some(hasPendingOriginal);
  });
  return entries.length === Object.keys(prefs.remote).length
    ? data
    : { ...data, cache: { ...prefs, remote: Object.fromEntries(entries) } };
}
export function originalChanges(data: Data) {
  const groups = workspaceOriginals(data);
  const writes = new Map<string, Blob>();
  const batches: Record<string, string> = {};
  for (const [key, refs] of groups) {
    const draft = refs.find((f) => pending.has(f));
    if (draft) writes.set(key, pending.get(draft)!);
    else {
      const source = refs.find((f) => queued.has(f));
      if (source) batches[key] = queued.get(source)!;
    }
  }
  return {
    keep: [...groups.keys()].filter(
      (key) => !data.cache?.remote[key] || writes.has(key) || batches[key],
    ),
    writes,
    queued: batches,
    release() {
      for (const refs of groups.values())
        for (const f of refs) {
          pending.delete(f);
          queued.delete(f);
        }
    },
  };
}
export type OriginalChanges = ReturnType<typeof originalChanges>;

async function readFile(file: File): Promise<Original> {
  const { name } = file;
  const ext = extension(name);
  if (!ext) throw Error("文件名无效，请用简短的常规文件名并保留扩展名。");
  if (!signatures.has(ext)) throw Error(name + " 的格式暂不支持。");
  if (!file.size) throw Error(name + " 是空文件。");
  if (file.size > originalLimit) throw Error(name + " 超过 64 MiB。");
  let buffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw Error(name + " 无法读取，请检查文件权限。");
  }
  if (buffer.byteLength !== file.size) throw Error(name + " 读取不完整。");
  const result = { name, size: file.size, sha256: await hashBytes(buffer) };
  const blob = new Blob([buffer]);
  await checkType(result, blob);
  pending.set(result, blob);
  return result;
}

export async function addFiles(existing: ItemFile[], selected: File[]) {
  if (selected.length > fileCount) throw Error("每次最多选择 8 个文件。");
  const files = [...existing];
  const seen = new Set<string>();
  for (const row of files)
    seen.add(
      "sha256" in row
        ? row.sha256
        : await hashBytes(bytesOf(atob(row.body)).buffer),
    );
  let skipped = 0;
  let size = files.reduce((sum, f) => sum + ("size" in f ? f.size : 0), 0);
  for (const input of selected) {
    const file = await readFile(input);
    if (seen.has(file.sha256)) {
      skipped++;
      continue;
    }
    if (files.length >= fileCount) throw Error("每条最多添加 8 个附件。");
    if ((size += file.size) > workspaceLimit)
      throw Error("原件合计超过 128 MiB。");
    seen.add(file.sha256);
    files.push(file);
  }
  return { files, skipped };
}

export function fileSize(file: ItemFile) {
  if ("size" in file) return file.size;
  const { body } = file;
  return (
    body.length * 0.75 - (body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0)
  );
}

export function fileIdentity(file: ItemFile) {
  return "body" in file ? file.body : "sha256:" + file.sha256;
}

export function fileInventory(items: Item[]) {
  const rows = items.flatMap((owner) =>
    (owner.files ?? []).map((file, index) => ({
      owner,
      index,
      file,
      size: fileSize(file),
    })),
  );
  rows.sort((a, b) => b.size - a.size);
  const unique = new Map(
    rows.map(({ file, size }) => [fileIdentity(file), size]),
  );
  return {
    rows,
    count: unique.size,
    size: [...unique.values()].reduce((total, size) => total + size, 0),
  };
}

export function bytes(size: number) {
  return size < 1024
    ? size + " B"
    : size < 1048576
      ? (size / 1024).toFixed(1) + " KiB"
      : (size / 1048576).toFixed(2) + " MiB";
}

// Only migrate active entries after an explicit preview. The checkpoint
// retains the old snapshot, including the inline bytes, for local rollback.
export async function separateFiles(items: Item[]) {
  const converted: Item[] = [];
  const seen = new Map<string, Original>();
  for (const item of items) {
    if (!item.files?.some((f) => "body" in f)) {
      converted.push(item);
      continue;
    }
    const files: Original[] = [];
    for (const f of item.files) {
      if ("sha256" in f) {
        files.push(f);
        continue;
      }
      const cached = seen.get(f.body);
      if (cached) {
        const ref = { ...cached, name: f.name };
        pending.set(ref, pending.get(cached)!);
        files.push(ref);
      } else {
        const ref = await readFile(new File([bytesOf(atob(f.body))], f.name));
        seen.set(f.body, ref);
        files.push(ref);
      }
    }
    if (!validFiles(files))
      throw Error("同一条目中含有重复或无效的附件，请先整理 · " + item.title);
    converted.push({ ...item, files });
  }
  if (originalSize(converted) > workspaceLimit)
    throw Error("迁移后原件将超出容量，请先整理附件。");
  return converted;
}
