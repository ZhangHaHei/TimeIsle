import {
  date,
  make,
  pause,
  type Data,
  type Snapshot,
  type SyncPoint,
} from "./model";
import { incomingTrash } from "./trash";
import {
  base64Of,
  bindOriginal,
  bytesOf,
  carryOriginals,
  groupOriginals,
  localCache,
  originalBlob,
  originalSize,
  workspaceLimit,
} from "./files";
import { androidSaveAvailable, saveDocument } from "./downloadFile";
import { decode } from "./validate";

export const BACKUP_LIMIT = 208 * 1024 * 1024;
export const LIMIT = 32 * 1024 * 1024;
export function snapshot({
  growth,
  items,
  logs,
  pools,
  dirs,
  dark,
  timer,
}: Snapshot): Snapshot {
  return {
    items,
    logs,
    pools,
    dirs,
    dark,
    timer,
    ...(growth !== undefined ? { growth } : {}),
  };
}
// Leave room for the JSON backup or sync envelope when adding local files.
// Users must still be able to remove files from a workspace above the limit.
export function fitsAttachments(current: Snapshot, next: Snapshot) {
  if (!next.items.some((i) => i.files || i.studyMarks || i.readingCopies))
    return true;
  if (originalSize(next.items) > workspaceLimit) return false;
  const bytes = (value: Snapshot) =>
    new Blob([JSON.stringify(snapshot(value))]).size;
  const size = bytes(next);
  return size <= LIMIT - 1024 || size <= bytes(current);
}
export function paused(d: Snapshot, now = Date.now()): Snapshot {
  return { ...snapshot(d), timer: d.timer ? pause(d.timer, now) : null };
}
export function checkpoint(
  current: Data,
  result: Snapshot,
  sync?: SyncPoint,
): Data {
  const savedAt = Date.now();
  const prior = current.local?.sync;
  const trash =
    sync &&
    prior &&
    sync.endpoint === prior.endpoint &&
    sync.space === prior.space &&
    sync.revision > prior.revision
      ? incomingTrash(current, result, savedAt)
      : current.trash;
  return {
    ...snapshot(result),
    ...(trash?.length ? { trash } : {}),
    ...(current.cache ? { cache: current.cache } : {}),
    local: { recovery: paused(current), savedAt, sync },
  };
}

// Restoration drops the sync baseline. Verify originals for both the resulting
// workspace and the only rollback copy while the current session is intact.
// A verified file from the import can repair a missing local copy of the same hash.
export async function restoreCheckpoint(
  current: Data,
  result: Snapshot,
  report?: (message: string) => void,
): Promise<Data> {
  const next = localCache(checkpoint(current, result));
  if (next.cache && Object.keys(next.cache.remote).length)
    throw Error("请先在「附件、图片与存储」取回所有原件，再替换本机工作区。");
  const groups = groupOriginals([...result.items, ...current.items]);
  let index = 0;
  for (const refs of groups.values()) {
    report?.(
      "正在核验恢复内容及回退副本的原件 · " + ++index + "/" + groups.size,
    );
    await originalBlob(refs);
  }
  // File reads can take time. Capture progress up to the actual commit.
  return { ...next, local: { savedAt: Date.now(), recovery: paused(current) } };
}

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw Error(reason);
}
function unique(ids: string[], name: string) {
  check(
    ids.every((x) => typeof x === "string" && x.trim()) &&
      new Set(ids).size === ids.length,
    name + "重复或为空",
  );
}
function calendar(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    date(+new Date(day + "T12:00:00")) === day
  );
}

