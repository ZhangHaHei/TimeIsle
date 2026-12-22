import { LIMIT, snapshot } from "./backup";
import { embedded, inlineImage } from "./library";
import type { Item, Snapshot } from "./model";

export const imageMedia = "application/vnd.timeisle.image-parts-v1+json";
export const partSize = 256 * 1024;
type Parts = Map<string, string>;
type Post = (op: Record<string, unknown>) => Promise<Record<string, unknown>>;
type Progress = (s: string) => void;
const fields = ["note", "image"] as const;
const invalid = () => new Error("图片分片校验失败，未应用本次同步");
async function digest(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function inventory(items: Item[]) {
  const map = new Map<
    string,
    { src: string; size: number; count: number; owners: Item[] }
  >();
  let count = 0;
  for (const item of items) {
    for (const src of [item.image, ...(item.note.match(embedded) ?? [])]) {
      if (!src || !inlineImage.test(src)) continue;
      const value = map.get(src) ?? {
        src,
        size:
          Math.floor((src.length - src.indexOf(",") - 1) * 0.75) -
          (src.endsWith("==") ? 2 : src.endsWith("=") ? 1 : 0),
        count: 0,
        owners: [],
      };
      value.count++;
      count++;
      if (value.owners.at(-1) !== item) value.owners.push(item);
      map.set(src, value);
    }
  }
  const images = [...map.values()].sort((a, b) => b.size - a.size);
  return { images, count, size: images.reduce((n, i) => n + i.size, 0) };
}
export async function packImages(source: Snapshot) {
  const data = snapshot(source);
  const parts: Parts = new Map();
  const seen = new Map<string, string>();
  const items = [];
  for (const item of data.items) {
    const row: Record<string, unknown> = { ...item };
    for (const field of fields) {
      const text = item[field];
      if (!text?.includes("data:image/")) continue;
      const tokens: (string | { sha: string })[] = [];
      let cursor = 0;
      for (const m of text.matchAll(embedded)) {
        const from = m.index!;
        if (from > cursor) tokens.push(text.slice(cursor, from));
        for (let k = 0; k < m[0].length; k += partSize) {
          const body = m[0].slice(k, k + partSize);
          const sha = seen.get(body) ?? (await digest(body));
          seen.set(body, sha);
          parts.set(sha, body);
          tokens.push({ sha });
        }
        cursor = from + m[0].length;
      }
      if (cursor) {
        if (cursor < text.length) tokens.push(text.slice(cursor));
        row[field] = tokens;
      }
    }
    items.push(row);
  }
  return { data: { ...data, items }, parts };
}
export async function sendImages(parts: Parts, post: Post, report?: Progress) {
  const hashes = [...parts.keys()];
  if (!hashes.length) return;
  const { missing } = await post({ action: "missing", hashes });
  if (
    !Array.isArray(missing) ||
    missing.length > hashes.length ||
    new Set(missing).size !== missing.length ||
    !missing.every((k) => parts.has(k))
  )
    throw invalid();
  for (let i = 0; i < missing.length; i += 3) {
    const group = missing.slice(i, i + 3);
    report?.("正在上传图片分片 · " + i + " / " + missing.length);
    const { stored } = await post({
      action: "stage",
      parts: Object.fromEntries(group.map((k) => [k, parts.get(k)])),
    });
    if (
      !Array.isArray(stored) ||
      stored.length !== group.length ||
      !group.every((k) => stored.includes(k))
    )
      throw invalid();
  }
  report?.("图片已就绪 · 复用 " + (hashes.length - missing.length) + " 个分片");
}

// Only retain verified downloads for retries while this local snapshot is in use.
const retry = new WeakMap<Snapshot, Parts>();
export async function receiveImages(
  data: unknown,
  local: Snapshot | undefined,
  post: Post,
  report?: Progress,
) {
  if (!data) return data;
  const rows = (data as { items: Record<string, unknown>[] }).items;
  if (!Array.isArray(rows)) throw invalid();
  const needed = new Set<string>();
  const targets: {
    row: Record<string, unknown>;
    field: string;
    tokens: (string | { sha: string })[];
  }[] = [];
  for (const row of rows) {
    for (const field of fields) {
      const tokens = row?.[field];
      if (!Array.isArray(tokens)) continue;
      for (const v of tokens) {
        if (typeof v === "string") continue;
        if (!v || typeof v.sha !== "string" || !/^[0-9a-f]{64}$/.test(v.sha))
          throw invalid();
        needed.add(v.sha);
        if (needed.size > 2048) throw invalid();
      }
      targets.push({ row, field, tokens });
    }
  }
  if (!needed.size && !targets.length) return data;
  const known = local
    ? (await packImages(local)).parts
    : new Map<string, string>();
  const cached = local ? retry.get(local) : undefined;
  const pending: Parts = new Map();
  let bytes = 0;
  for (const key of needed) {
    const value = cached?.get(key);
    if (value && !known.has(key)) {
      known.set(key, value);
      pending.set(key, value);
      bytes += value.length;
    }
  }
  if (local) retry.set(local, pending);
  const missing = [...needed].filter((k) => !known.has(k));
  for (let i = 0; i < missing.length; i += 4) {
    const hashes = missing.slice(i, i + 4);
    report?.("正在下载图片分片 · " + i + " / " + missing.length);
    const { parts } = await post({ action: "read", hashes });
    if (!parts || typeof parts !== "object") throw invalid();
    for (const k of hashes) {
      const body = (parts as Record<string, unknown>)[k];
      if (
        typeof body !== "string" ||
        !body ||
        body.length > partSize ||
        !/^[A-Za-z0-9+/;,:=]+$/.test(body) ||
        (await digest(body)) !== k
      )
        throw invalid();
      bytes += body.length;
      if (bytes > LIMIT) throw invalid();
      known.set(k, body);
      pending.set(k, body);
    }
  }
  let size = 0;
  for (const { row, field, tokens } of targets) {
    row[field] = tokens
      .map((t) => {
        const value = typeof t === "string" ? t : known.get(t.sha);
        if (value === undefined || (size += value.length) > LIMIT)
          throw invalid();
        return value;
      })
      .join("");
  }
  if (local) retry.delete(local);
  return data;
}
