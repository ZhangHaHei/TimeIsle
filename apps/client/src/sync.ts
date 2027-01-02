import { hasStudy, positionText, maxCopies, maxMarks } from "./study";
import { settle, roundDisplay } from "./focus";
import { advancedPlan, extendedPlan } from "./planning";
import { checked, checkpoint, LIMIT, snapshot } from "./backup";
import { fileMedia, packImages, sendImages, receiveImages } from "./imageParts";
import { alignSamples } from "./sampleMerge";
import { receiveOriginals, sendOriginals } from "./originalTransfer";
import {
  carryOriginals,
  bytes,
  fileSize,
  groupOriginals,
  type ItemFile,
} from "./files";
import { noteText } from "./library";
import { competingSessions } from "./competingSessions";
import {
  elapsed,
  type Data,
  type Item,
  type Log,
  type Snapshot,
  type SyncPoint,
} from "./model";

export function endpointOf(input: string) {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    throw Error("请填写完整服务器地址");
  }
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(u.hostname))
    )
  )
    throw Error("仅接受 HTTPS 根地址，本机调试可用 http://127.0.0.1:端口");
  return u.origin;
}
export type Head = {
  recordsSupported?: boolean;
  deferred?: string[];
  schema?: number;
  tagsSupported?: boolean;
  planningSupported?: boolean;
  extendedPlanningSupported?: boolean;
  studySupported?: boolean;
  focusSupported?: boolean;
  originalsSupported?: boolean;
  filesSupported?: boolean;
  incremental?: boolean;
  space: string;
  revision: number;
  data: Snapshot | null;
};
export class RetrySync extends Error {
  constructor(
    message: string,
    readonly reason: "busy" | "changed" | "limited" = "busy",
  ) {
    super(message);
  }
}
export class SyncRevoked extends Error {}
export class SyncConflict extends Error {}

type Write = {
  // Only the just-read, matching server head may supply references.
  recordBase?: Snapshot;
  space: string;
  revision: number;
  data: Snapshot;
  planningSupported?: boolean;
  extendedPlanningSupported?: boolean;
  studySupported?: boolean;
  focusSupported?: boolean;
  originalsSupported?: boolean;
  filesSupported?: boolean;
  incremental?: boolean;
};
type Options = {
  device?: Data;
  local?: Snapshot;
  report?: (value: string) => void;
};
async function request(
  endpoint: string,
  token: string,
  payload?: unknown,
  signal?: AbortSignal,
  suffix = "",
) {
  if (!token.trim()) throw Error("请输入设备令牌");
  const body = payload ? JSON.stringify(payload) : undefined;
  if (body && new Blob([body]).size > LIMIT)
    throw Error("工作区超过 32 MiB，无法同步");
  const response = await fetch(
    endpointOf(endpoint) + "/api/v1/workspace" + suffix,
    {
      method: suffix === "/parts" ? "POST" : body ? "PUT" : "GET",
      headers: {
        Accept: fileMedia,
        Authorization: "Bearer " + token.trim(),
        "Content-Type": "application/json",
      },
      body,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
        : AbortSignal.timeout(20000),
    },
  );
  if (response.status === 426)
    throw Error("此工作区含新版附件、计划、学习或专注记录，请先更新客户端");
  if (response.status === 401) throw new SyncRevoked("设备令牌无效或已撤销");
  if (response.status >= 500 || response.status === 429)
    throw new RetrySync(
      "同步服务暂不可用",
      response.status === 429 ? "limited" : "busy",
    );
  if (response.status === 409)
    throw new RetrySync("远端已变化，请重新预览后再同步", "changed");
  if (response.status === 404 && suffix.startsWith("/history"))
    throw Error(
      suffix === "/history"
        ? "服务器尚未支持历史版本，请先升级同步服务"
        : "此版本已过期，请刷新历史版本",
    );
  if (suffix === "/parts" && response.status === 413)
    throw Error("附件暂存空间或请求大小超限，请稍后重试或检查服务配置");
  if (suffix === "/parts" && response.status === 422)
    throw Error("附件分片无效，请重新预览");
  if (response.status === 422)
    throw Error("服务器无法识别工作区，请检查数据或升级同步服务");
  if (response.status === 413) {
    const error = await response.json().catch(() => null);
    if (error?.detail === "archive_capacity")
      throw Error(
        "服务器历史版本与原件已接近备份容量上限，未写入本次修改。请先导出本机备份并检查服务器空间。",
      );
    throw Error("工作区超出服务器大小限制");
  }
  if (!response.ok) throw Error("同步服务返回错误 " + response.status);
  const result = await response.json();
  if (
    typeof result.space !== "string" ||
    !result.space ||
    !Number.isSafeInteger(result.revision) ||
    result.revision < 0
  )
    throw Error("服务器返回的工作区格式无效");
  const schema = Number(response.headers.get("X-TimeIsle-Schema") ?? 1);
  if (schema !== 1 && schema !== 2)
    throw Error("服务器数据版本不兼容，请先更新客户端");
  return {
    ...result,
    schema,
    recordsSupported: response.headers.get("X-TimeIsle-Records") === "1",
    originalsSupported: response.headers.get("X-TimeIsle-Originals") === "1",
    filesSupported: response.headers.get("X-TimeIsle-Files") === "1",
    focusSupported: response.headers.get("X-TimeIsle-Focus") === "1",
    studySupported: response.headers.get("X-TimeIsle-Study") === "1",
    extendedPlanningSupported:
      response.headers.get("X-TimeIsle-Plan-Extended") === "1",
    planningSupported: response.headers.get("X-TimeIsle-Planning") === "1",
    tagsSupported: response.headers.get("X-TimeIsle-Tags") === "1",
  };
}