export function checked(value: unknown): Snapshot {
  const d = decode(JSON.stringify(value));
  check(
    !Object.keys(d).some((k) => !Object.hasOwn(snapshot(d), k)),
    "不支持的快照字段",
  );
  unique(
    d.items.map((i) => i.id),
    "条目编号",
  );
  unique(
    d.logs.map((l) => l.id),
    "记录编号",
  );
  unique(d.pools, "任务池");
  unique(d.dirs, "方向");
  const projects = new Set(
    d.items.filter((x) => x.kind === "项目").map((x) => x.id),
  );
  for (const i of d.items) {
    check(
      i.title.trim() &&
        calendar(i.created) &&
        (i.due === undefined || i.due === "" || calendar(i.due)) &&
        (i.priority === undefined || [0, 1, 2].includes(i.priority)) &&
        (i.acknowledged === undefined || typeof i.acknowledged === "boolean") &&
        (i.archived === undefined || typeof i.archived === "boolean") &&
        (i.series === undefined || typeof i.series === "string") &&
        (i.monthDay === undefined ||
          (Number.isInteger(i.monthDay) &&
            i.monthDay >= 1 &&
            i.monthDay <= 31)) &&
        (i.remind === undefined ||
          i.remind === "" ||
          (typeof i.remind === "string" &&
            calendar(i.remind.slice(0, 10)) &&
            /^.{10}T([01]\d|2[0-3]):[0-5]\d$/.test(i.remind))) &&
        (i.steps === undefined ||
          (Array.isArray(i.steps) &&
            i.steps.every(
              (s) =>
                s &&
                typeof s.text === "string" &&
                s.text.trim() &&
                typeof s.done === "boolean",
            ))) &&
        (!i.date || calendar(i.date)) &&
        (!i.project || projects.has(i.project)) &&
        (!i.pool || d.pools.includes(i.pool)) &&
        (i.source === undefined || typeof i.source === "string") &&
        (i.checks === undefined ||
          (Array.isArray(i.checks) && i.checks.every(calendar))),
      "条目字段或关联无效 · " + i.title,
    );
    if (i.image !== undefined)
      check(
        typeof i.image === "string" &&
          /^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(
            i.image,
          ),
        "图片数据无效",
      );
  }
  for (const l of d.logs)
    check(
      typeof l.more === "boolean" &&
        Number.isSafeInteger(l.sec) &&
        Number.isFinite(+new Date(l.time)),
      "时间记录无效 · " + l.title,
    );
  if (d.timer)
    check(
      [d.timer.begin, d.timer.start, d.timer.ms].every(Number.isSafeInteger) &&
        Number.isFinite(+new Date(d.timer.begin)),
      "计时数据无效",
    );
  check(
    originalSize(d.items) <= workspaceLimit,
    "附件原件超过容量或大小不一致",
  );
  carryOriginals(value as Snapshot, d);
  return snapshot(d);
}

async function digest(data: Snapshot) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
export function missingBackupOriginals(data: Data) {
  return (
    !!data.cache &&
    [...groupOriginals(data.items).keys()].some(
      (key) => !!data.cache?.remote[key],
    )
  );
}

// Keep the existing JSON envelope for old workspaces. Version 2 stores
// each unique original once, outside the hashed metadata. The reference
// inside that metadata authenticates the expected length and byte digest.
async function backupBlob(d: Data) {
  if (missingBackupOriginals(d))
    throw Error(
      "仍有未下载的附件。请到「附件、图片与存储」取回原件后再导出完整备份。",
    );
  const data = checked(paused(d));
  const groups = groupOriginals(data.items);
  const header = JSON.stringify({
    format: "TimeIsle",
    version: groups.size ? 2 : 1,
    createdAt: new Date().toISOString(),
    data,
    sha256: await digest(data),
  });
  check(new Blob([header]).size <= LIMIT, "备份中的工作区快照超过 32 MiB");
  if (!groups.size) return new Blob([header]);
  const parts: BlobPart[] = [header.slice(0, -1), ',"originals":{'];
  let first = true;
  for (const [key, refs] of groups) {
    const blob = await originalBlob(refs);
    parts.push((first ? "" : ",") + JSON.stringify(key) + ':"');
    first = false;
    const block = 768 * 1024;
    for (let offset = 0; offset < blob.size; offset += block) {
      const bytes = new Uint8Array(
        await blob.slice(offset, offset + block).arrayBuffer(),
      );
      parts.push(new Blob([base64Of(bytes)]));
    }
    parts.push('"');
  }
  parts.push("}}");
  const result = new Blob(parts);
  check(result.size <= BACKUP_LIMIT, "备份超过 208 MiB");
  return result;
}
export async function backup(d: Data) {
  return (await backupBlob(d)).text();
}

