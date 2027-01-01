import {
  fileIdentity,
  localOriginal,
  verifyOriginal,
  type fileInventory,
  type ItemFile,
  type Original,
} from "./files";
import type { Snapshot } from "./model";
import { fold } from "./tags";

export type FileEntry = ReturnType<typeof fileInventory>["rows"][number];
export type Problem = "缺件" | "损坏" | "检查失败";
export type Status =
  "未下载" | "已同步" | "待上传" | "仅本机" | "检查中" | "待保存" | Problem;
export type Audit = Map<string, Problem | number>;
export const types = [
  "图片",
  "PDF",
  "Word",
  "Excel",
  "PowerPoint",
  "Markdown",
  "文本",
] as const;
export type Category = (typeof types)[number];
export function category(file: ItemFile): Category {
  switch (file.name.split(".").pop()?.toLowerCase()) {
    case "pdf":
      return "PDF";
    case "docx":
      return "Word";
    case "xlsx":
      return "Excel";
    case "pptx":
      return "PowerPoint";
    case "md":
      return "Markdown";
    case "txt":
      return "文本";
    default:
      return "图片";
  }
}

// Status describes the original, not the sync state of its title or parent.
// Reordering and attaching the same bytes to a new source require no upload.
export function syncedFiles(base?: Snapshot) {
  if (!base) return undefined;
  const files = new Map<string, number>();
  for (const row of base.items)
    for (const file of row.files ?? []) {
      files.set(
        fileIdentity(file),
        "size" in file ? file.size : file.body.length,
      );
    }
  return files;
}

export function statusOf(
  file: ItemFile,
  synced: Map<string, number> | undefined,
  audit: Audit | null,
  saved: boolean,
  remote?: Record<string, number>,
): Status {
  if (!saved) return "待保存";
  if ("sha256" in file) {
    if (remote?.[file.sha256]) return "未下载";
    if (!audit) return "检查中";
    const actual = audit.get(file.sha256);
    if (actual === undefined) return "缺件";
    if (typeof actual === "string") return actual;
    if (actual !== file.size) return "损坏";
  }
  if (!synced) return "仅本机";
  return synced.get(fileIdentity(file)) ===
    ("size" in file ? file.size : file.body.length)
    ? "已同步"
    : "待上传";
}

// Check each unique original once, including all extensions used by its references.
// Sequential reads bound the amount of data held for a full verification.
export async function verifyStored(
  groups: Map<string, Original[]>,
  signal: AbortSignal,
  progress: (n: number) => void,
  read = localOriginal,
) {
  const audit: Audit = new Map();
  for (const [key, refs] of groups) {
    if (signal.aborted) return;
    let blob;
    try {
      blob = await read(refs);
    } catch {
      audit.set(key, "检查失败");
    }
    if (signal.aborted) return;
    if (blob) {
      try {
        await verifyOriginal(refs, blob);
        audit.set(key, blob.size);
      } catch (e) {
        audit.set(key, e instanceof DOMException ? "检查失败" : "损坏");
      }
    } else if (!audit.has(key)) audit.set(key, "缺件");
    if (signal.aborted) return;
    progress(audit.size);
  }
  return audit;
}

export const initialFileFilters = {
  query: "",
  category: "",
  kind: "",
  status: "",
  order: "large",
};
export type FileFilters = typeof initialFileFilters;
const collator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function releasableOriginals(
  rows: FileEntry[],
  status: (file: ItemFile) => Status,
  enabled: boolean,
) {
  const keys = new Set<string>();
  let size = 0;
  if (enabled) {
    for (const { file } of rows) {
      if (
        !("sha256" in file) ||
        keys.has(file.sha256) ||
        status(file) !== "已同步"
      )
        continue;
      keys.add(file.sha256);
      size += file.size;
    }
  }
  return { keys, size };
}

export function selectFiles(
  rows: FileEntry[],
  filters: FileFilters,
  status: (file: ItemFile) => Status,
) {
  const query = fold(filters.query.trim());
  const result = rows.filter(
    ({ file, owner }) =>
      (!filters.category || category(file) === filters.category) &&
      (!filters.kind || owner.kind === filters.kind) &&
      (!filters.status || status(file) === filters.status) &&
      (!query ||
        fold(file.name).includes(query) ||
        fold(owner.title).includes(query)),
  );
  result.sort((a, b) => {
    switch (filters.order) {
      case "small":
        return a.size - b.size;
      case "name":
        return collator.compare(a.file.name, b.file.name);
      case "source":
        return (
          collator.compare(a.owner.title, b.owner.title) ||
          a.owner.id.localeCompare(b.owner.id) ||
          a.index - b.index
        );
      default:
        return b.size - a.size;
    }
  });
  return result;
}

export function moveFile(files: ItemFile[], from: number, to: number) {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= files.length ||
    to < 0 ||
    to >= files.length ||
    from === to
  )
    return files;
  const next = files.slice();
  const [entry] = next.splice(from, 1);
  next.splice(to, 0, entry);
  return next;
}