// Resolve a manager credential against the local binding before showing its
// devices or creating a pairing invitation. No workspace body is needed.
export async function checkManagerSpace(
  endpoint: string,
  token: string,
  expected?: string,
) {
  if (!expected) return;
  const status = await request(
    endpoint,
    token,
    undefined,
    undefined,
    "/revision",
  );
  if (status.space !== expected)
    throw Error("此令牌属于其他工作区，请在设置中切换本机工作区后再登录。");
}

function partClient(
  endpoint: string,
  token: string,
  { space, revision }: { space: string; revision: number },
  signal?: AbortSignal,
) {
  return async (op: Record<string, unknown>) => {
    const reply = await request(
      endpoint,
      token,
      { ...op, space, revision },
      signal,
      "/parts",
    );
    if (reply.space !== space || reply.revision !== revision)
      throw Error("附件分片所属工作区或版本不符");
    return reply;
  };
}
async function decodeHead(
  result: Awaited<ReturnType<typeof request>>,
  endpoint: string,
  token: string,
  signal: AbortSignal | undefined,
  opts: Options,
  defer?: (key: string) => boolean,
) {
  if (result.records !== undefined) throw Error("服务器返回了未请求的增量记录");
  if (result.parts !== undefined && result.parts !== "image-v1")
    throw Error("图片传输格式不兼容");
  const value = result.parts
    ? await receiveImages(
        result.data,
        opts.local,
        partClient(endpoint, token, result, signal),
        opts.report,
      )
    : result.data;
  if (value === null) return null;
  const data = checked(value);
  if (groupOriginals(data.items).size) {
    if (!result.originalsSupported) throw Error(incompatibleMessage);
    await receiveOriginals(
      data,
      opts.local,
      partClient(endpoint, token, result, signal),
      opts.report,
      defer,
    );
  }
  return data;
}

// Entries are ordered exactly as in a full snapshot. Missing IDs are removals.
// Use whole rows for edits so clearing an optional field also round-trips.
function recordManifest(data: Snapshot, base: Snapshot) {
  function compact<T extends { id: string }>(rows: T[], prior: T[]) {
    const byId = new Map(prior.map((row) => [row.id, row]));
    return rows.map((row) => (same(row, byId.get(row.id)) ? row.id : row));
  }
  return {
    ...data,
    items: compact(data.items, base.items),
    logs: compact(data.logs, base.logs),
  };
}
const wireSize = (v: unknown) => new Blob([JSON.stringify(v)]).size;

// Never resolve a reference against unsaved edits or against another workspace.
// Verify the complete ordered wire snapshot before fetching any referenced files.
async function restoreRecords(
  result: Awaited<ReturnType<typeof request>>,
  point: SyncPoint,
) {
  const { space, revision, data, parts } = result;
  if (
    !result.recordsSupported ||
    result.records !== "id-v1" ||
    result.baseRevision !== point.revision ||
    space !== point.space ||
    revision < point.revision ||
    (parts !== undefined && parts !== "image-v1") ||
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    typeof result.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(result.sha256)
  )
    return;
  const rows = { ...data };
  for (const key of ["items", "logs"] as const) {
    const base = point.base[key];
    if (!Array.isArray(rows[key]) || !Array.isArray(base)) return;
    const known = new Map<string, Item | Log>();
    for (const row of base) known.set(row.id, row);
    if (known.size !== base.length) return;
    const seen = new Set<string>();
    const expanded = [];
    for (const value of rows[key]) {
      const row = typeof value === "string" ? known.get(value) : value;
      if (typeof row?.id !== "string" || seen.has(row.id)) return;
      seen.add(row.id);
      expanded.push(row);
    }
    rows[key] = expanded;
  }
  const encoded = new TextEncoder().encode(
    canonical({ space, revision, data: rows, parts }),
  );
  const hash = await crypto.subtle.digest("SHA-256", encoded);
  const hex = Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  if (hex === result.sha256) return rows;
}