async function restoreOriginals(data: Snapshot, originals: unknown) {
  const groups = groupOriginals(data.items);
  check(
    originals &&
      typeof originals === "object" &&
      !Array.isArray(originals) &&
      Object.keys(originals).length === groups.size,
    "附件原件清单无效",
  );
  for (const [key, refs] of groups) {
    const body = (originals as Record<string, string>)[key];
    check(
      typeof body === "string" &&
        body.length === 4 * Math.ceil(refs[0].size / 3),
      "附件原件缺失或不完整",
    );
    const chunks: Blob[] = [];
    for (let i = 0; i < body.length; i += 1024 * 1024) {
      const part = body.slice(i, i + 1024 * 1024);
      const bin = atob(part);
      check(btoa(bin) === part, "附件原件编码无效");
      chunks.push(new Blob([bytesOf(bin)]));
    }
    await bindOriginal(refs, new Blob(chunks));
  }
}

type LegacyTask = {
  id: string;
  name: string;
  c: number;
  min: number;
  pool: string;
  repeat?: boolean;
  done?: boolean;
  hint?: string;
  demo?: boolean;
};
type LegacyLog = {
  id: string;
  name: string;
  c: number;
  date: string;
  time: string;
  tid?: string;
  sec: number;
  note?: string;
  more?: boolean;
  demo?: boolean;
};
interface Legacy {
  tasks: LegacyTask[];
  logs: LegacyLog[];
  pools: { id: string; name: string }[];
  extra: string[];
  goals: Record<string, { goal: string; min: number }>;
  timer: (LegacyLog & { ms: number; start: number; min: number }) | null;
}
function migrate(d: Legacy) {
  const dirs = [
    "Godot",
    "剪视频",
    "木工雕刻",
    "钢琴",
    "硬件",
    "PCB",
    "理财量化",
    "读书",
    "健身",
    "做饭",
    "考证",
    ...d.extra,
  ];
  const direction = (c: number) => {
    check(Number.isInteger(c) && dirs[c], "旧版方向索引无效");
    return dirs[c];
  };
  const pools = new Map(d.pools.map((p) => [p.id, p.name]));
  unique(
    d.pools.map((p) => p.id),
    "旧版任务池编号",
  );
  unique(
    d.tasks.map((t) => t.id),
    "旧版任务编号",
  );
  unique(
    d.logs.map((l) => l.id),
    "旧版记录编号",
  );
  const label = (v: string) => {
    check(typeof v === "string" && v.trim(), "旧版名称为空");
    return v;
  };
  const stamp = (l: LegacyLog) => {
    check(
      calendar(l.date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(l.time),
      "旧版日期或时间无效",
    );
    return +new Date(l.date + "T" + l.time + ":00");
  };
  const items = d.tasks.map((t) => {
    check(Number.isFinite(t.min) && t.min > 0, "旧版预计时长无效");
    check(!t.pool || pools.has(t.pool), "旧版任务引用了未知任务池");
    return make("待办", label(t.name), {
      id: "v2-task-" + t.id,
      dir: direction(t.c),
      min: t.min,
      pool: pools.get(t.pool) || "",
      repeat: t.repeat ?? false,
      done: t.done ?? false,
      note: t.hint ?? "",
      demo: t.demo,
    });
  });
  check(
    d.goals && typeof d.goals === "object" && !Array.isArray(d.goals),
    "旧版目标无效",
  );
  const growth: NonNullable<Snapshot["growth"]> = [];
  for (const [key, g] of Object.entries(d.goals)) {
    const dir = direction(Number(key));
    check(
      Number.isFinite(g.min) && g.min >= 0 && typeof g.goal === "string",
      "旧版目标无效",
    );
    if (Number.isSafeInteger(g.min) && g.min > 0)
      growth.push({ dir, target: g.min, next: "", outcomes: [] });
    items.push(
      make("笔记", dir + " · 旧版阶段目标", {
        id: "v2-goal-" + key,
        dir,
        note: g.goal + "\n月度目标 " + g.min + " 分钟",
      }),
    );
  }
  const logs = d.logs.map((l) => ({
    id: "v2-log-" + l.id,
    tid: l.tid ? "v2-task-" + l.tid : "",
    title: label(l.name),
    time: stamp(l),
    dir: direction(l.c),
    sec: l.sec,
    note: l.note ?? "",
    next: "",
    more: l.more ?? false,
    demo: l.demo,
  }));
  const t = d.timer;
  let timer = null;
  if (t) {
    check(Number.isFinite(t.start) && t.start >= 0, "旧版计时无效");
    const id = t.tid ? "v2-task-" + t.tid : "v2-active";
    if (!items.some((i) => i.id === id))
      items.push(
        make("待办", label(t.name), { id, dir: direction(t.c), min: t.min }),
      );
    timer = { id, begin: stamp(t), ms: t.ms, start: 0 };
  }
  return checked({
    ...(growth.length ? { growth } : {}),
    items,
    logs,
    timer,
    dark: false,
    dirs,
    pools: [...pools.values()],
  });
}
export async function parseBackup(text: string) {
  const bytes = new Blob([text]).size;
  check(bytes <= BACKUP_LIMIT, "备份超过 208 MiB");
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw Error("无法读取 JSON，请检查文件是否完整");
  }
  const separate = obj?.format === "TimeIsle" && obj.version === 2;
  if (!separate) check(bytes <= LIMIT, "备份超过 32 MiB");
  if (obj?.format === "TimeIsle") {
    check(separate || obj.version === 1, "暂不支持该备份版本");
    if (separate)
      check(
        new Blob([JSON.stringify(obj.data)]).size <= LIMIT,
        "工作区快照超过 32 MiB",
      );
    check(
      obj.sha256 === (await digest(obj.data)),
      "备份校验失败，请选择完整文件",
    );
    const data = checked(obj.data);
    check(!data.timer?.start, "备份中的计时必须已暂停");
    if (separate) await restoreOriginals(data, obj.originals);
    else check(!groupOriginals(data.items).size, "备份缺少附件原件");
    return { data, source: "TimeIsle · 已校验" };
  }
  if (Array.isArray(obj?.tasks)) {
    try {
      return {
        data: migrate(obj),
        source: "课余时光 V2 · 本地时间，整分钟目标迁入方向并保留原文笔记",
      };
    } catch (e) {
      if (e instanceof TypeError) throw Error("旧版文件结构不完整");
      throw e;
    }
  }
  const data = checked(obj);
  check(!groupOriginals(data.items).size, "快照缺少附件原件");
  return {
    data: { ...data, timer: data.timer ? { ...data.timer, start: 0 } : null },
    source: "TimeIsle 旧快照 · 无校验码",
  };
}

export async function downloadBackup(data: Data) {
  const blob = await backupBlob(data);
  if (androidSaveAvailable())
    return saveDocument(
      "TimeIsle-" + date() + "-" + Date.now() + ".json",
      blob,
    );
  const file = new File([blob], "TimeIsle-" + date() + ".json", {
    type: "application/json",
  });
  if (
    /Android|iPhone|iPad/.test(navigator.userAgent) &&
    navigator.canShare?.({ files: [file] })
  ) {
    await navigator.share({ files: [file] });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "TimeIsle-" + date() + "-" + Date.now() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
