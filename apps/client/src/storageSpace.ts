import {
  groupOriginals,
  hasPendingOriginal,
  workspaceOriginals,
  type ItemFile,
} from "./files";
import type { Data } from "./model";

// Site estimates include other storage at this origin and can be rounded.
// They never decide whether a workspace write is allowed.
export type SiteSpace = { usage: number; quota: number; available: number };

export async function estimateSpace(
  read: () => Promise<StorageEstimate>,
  timeoutMs = 1800,
): Promise<SiteSpace | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      read(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    if (!result) return null;
    const { quota, usage } = result;
    if (
      quota === undefined ||
      usage === undefined ||
      !Number.isSafeInteger(quota) ||
      !Number.isSafeInteger(usage) ||
      quota < 0 ||
      usage < 0
    )
      return null;
    return { quota, usage, available: Math.max(0, quota - usage) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function cacheInventory(data: Data) {
  const active = groupOriginals(data.items);
  const remote = data.cache?.remote;
  let local = 0,
    historical = 0,
    missing = 0,
    historicalMissing = 0,
    count = 0;
  for (const [key, [file]] of workspaceOriginals(data)) {
    if (remote?.[key]) {
      missing += file.size;
      count++;
      if (!active.has(key)) historicalMissing++;
    } else if (active.has(key)) local += file.size;
    else historical += file.size;
  }
  return { local, historical, missing, count, historicalMissing };
}

// Project only the current items for the 128 MiB limit. A local file kept
// solely by the recovery copy still counts as reusable for site storage.
export function draftSpace(data: Data, ownerId: string, files: ItemFile[]) {
  const other = groupOriginals(
    data.items.filter((item) => item.id !== ownerId),
  );
  const stored = workspaceOriginals(data);
  const seen = new Set<string>();
  let projected = 0,
    additional = 0;
  for (const [file] of other.values()) projected += file.size;
  for (const file of files) {
    if (!("sha256" in file) || seen.has(file.sha256)) continue;
    const key = file.sha256;
    seen.add(key);
    if (!other.has(key)) projected += file.size;
    if (
      !stored.has(key) ||
      (data.cache?.remote[key] && hasPendingOriginal(file))
    )
      additional += file.size;
  }
  return { projected, additional };
}