export async function exchange(
  endpoint: string,
  token: string,
  write?: Write,
  signal?: AbortSignal,
  opts: Options = {},
): Promise<Head> {
  let payload: Record<string, unknown> | undefined;
  if (write) {
    if (!write.focusSupported && write.data.timer?.focus)
      throw Error(incompatibleMessage);
    if (!write.studySupported && write.data.items.some(hasStudy))
      throw Error(incompatibleMessage);
    if (!write.extendedPlanningSupported && write.data.items.some(extendedPlan))
      throw Error(incompatibleMessage);
    if (!write.planningSupported && write.data.items.some(advancedPlan))
      throw Error(incompatibleMessage);
    if (
      !write.filesSupported &&
      write.data.items.some((i) => i.files !== undefined)
    )
      throw Error(incompatibleMessage);
    const separate = groupOriginals(write.data.items).size > 0;
    if (separate && !write.originalsSupported) throw Error(incompatibleMessage);
    const { space, revision } = write;
    const raw = { space, revision, data: snapshot(write.data) };
    payload = raw;
    let size = wireSize(raw);
    if (size > LIMIT) throw Error("工作区超过 32 MiB，无法同步");
    if (write.recordBase && revision > 0) {
      const reduced = {
        space,
        revision,
        records: "id-v1",
        data: recordManifest(raw.data, write.recordBase),
      };
      const bytes = wireSize(reduced);
      if (bytes < size) {
        payload = reduced;
        size = bytes;
      }
    }
    if (write.incremental) {
      const packed = await packImages(raw.data);
      if (packed.parts.size && packed.parts.size <= 2048) {
        const manifest = {
          space,
          revision,
          data: packed.data,
          parts: "image-v1",
        };
        if (wireSize(manifest) < size) {
          await sendImages(
            packed.parts,
            partClient(endpoint, token, write, signal),
            opts.report,
          );
          payload = manifest;
        }
      }
    }
    if (separate) {
      const uploads = await sendOriginals(
        raw.data,
        partClient(endpoint, token, write, signal),
        opts.report,
      );
      if (Object.keys(uploads).length) payload.originals = uploads;
    }
  }
  const point = !write && opts.device?.local?.sync;
  const base =
    point &&
    point.endpoint === endpoint &&
    Number.isSafeInteger(point.revision) &&
    point.revision > 0 &&
    globalThis.crypto?.subtle
      ? point
      : undefined;
  let result = await request(
    endpoint,
    token,
    payload,
    signal,
    base ? "?recordsFrom=" + base.revision : "",
  );
  if (base && result.records !== undefined) {
    const data = await restoreRecords(result, base).catch(() => undefined);
    signal?.throwIfAborted();
    // Retry once without the hint. A second manifest must never be trusted.
    result = data
      ? { ...result, data, records: undefined }
      : await request(endpoint, token, undefined, signal);
  }
  // Validate the final reply, including any full retry, before fetching parts.
  if (
    point &&
    point.endpoint === endpoint &&
    (point.space !== result.space || result.revision < point.revision)
  )
    throw Error(
      "当前工作区已关联其他空间，或服务器版本发生回退。请先核对地址和设备令牌，连接新空间时请另建本机工作区。",
    );
  if ((result.data === null) !== (result.revision === 0))
    throw Error("服务器返回的工作区格式无效");
  const device = opts.device;
  const deferred: string[] = [];
  const prior = device?.cache?.onDemand ? groupOriginals(device.items) : null;
  const data = await decodeHead(
    result,
    endpoint,
    token,
    signal,
    {
      ...opts,
      local: write?.data ?? opts.local,
    },
    (key) => {
      if (!prior || (prior.has(key) && !device?.cache?.remote[key]))
        return false;
      deferred.push(key);
      return true;
    },
  );
  if (
    write &&
    (result.space !== write.space ||
      result.revision < write.revision ||
      !same(data, write.data))
  )
    throw Error("服务器回执与提交内容不一致，请重新预览");
  return {
    space: result.space,
    revision: result.revision,
    data,
    ...(deferred.length ? { deferred } : {}),
    schema: result.schema,
    recordsSupported: result.recordsSupported,
    tagsSupported: result.tagsSupported,
    planningSupported: result.planningSupported,
    extendedPlanningSupported: result.extendedPlanningSupported,
    studySupported: result.studySupported,
    focusSupported: result.focusSupported,
    filesSupported: result.filesSupported,
    originalsSupported: result.originalsSupported,
    incremental: result.parts === "image-v1",
  };
}

export const incompatibleMessage =
  "服务器未声明支持新版字段，已阻止上传。请先升级服务，本机数据仍可导出。";
