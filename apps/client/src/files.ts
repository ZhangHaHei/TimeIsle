import type { Item } from "./model";

export type ItemFile = { name: string; body: string };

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

function bytesOf(binary: string) {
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
  for (const file of value) {
    if (
      !file ||
      typeof file !== "object" ||
      Array.isArray(file) ||
      Object.keys(file).length !== 2 ||
      !Object.hasOwn(file, "name") ||
      !Object.hasOwn(file, "body")
    )
      return false;
    const { name, body } = file;
    if (
      typeof name !== "string" ||
      typeof body !== "string" ||
      !body.length ||
      body.length > maxEncodedBytes ||
      seen.has(body)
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
    seen.add(body);
  }
  return true;
}

async function readFile(file: File): Promise<ItemFile> {
  const { name } = file;
  const ext = extension(name);
  if (!ext) throw Error("文件名无效，请用简短的常规文件名并保留扩展名。");
  if (!signatures.has(ext)) throw Error(name + " 的格式暂不支持。");
  if (!file.size) throw Error(name + " 是空文件。");
  if (file.size > maxBytes) throw Error(name + " 超过 4 MiB。");
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw Error(name + " 无法读取，请检查文件权限。");
  }
  if (bytes.length !== file.size) throw Error(name + " 读取不完整。");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  if (!matchesFormat(ext, binary))
    throw Error(
      name +
        (ext === "md" || ext === "txt"
          ? " 需要使用 UTF-8 纯文本。"
          : " 的内容与扩展名不符。"),
    );
  return { name, body: btoa(binary) };
}

// Read each batch sequentially. Only publish a draft after the whole batch passes.
export async function addFiles(existing: ItemFile[], selected: File[]) {
  if (selected.length > fileCount) throw Error("每次最多选择 8 个文件。");
  const files = [...existing];
  let skipped = 0;
  for (const input of selected) {
    const file = await readFile(input);
    if (files.some((f) => f.body === file.body)) skipped++;
    else if (files.length >= fileCount) throw Error("每条最多添加 8 个附件。");
    else files.push(file);
  }
  return { files, skipped };
}

export function fileSize({ body }: ItemFile) {
  return (
    body.length * 0.75 - (body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0)
  );
}

export function fileInventory(items: Item[]) {
  const rows = items.flatMap((owner) =>
    (owner.files ?? []).map((file) => ({ owner, file, size: fileSize(file) })),
  );
  rows.sort((a, b) => b.size - a.size);
  const unique = new Map(rows.map(({ file, size }) => [file.body, size]));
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

export function downloadFile(file: ItemFile) {
  const blob = new Blob([bytesOf(atob(file.body))], {
    type: "application/octet-stream",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}
