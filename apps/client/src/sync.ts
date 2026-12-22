import { checked, checkpoint, LIMIT, snapshot } from "./backup";
import type { Data, Snapshot, SyncPoint } from "./model";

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
export type Head = { space: string; revision: number; data: Snapshot | null };
export class RetrySync extends Error {}

type Write = { space: string; revision: number; data: Snapshot };
async function request(
  endpoint: string,
  token: string,
  write?: Write,
  signal?: AbortSignal,
  revisionOnly = false,
) {
  if (!token.trim()) throw Error("请输入设备令牌");
  const body = write
    ? JSON.stringify({ ...write, data: snapshot(write.data) })
    : undefined;
  if (body && new Blob([body]).size > LIMIT)
    throw Error("工作区超过 32 MiB，无法同步");
  const response = await fetch(
    endpointOf(endpoint) +
      "/api/v1/workspace" +
      (revisionOnly ? "/revision" : ""),
    {
      method: write ? "PUT" : "GET",
      headers: {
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
  if (response.status === 401) throw Error("设备令牌无效或已撤销");
  if (response.status >= 500 || response.status === 429)
    throw new RetrySync("同步服务暂不可用");
  if (response.status === 409)
    throw new RetrySync("远端已变化，请重新预览后再同步");
  if (!response.ok) throw Error("同步服务返回错误 " + response.status);
  const result = await response.json();
  if (
    typeof result.space !== "string" ||
    !result.space ||
    !Number.isSafeInteger(result.revision) ||
    result.revision < 0
  )
    throw Error("服务器返回的工作区格式无效");
  return result;
}

export async function exchange(
  endpoint: string,
  token: string,
  write?: Write,
  signal?: AbortSignal,
): Promise<Head> {
  const result = await request(endpoint, token, write, signal);
  if ((result.data === null) !== (result.revision === 0))
    throw Error("服务器返回的工作区格式无效");
  const data = result.data === null ? null : checked(result.data);
  if (
    write &&
    (result.space !== write.space ||
      result.revision < write.revision ||
      !same(data, write.data))
  )
    throw Error("服务器回执与提交内容不一致，请重新预览");
  return { space: result.space, revision: result.revision, data };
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
export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
type Choice = "local" | "remote";
export type Conflict = { key: string; local: string; remote: string };
export function reconcile(
  local: Snapshot,
  remote: Snapshot,
  base?: Snapshot,
  choices: Record<string, Choice> = {},
) {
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
    project: "项目",
    kind: "类型",
    image: "图片",
    source: "来源",
    url: "原始链接",
    category: "分类",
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
  function rows<T extends { id: string; title: string; note: string }>(
    kind: "items" | "logs",
    left: T[],
    right: T[],
    before: T[] = [],
  ) {
    const index = (a: T[]) => new Map(a.map((t) => [t.id, t]));
    const [l, r, b] = [index(left), index(right), index(before)];
    const result: T[] = [];
    const order = [...l.keys()]
      .filter((id) => !r.has(id))
      .concat([...r.keys()]);
    for (const id of order) {
      const a = l.get(id),
        z = r.get(id),
        old = b.get(id);
      const changed = new Set(
        [...Object.keys(a ?? {}), ...Object.keys(z ?? {})].filter(
          (k) => k !== "id" && !same(a?.[k as keyof T], z?.[k as keyof T]),
        ),
      );
      if (a && z && old && kind === "items") {
        const merged = { ...a };
        let overlap = false;
        for (const key of changed) {
          const field = key as keyof T;
          if (same(a[field], old[field])) merged[field] = z[field];
          else if (!same(z[field], old[field])) overlap = true;
        }
        if (!overlap) {
          result.push(merged);
          continue;
        }
      }
      const row = resolve(kind + "/" + id, a, z, old, (v) => {
        if (!v) return "已删除";
        const lines = [v.title];
        for (const key of changed) {
          if (key === "title") continue;
          const x = v[key as keyof T];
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
                      : x || "（空）"),
          );
        }
        return lines.join("\n");
      });
      if (row) result.push(row);
    }
    return result;
  }
  const items = rows("items", local.items, remote.items, base?.items);
  const logs = rows("logs", local.logs, remote.logs, base?.logs).sort(
    (a, b) => b.time - a.time,
  );
  const timer = resolve(
    "timer",
    local.timer,
    remote.timer,
    base?.timer ?? null,
    (t) =>
      t
        ? (items.find((i) => i.id === t.id)?.title ?? "计时") +
          " · " +
          new Date(t.begin).toLocaleString() +
          (t.start ? " 计时中" : " 已暂停") +
          " · 累计 " +
          Math.floor(t.ms / 1000) +
          " 秒"
        : "无计时",
  );
  // An ended session cannot be resurrected from a stale client.
  const ended =
    timer &&
    logs.some(
      (l) =>
        !l.manual &&
        l.tid === timer.id &&
        (l.time === timer.begin ||
          l.id === "session-" + timer.begin + "-" + timer.id),
    );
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
    timer: ended ? null : timer,
    dark: local.dark,
    dirs,
    pools: [...new Set([...remote.pools, ...local.pools])],
  };
  return { data, conflicts };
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
): Promise<Data> {
  const point = current.local?.sync;
  if (!point) throw Error("请先手动同步");
  const { endpoint, space, revision, base } = point;
  const local = snapshot(current);
  const clean = same(local, { ...base, dark: local.dark });
  const mismatch = "空间不符或版本回退，请检查服务器";
  if (clean) {
    const status = await request(endpoint, token, undefined, signal, true);
    if (status.space !== space || status.revision < revision)
      throw Error(mismatch);
    if (status.revision === revision) return current;
  }
  const head = await exchange(endpoint, token, undefined, signal);
  if (!anchor(current, endpoint, head) || !head.data) throw Error(mismatch);
  // Fast-forward when only one side changed, including removals and reordering.
  const remote = { ...head.data, dark: local.dark };
  let value = local;
  if (clean) value = remote;
  else if (!same(remote, { ...base, dark: local.dark })) {
    const merged = reconcile(local, remote, base);
    if (merged.conflicts.length)
      throw Error("两端修改冲突，请在设置中预览同步");
    value = checked(merged.data);
  }
  const ack = same(value, remote)
    ? head
    : await exchange(
        endpoint,
        token,
        {
          space,
          revision: head.revision,
          data: { ...value, dark: head.data.dark },
        },
        signal,
      );
  const sync = { endpoint, space, revision: ack.revision, base: value };
  if (current.local && same(local, value)) {
    return { ...current, local: { ...current.local, sync } };
  }
  return checkpoint(current, value, sync);
}