export function incompatible(value: Snapshot, head: Head) {
  if (!head.focusSupported && value.timer?.focus) return true;
  if (!head.studySupported && value.items.some(hasStudy)) return true;
  if (!head.extendedPlanningSupported && value.items.some(extendedPlan))
    return true;
  if (!head.planningSupported && value.items.some(advancedPlan)) return true;
  if (!head.originalsSupported && groupOriginals(value.items).size) return true;
  if (!head.filesSupported && value.items.some((i) => i.files !== undefined))
    return true;
  if (!head.tagsSupported && value.items.some((i) => i.tags !== undefined))
    return true;
  if (head.schema === 2) return false;
  const fields: (keyof Snapshot["items"][number])[] = [
    "focused",
    "watched",
    "stage",
    "paused",
    "resumeWhen",
    "goal",
    "nextTask",
    "progressMode",
    "amount",
    "target",
    "devices",
    "completedAt",
    "url",
    "links",
    "category",
    "reading",
  ];
  return (
    value.growth !== undefined ||
    value.timer?.spans !== undefined ||
    value.items.some((i) => fields.some((k) => i[k] !== undefined)) ||
    value.logs.some(
      (l) =>
        l.project !== undefined ||
        l.projectTitle !== undefined ||
        l.spans !== undefined ||
        l.savedAt !== undefined ||
        l.manual !== undefined,
    )
  );
}
export type Version = {
  revision: number;
  savedAt: number | null;
  bytes: number;
};
export type HistoryList = {
  space: string;
  revision: number;
  versions: Version[];
};
export async function historyList(
  endpoint: string,
  token: string,
): Promise<HistoryList> {
  const result = await request(
    endpoint,
    token,
    undefined,
    undefined,
    "/history",
  );
  const versions = result.versions;
  if (
    !Array.isArray(versions) ||
    versions.length > 10 ||
    !versions.every(
      (v: Version, i: number) =>
        v &&
        Number.isSafeInteger(v.revision) &&
        v.revision > 0 &&
        v.revision === result.revision - i &&
        (v.savedAt === null ||
          (Number.isSafeInteger(v.savedAt) && v.savedAt > 0)) &&
        Number.isSafeInteger(v.bytes) &&
        v.bytes > 0,
    ) ||
    (!versions.length && result.revision !== 0)
  )
    throw Error("服务器历史列表格式无效");
  return { space: result.space, revision: result.revision, versions };
}
export async function historical(
  endpoint: string,
  token: string,
  space: string,
  revision: number,
  opts: Options = {},
) {
  if (!Number.isSafeInteger(revision) || revision <= 0)
    throw Error("无效的历史版本");
  const result = await request(
    endpoint,
    token,
    undefined,
    undefined,
    "/history/" + revision,
  );
  if (result.space !== space || result.revision !== revision)
    throw Error("历史版本与所选空间不符，请刷新");
  const value = await decodeHead(result, endpoint, token, undefined, opts);
  if (!value) throw Error("历史版本内容缺失");
  // The time since a historical snapshot is not additional practice.
  return { ...value, timer: value.timer ? { ...value.timer, start: 0 } : null };
}

function canonical(v: unknown) {
  return JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  );
}
// Keep independent offline additions. Diverging edits to one key need a choice.
function mergeEntries(before: unknown, left: unknown, right: unknown) {
  type Value =
    string | import("./model").HabitEntry | import("./model").ReadingCopy;
  const entries = (list: unknown) =>
    new Map<string, Value>(
      ((list ?? []) as Value[]).map((x) => [
        typeof x === "string"
          ? x
          : "id" in x
            ? x.id
            : [x.day, x.metric, x.unit].join("/"),
        x,
      ]),
    );
  const base = entries(before),
    a = entries(left),
    b = entries(right);
  const result: Value[] = [];
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const l = a.get(k),
      r = b.get(k),
      old = base.get(k);
    if (!same(l, r) && !same(l, old) && !same(r, old)) return;
    const value = same(l, old) ? r : l;
    if (value !== undefined) result.push(value);
  }
  return result;
}
export const same = (a: unknown, b: unknown) =>
  a === b || canonical(a) === canonical(b);
