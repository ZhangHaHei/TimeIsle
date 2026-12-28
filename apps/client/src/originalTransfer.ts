import type { Snapshot } from "./model";
import {
  base64Of,
  bytesOf,
  hashBytes,
  bindOriginal,
  groupOriginals,
  carryOriginals,
  localOriginal,
  originalBlob,
  verifyOriginal,
  type Original,
} from "./files";

type Post = (op: Record<string, unknown>) => Promise<Record<string, unknown>>;
type Progress = (message: string) => void;
const block = 192 * 1024;
const invalid = () => new Error("原件传输校验失败，请重新预览");

async function missingKeys(action: string, keys: string[], post: Post) {
  const missing = new Set<string>();
  for (let i = 0; i < keys.length; i += 2048) {
    const hashes = keys.slice(i, i + 2048);
    const result = await post({ action, hashes });
    if (!Array.isArray(result.missing)) throw invalid();
    const known = new Set(hashes);
    for (const key of result.missing) {
      if (!known.delete(key)) throw invalid();
      missing.add(key);
    }
  }
  return missing;
}

async function encode(blob: Blob, n: number) {
  return base64Of(
    new Uint8Array(await blob.slice(n * block, (n + 1) * block).arrayBuffer()),
  );
}

export async function sendOriginals(
  data: Snapshot,
  post: Post,
  report?: Progress,
) {
  const groups = groupOriginals(data.items);
  const missing = await missingKeys("checkFiles", [...groups.keys()], post);
  const manifests: Record<string, string[]> = {};
  for (const key of missing) {
    const group = groups.get(key)!;
    const blob = await originalBlob(group);
    const hashes: string[] = [];
    const indices = new Map<string, number>();
    for (let n = 0; n * block < blob.size; n++) {
      const body = await encode(blob, n);
      const sha = await hashBytes(new TextEncoder().encode(body).buffer);
      hashes.push(sha);
      indices.set(sha, n);
    }
    const upload = [
      ...(await missingKeys("missingBlocks", [...indices.keys()], post)),
    ];
    for (let n = 0; n < upload.length; n += 3) {
      report?.(
        "上传原件 · " + group[0].name + " · " + n + " / " + upload.length,
      );
      const keys = upload.slice(n, n + 3);
      const parts: Record<string, string> = {};
      for (const sha of keys)
        parts[sha] = await encode(blob, indices.get(sha)!);
      const { stored } = await post({ action: "stage", parts });
      if (
        !Array.isArray(stored) ||
        stored.length !== keys.length ||
        !keys.every((k) => stored.includes(k))
      )
        throw invalid();
    }
    manifests[key] = hashes;
  }
  return manifests;
}

// Keep an interrupted download only while the preview's local snapshot
// remains current. Never publish a partial file, even after a retry.
type PartialFile = { offset: number; chunks: Blob[] };
const partial = new WeakMap<Snapshot, Map<string, PartialFile>>();
export async function readOriginal(
  refs: Original[],
  cache: Map<string, PartialFile>,
  post: Post,
  report?: Progress,
) {
  const { sha256: key, size, name } = refs[0];
  const file = cache.get(key) ?? { offset: 0, chunks: [] as Blob[] };
  cache.set(key, file);
  while (file.offset < size) {
    const offset = file.offset;
    report?.(
      "取回原件 · " + name + " · " + Math.floor((offset / size) * 100) + "%",
    );
    const r = await post({ action: "readFile", file: key, offset });
    const length = Math.min(4 * block, size - offset);
    if (
      r.sha256 !== key ||
      r.offset !== offset ||
      r.size !== size ||
      typeof r.body !== "string" ||
      r.body.length !== 4 * Math.ceil(length / 3)
    )
      throw invalid();
    const bin = atob(r.body);
    if (bin.length !== length || btoa(bin) !== r.body) throw invalid();
    file.chunks.push(new Blob([bytesOf(bin)]));
    file.offset += length;
  }
  try {
    await bindOriginal(refs, new Blob(file.chunks));
  } catch (e) {
    cache.delete(key);
    throw e;
  }
}

export async function receiveOriginals(
  data: Snapshot,
  local: Snapshot | undefined,
  post: Post,
  report?: Progress,
  defer?: (key: string) => boolean,
) {
  if (local) carryOriginals(local, data);
  const groups = groupOriginals(data.items);
  const cache = (local && partial.get(local)) ?? new Map<string, PartialFile>();
  for (const key of cache.keys()) if (!groups.has(key)) cache.delete(key);
  if (local) partial.set(local, cache);
  for (const refs of groups.values()) {
    const blob = await localOriginal(refs);
    if (blob) {
      try {
        await verifyOriginal(refs, blob);
        continue;
      } catch {
        /* Retry against this version before accepting a damaged local copy. */
      }
    }
    if (!blob && defer?.(refs[0].sha256)) continue;
    await readOriginal(refs, cache, post, report);
  }
  if (local) partial.delete(local);
}