export type Choice = "local" | "remote" | "both";
export type Conflict = {
  files?: { local?: ItemFile[]; remote?: ItemFile[] };
  canCopy?: boolean;
  competing?: boolean;
  sameRecord?: boolean;
  historical?: boolean;
  key: string;
  local: string;
  remote: string;
};
export function reconcile(
  local: Snapshot,
  remote: Snapshot,
  base?: Snapshot,
  choices: Record<string, Choice> = {},
  copyTag = "copy",
  now = Date.now(),
) {
  const aligned = base
    ? { value: local, count: 0 }
    : alignSamples(local, remote, same);
  local = aligned.value;
  const conflicts: Conflict[] = [];
  function resolve<T>(
    key: string,
    l: T,
    r: T,
    b: T,
    describe: (x: T) => string,
  ): T {
    if (same(l, r) || same(r, b)) return l;
    if (same(l, b)) return r;
    conflicts.push({ key, local: describe(l), remote: describe(r) });
    return choices[key] === "remote" ? r : l;
  }
  const fields: Record<string, string> = {
    completedAt: "完成时间",
    focused: "今日重点",
    watched: "关注项目",
    stage: "项目阶段",
    paused: "暂停项目",
    resumeWhen: "恢复条件",
    goal: "项目目标",
    nextTask: "下一项任务",
    progressMode: "进度方式",
    amount: "当前数量",
    target: "目标数量",
    projectTitle: "记录时项目名",
    devices: "必需设备",
    spans: "投入区间",
    manual: "手动补记",
    savedAt: "保存时间",
    priority: "优先级",
    due: "截止日期",
    cadence: "周期",
    weekdays: "每周重复日",
    intervalDays: "间隔天数",
    repeatEvery: "周期倍数",
    cycleBase: "原计划",
    skipped: "本期跳过",
    snoozedUntil: "推迟至",
    series: "系列",
    monthDay: "重复日",
    steps: "子任务",
    archived: "归档",
    remind: "提醒",
    title: "标题",
    note: "内容",
    date: "日期",
    min: "预计分钟",
    dir: "方向",
    pool: "任务池",
    done: "完成",
    repeat: "重复",
    energy: "精力",
    checks: "打卡",
    habit: "习惯目标",
    habitEntries: "习惯手记",
    habitPauses: "休假区间",
    project: "项目",
    kind: "类型",
    image: "图片",
    files: "附件",
    source: "来源",
    url: "原始链接",
    category: "分类",
    tags: "标签",
    position: "阅读位置",
    study: "学习队列",
    studyMarks: "批注与问题",
    readingCopies: "阅读副本",
    reading: "在读",
    links: "关联条目",
    sec: "投入秒数",
    next: "下一步",
    more: "待续",
    time: "时间",
    tid: "关联任务",
    created: "创建日期",
    demo: "示例",
  };
  const sameOrder = (a: { id: string }[], b: { id: string }[]) =>
    a.length === b.length && a.every((row, i) => row.id === b[i].id);
  function rows<
    T extends {
      id: string;
      title: string;
      note: string;
      files?: ItemFile[];
      done?: boolean;
      completedAt?: number;
      cadence?: string;
    },
  >(kind: "items" | "logs", left: T[], right: T[], before: T[] = []) {
    const index = (a: T[]) => new Map(a.map((t) => [t.id, t]));
    const [l, r, b] = [index(left), index(right), index(before)];
    const result: T[] = [];
    // Keep one-sided timeline edits in their original order, including inserts.
    const [extra, primary] =
      kind === "logs" && base && sameOrder(before, right) ? [r, l] : [l, r];
    const order = [...extra.keys()]
      .filter((id) => !primary.has(id))
      .concat([...primary.keys()]);
    for (const id of order) {
      const a = l.get(id),
        z = r.get(id),
        old = b.get(id);
      const changed = new Set(
        [...Object.keys(a ?? {}), ...Object.keys(z ?? {})].filter(
          (k) => k !== "id" && !same(a?.[k as keyof T], z?.[k as keyof T]),
        ),
      );
      let takeLocal = a,
        takeRemote = z;
      if (a && z && old && kind === "items") {
        const merged = { ...a },
          alternate = { ...z };
        // Checking off the same occurrence on two devices is one completion.
        if (
          a.done &&
          z.done &&
          !old.done &&
          a.cadence &&
          a.cadence === z.cadence &&
          changed.size === 1 &&
          changed.has("completedAt")
        ) {
          result.push(
            (a.completedAt ?? Infinity) < (z.completedAt ?? Infinity) ? a : z,
          );
          continue;
        }
        let overlap = false;
        for (const key of changed) {
          const field = key as keyof T;
          if (
            (key === "studyMarks" || key === "readingCopies") &&
            !same(a[field], old[field]) &&
            !same(z[field], old[field])
          ) {
            const rows = mergeEntries(old[field], a[field], z[field]) as
              import("./model").ReadingCopy[] | undefined;
            if (
              rows &&
              rows.length <= (key === "studyMarks" ? maxMarks : maxCopies)
            ) {
              rows.sort((a, b) => b.at - a.at);
              merged[field] = alternate[field] = rows as T[keyof T];
              continue;
            }
          }
          if (
            (key === "checks" || key === "habitEntries") &&
            "kind" in a &&
            a.kind === "习惯" &&
            !same(a[field], old[field]) &&
            !same(z[field], old[field])
          ) {
            const days = mergeEntries(old[field], a[field], z[field]);
            if (days) {
              merged[field] = alternate[field] = days as T[keyof T];
              continue;
            }
          }
          if (same(a[field], old[field])) merged[field] = z[field];
          else if (same(z[field], old[field])) alternate[field] = a[field];
          else overlap = true;
        }
        // Treat related state transitions as a unit, even when different keys changed.
        for (const keys of [
          ["done", "reading", "completedAt", "skipped", "snoozedUntil"],
          ["remind", "acknowledged", "snoozedUntil", "skipped", "done"],
          [
            "date",
            "cadence",
            "repeat",
            "monthDay",
            "focused",
            "cycleBase",
            "weekdays",
            "intervalDays",
            "repeatEvery",
            "series",
            "skipped",
          ],
          ...(a.cadence || z.cadence || old.cadence
            ? [
                [
                  "date",
                  "cadence",
                  "repeat",
                  "monthDay",
                  "cycleBase",
                  "weekdays",
                  "intervalDays",
                  "repeatEvery",
                  "series",
                  "skipped",
                  "due",
                  "remind",
                  "snoozedUntil",
                  "done",
                  "completedAt",
                  "acknowledged",
                ],
              ]
            : []),
          ["stage", "paused", "watched"],
        ]) {
          const group = keys
            .filter((k) => changed.has(k))
            .map((k) => k as keyof T);
          if (
            group.some((k) => !same(a[k], old[k])) &&
            group.some((k) => !same(z[k], old[k]))
          ) {
            overlap = true;
            for (const k of group) {
              merged[k] = a[k];
              alternate[k] = z[k];
            }
          }
        }
        if (!overlap) {
          result.push(merged);
          continue;
        }
        takeLocal = merged;
        takeRemote = alternate;
      }
      const key = kind + "/" + id;
      const priorCount = conflicts.length;
      const row = resolve(key, takeLocal, takeRemote, old, (v) => {
        if (!v) return "已删除";
        const lines = [v.title];
        for (const key of changed) {
          if (key === "title") continue;
          const x = v[key as keyof T];
          if (key === "position") {
            lines.push(
              "阅读位置 · " +
                (positionText(x as import("./model").ReadingPosition) ||
                  "未设置"),
            );
            continue;
          }
          if (key === "study") {
            const p = x as import("./model").StudyPlan | undefined;
            lines.push(
              "学习队列 · " +
                (!p
                  ? "未加入"
                  : p.recommend
                    ? [p.pool, p.dir, p.min + " 分钟"].join(" · ")
                    : "不推荐"),
            );
            continue;
          }
          if (key === "studyMarks" || key === "readingCopies") {
            lines.push(
              fields[key] +
                " · " +
                (Array.isArray(x) && x.length
                  ? x
                      .map((m) =>
                        [
                          new Date(m.at).toLocaleString(),
                          positionText(m.position),
                          m.type === "question"
                            ? "待解"
                            : m.type === "resolved"
                              ? "已解"
                              : "",
                          m.text,
                        ]
                          .filter(Boolean)
                          .join(" · "),
                      )
                      .join("\n")
                  : "无"),
            );
            continue;
          }
          if (
            key === "habit" ||
            key === "habitEntries" ||
            key === "habitPauses"
          ) {
            lines.push(
              fields[key] + " · " + (x ? JSON.stringify(x) : "未设置"),
            );
            continue;
          }
          if (
            key === "cycleBase" &&
            x &&
            typeof x === "object" &&
            "date" in x
          ) {
            lines.push(
              "原计划 · " + Object.values(x).filter(Boolean).join(" · "),
            );
            continue;
          }
          if (key === "snoozedUntil" && typeof x === "number") {
            lines.push("推迟至 · " + new Date(x).toLocaleString());
            continue;
          }
          if (key === "files") {
            lines.push(
              "附件 · " +
                (Array.isArray(x)
                  ? x
                      .map((f) => f.name + " (" + bytes(fileSize(f)) + ")")
                      .join("、")
                  : "无"),
            );
            continue;
          }
          if (key === "note" && typeof x === "string") {
            lines.push("内容 · " + noteText(x));
            continue;
          }
          lines.push(
            (fields[key] || key) +
              " · " +
              (key === "steps" || key === "spans"
                ? JSON.stringify(x)
                : key === "image"
                  ? x
                    ? "已附图"
                    : "无图"
                  : x === true
                    ? "是"
                    : x === false
                      ? "否"
                      : (x ?? "（空）")),
          );
        }
        return lines.join("\n");
      });
      if (row) result.push(row);
      if (
        conflicts.length !== priorCount &&
        kind === "items" &&
        changed.has("files") &&
        !same(takeLocal?.files, takeRemote?.files)
      ) {
        conflicts[priorCount].files = {
          local: takeLocal?.files,
          remote: takeRemote?.files,
        };
      }
      if (
        conflicts.length !== priorCount &&
        kind === "items" &&
        takeLocal &&
        takeRemote &&
        "kind" in takeLocal &&
        "kind" in takeRemote &&
        takeLocal.kind === takeRemote.kind &&
        ["笔记", "资料库", "灵感"].includes(String(takeLocal.kind))
      ) {
        conflicts[priorCount].canCopy = true;
        if (choices[key] === "both") {
          const prefix = "conflict-" + copyTag + "-" + id;
          let copyId = prefix,
            number = 1;
          while (
            l.has(copyId) ||
            r.has(copyId) ||
            result.some((i) => i.id === copyId)
          )
            copyId = prefix + "-" + number++;
          result.push({
            ...takeRemote,
            id: copyId,
            title: takeRemote.title + "（副本）",
            demo: undefined,
          });
        }
      }
    }
    return result;
  }
  const items = rows("items", local.items, remote.items, base?.items);
  let logs = rows("logs", local.logs, remote.logs, base?.logs);
  // Only a combined timeline needs sorting. Reordering an existing snapshot
  // on a no-op sync would otherwise create a new server revision.
  if (!sameOrder(logs, remote.logs) && !sameOrder(logs, local.logs))
    logs.sort((a, b) => b.time - a.time);
  // Finishing a session supersedes a concurrent pause/resume of that same session.
  // Keep unrelated starts and conflicting end notes for explicit comparison.
  function live(timer: Snapshot["timer"]) {
    if (!timer) return null;
    const session = "session-" + timer.begin + "-" + timer.id;
    return logs.some(
      (l) =>
        !l.manual &&
        l.tid === timer.id &&
        (l.time === timer.begin || l.id === session),
    )
      ? null
      : settle(timer, now);
  }
  const left = live(local.timer),
    right = live(remote.timer),
    prior = live(base?.timer ?? null);
  const sameSession =
    left && right && left.id === right.id && left.begin === right.begin;
  // A deleted, otherwise unchanged row must not reappear just because
  // another record now occupies its former slot on the deleting device.
  const removed = new Set(base?.logs.map((log) => log.id));
  for (const log of logs) removed.delete(log.id);
  for (const conflict of conflicts) {
    if (conflict.key.startsWith("logs/")) removed.delete(conflict.key.slice(5));
  }
  const competing = competingSessions(
    local,
    remote,
    base,
    sameSession || same(left, prior) ? null : left,
    sameSession || same(right, prior) ? null : right,
    now,
    removed,
  );
  // Divergent endings of the same session use one ID. Preserve the losing
  // note as a local copy without appending a second duration to the timeline.
  const candidates: Log[] = [];
  const localLogs = new Map(local.logs.map((l) => [l.id, l]));
  const remoteLogs = new Map(remote.logs.map((l) => [l.id, l]));
  // The timeline choice already selects the complete rows of these IDs.
  // Do not also ask for an incompatible row-level decision.
  for (let i = conflicts.length - 1; i >= 0; i--) {
    const conflict = conflicts[i];
    if (!conflict.key.startsWith("logs/")) continue;
    if (competing?.affected.has(conflict.key.slice(5))) {
      conflicts.splice(i, 1);
      continue;
    }
    const id = conflict.key.slice(5),
      a = localLogs.get(id),
      b = remoteLogs.get(id);
    if (!a || !b) continue;
    conflict.sameRecord = true;
    candidates.push(choices[conflict.key] === "remote" ? a : b);
  }
  let timer = resolve("timer", left, right, prior, (t) =>
    t
      ? (items.find((i) => i.id === t.id)?.title ?? "计时") +
        " · " +
        new Date(t.begin).toLocaleString() +
        (t.focus
          ? " · " +
            roundDisplay(t, now).label +
            " · " +
            roundDisplay(t, now).status +
            " " +
            roundDisplay(t, now).display
          : t.start
            ? " 计时中"
            : " 已暂停") +
        " · 累计 " +
        Math.floor(elapsed(t, now) / 1000) +
        " 秒"
      : "无计时",
  );
  if (competing) {
    const key = competing.hasTimer ? "timer" : "overlappingLogs";
    const conflict = {
      key,
      competing: true,
      historical: competing.historical,
      local: competing.local,
      remote: competing.remote,
    };
    const existing = conflicts.findIndex((c) => c.key === key);
    if (existing >= 0) conflicts[existing] = conflict;
    else conflicts.push(conflict);
    const remoteWins = choices[key] === "remote";
    const dropped = remoteWins ? competing.localLogs : competing.remoteLogs;
    if (competing.hasTimer) timer = remoteWins ? right : left;
    const chosen = remoteWins ? remoteLogs : localLogs;
    const original = new Map(base?.logs.map((l) => [l.id, l]));
    logs = logs.filter((l) => !competing.affected.has(l.id));
    for (const id of competing.affected) {
      const row = chosen.get(id);
      if (row) logs.push(row);
    }
    logs.sort((a, b) => b.time - a.time);
    for (const log of dropped) {
      // The baseline itself is not a discarded edit. Skip it when a
      // newer version is adopted, but preserve a deletion's prior row.
      if (!chosen.has(log.id) || !same(log, original.get(log.id)))
        candidates.push(log);
    }
  }
  // A project removed on one device can still have new children on another.
  // Honor the project decision while keeping those children as independent items.
  const projects = new Set(
    items.filter((i) => i.kind === "项目").map((i) => i.id),
  );
  const detached: string[] = [];
  for (const [index, i] of items.entries()) {
    if (i.project && !projects.has(i.project)) {
      detached.push(i.title);
      items[index] = { ...i, project: "" };
    }
  }
  if (timer) {
    const index = items.findIndex((i) => i.id === timer?.id && i.skipped);
    if (index !== -1) {
      const task = items[index];
      const fromLocal = local.items.find((i) => i.id === task.id);
      const keep = fromLocal?.skipped
        ? remote.items.find((i) => i.id === task.id)
        : fromLocal;
      const key = "active/" + task.id;
      const skipped = "保留跳过，放弃未保存的计时 · " + task.title;
      const running = "保留本期和计时 · " + task.title;
      conflicts.push({
        key,
        local: fromLocal?.skipped ? skipped : running,
        remote: fromLocal?.skipped ? running : skipped,
      });
      if (
        keep &&
        !keep.skipped &&
        (choices[key] === "remote") === !!fromLocal?.skipped
      )
        items[index] = {
          ...keep,
          project: projects.has(keep.project) ? keep.project : "",
        };
      else timer = null;
    }
  }
  if (timer && !items.some((i) => i.id === timer.id && i.kind === "待办")) {
    const active = [...local.items, ...remote.items].find(
      (i) => i.id === timer.id && i.kind === "待办",
    );
    if (active) {
      const key = "active/" + timer.id;
      const exists = local.items.some((i) => i.id === timer.id);
      const keep = "保留计时和任务 · " + active.title,
        remove = "保留删除并放弃未保存的计时";
      conflicts.push({
        key,
        local: exists ? keep : remove,
        remote: exists ? remove : keep,
      });
      if ((choices[key] === "remote") !== exists)
        items.push({
          ...active,
          project: projects.has(active.project) ? active.project : "",
        });
    }
  }
  const dirs = [...new Set([...remote.dirs, ...local.dirs])];
  const growth = dirs.flatMap((dir) => {
    const get = (s?: Snapshot) => s?.growth?.find((g) => g.dir === dir);
    const g = resolve(
      "growth/" + dir,
      get(local),
      get(remote),
      get(base),
      (x) =>
        x
          ? dir +
            " · " +
            (x.target ? x.target + " 分钟" : "无目标") +
            " · " +
            x.next +
            " · " +
            x.outcomes.map((o) => o.day + " " + o.text).join(" / ")
          : "未设置",
    );
    return g ? [g] : [];
  });
  const data: Snapshot = {
    ...(growth.length ? { growth } : {}),
    items,
    logs,
    timer:
      timer && !items.some((i) => i.id === timer.id && i.kind === "待办")
        ? null
        : timer,
    dark: local.dark,
    dirs,
    pools: [...new Set([...remote.pools, ...local.pools])],
  };
  return { data, conflicts, detached, candidates, sampleCount: aligned.count };
}
export function anchor(
  d: Data,
  endpoint: string,
  head: Head,
): SyncPoint | undefined {
  const s = d.local?.sync;
  return s &&
    s.endpoint === endpoint &&
    s.space === head.space &&
    s.revision <= head.revision
    ? s
    : undefined;
}

export async function syncOnce(
  current: Data,
  token: string,
  signal: AbortSignal,
  report?: (message: string) => void,
): Promise<Data> {
  const point = current.local?.sync;
  if (!point) throw Error("请先手动同步");
  const { endpoint, space, revision, base } = point;
  const local = snapshot(current);
  const clean = same(local, { ...base, dark: local.dark });
  const mismatch = "空间不符或版本回退，请检查服务器";
  if (clean) {
    const status = await request(
      endpoint,
      token,
      undefined,
      signal,
      "/revision",
    );
    if (status.space !== space || status.revision < revision)
      throw Error(mismatch);
    if (
      status.revision === revision &&
      (current.cache?.onDemand ||
        ![...groupOriginals(current.items).keys()].some(
          (key) => current.cache?.remote[key],
        ))
    )
      return current;
  }
  const head = await exchange(endpoint, token, undefined, signal, {
    local: current,
    device: current,
    report,
  });
  if (!anchor(current, endpoint, head) || !head.data) throw Error(mismatch);
  // Fast-forward when only one side changed, including removals and reordering.
  const remote = { ...head.data, dark: local.dark };
  let value = local;
  if (clean) value = remote;
  else if (!same(remote, { ...base, dark: local.dark })) {
    const merged = reconcile(local, remote, base);
    if (merged.conflicts.some((c) => c.competing))
      throw new SyncConflict(
        "两端计时或投入时间冲突，请在设置中预览并选择保留的投入",
      );
    if (merged.conflicts.length || merged.detached.length)
      throw new SyncConflict("两端修改冲突，请在设置中预览同步");
    value = checked(merged.data);
  }
  if (!same(value, remote) && incompatible(value, head))
    throw Error(incompatibleMessage);
  carryOriginals(head.data, value);
  const ack = same(value, remote)
    ? head
    : await exchange(
        endpoint,
        token,
        {
          space,
          revision: head.revision,
          recordBase: head.recordsSupported ? head.data : undefined,
          incremental: head.incremental,
          filesSupported: head.filesSupported,
          originalsSupported: head.originalsSupported,
          planningSupported: head.planningSupported,
          extendedPlanningSupported: head.extendedPlanningSupported,
          studySupported: head.studySupported,
          focusSupported: head.focusSupported,
          data: { ...value, dark: head.data.dark },
        },
        signal,
        { report, device: current },
      );
  const sync = { endpoint, space, revision: ack.revision, base: value };
  const next =
    current.local && same(local, value)
      ? { ...current, local: { ...current.local, sync } }
      : checkpoint(current, value, sync);
  return withRemoteFiles(next, ack);
}

// The server never sees device cache preferences, only ordinary file references.
export function withRemoteFiles(next: Data, head: Head): Data {
  if (head.data) carryOriginals(head.data, next);
  if (!next.cache) return next;
  const remote = { ...next.cache.remote };
  const deferred = new Set(head.deferred);
  for (const key of groupOriginals(next.items).keys()) {
    if (deferred.has(key)) remote[key] = head.revision;
    else delete remote[key];
  }
  return { ...next, cache: { ...next.cache, remote } };
}

export function remoteClient(
  point: SyncPoint,
  token: string,
  signal: AbortSignal,
  revision = point.revision,
) {
  return partClient(
    point.endpoint,
    token,
    { space: point.space, revision },
    signal,
  );
}
