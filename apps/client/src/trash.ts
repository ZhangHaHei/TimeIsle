import {
  uid,
  type Data,
  type Deleted,
  type Item,
  type Log,
  type Relation,
  type Snapshot,
} from "./model";
import { conflicts, intervals } from "./practice";

export const retention = 30 * 86400000;

export function protectedIds(data: Data) {
  const task = data.items.find((i) => i.id === data.timer?.id);
  return new Set([task?.id, task?.project].filter(Boolean));
}

// Store each detached edge once. A partial restore hands it to the endpoint
// still in the bin, so either a project or its tasks can be restored first.
function capture(
  data: Data,
  items: Item[],
  logs: Log[],
  at: number,
  remote: boolean,
): Deleted[] {
  const meta = () => ({ key: uid(), at, remote });
  const edges = new Map(items.map((i) => [i.id, [] as Relation[]]));
  if (items.length) {
    for (const i of data.items) {
      const add = (kind: Relation["kind"], to: string) =>
        (edges.get(to) ?? edges.get(i.id))?.push({ from: i.id, to, kind });
      if (i.project) add("project", i.project);
      for (const to of i.links ?? []) add("links", to);
    }
  }
  return [
    ...items.map((item) => ({
      ...meta(),
      item,
      relations: edges.get(item.id)!,
    })),
    ...logs.map((log) => ({ ...meta(), log })),
    ...(data.trash ?? []),
  ];
}

export function incomingTrash(data: Data, next: Snapshot, at: number) {
  const items = new Set(next.items.map((i) => i.id));
  const logs = new Set(next.logs.map((l) => l.id));
  const removed = data.items.filter((i) => !i.demo && !items.has(i.id));
  const records = data.logs.filter((l) => !l.demo && !logs.has(l.id));
  return removed.length || records.length
    ? capture(data, removed, records, at, true)
    : data.trash;
}

export function recycle(
  data: Data,
  items: Item[],
  logs: Log[],
  at = Date.now(),
): Data {
  const ids = new Set(items.map((i) => i.id));
  const removed = new Set(logs);
  const currentItems = new Set(data.items);
  const currentLogs = new Set(data.logs);
  const locked = protectedIds(data);
  if (items.some((i) => locked.has(i.id)))
    throw Error("请先结束当前专注，再移除任务或所属项目");
  if (
    (!items.length && !logs.length) ||
    ids.size !== items.length ||
    removed.size !== logs.length ||
    items.some((i) => !currentItems.has(i)) ||
    logs.some((l) => !currentLogs.has(l))
  )
    throw Error("所选内容已变化，请重新选择");
  return {
    ...data,
    trash: capture(data, items, logs, at, false),
    items: data.items
      .filter((i) => !ids.has(i.id))
      .map((i) => {
        const detach = ids.has(i.project);
        const unlink = i.links?.some((id) => ids.has(id));
        if (!detach && !unlink) return i;
        return {
          ...i,
          ...(detach ? { project: "" } : {}),
          ...(unlink ? { links: i.links!.filter((id) => !ids.has(id)) } : {}),
        };
      }),
    logs: data.logs.filter((l) => !removed.has(l)),
  };
}

function remaining(data: Data, entries: Deleted[]) {
  const keys = new Set(entries);
  const rest = (data.trash ?? []).filter((e) => !keys.has(e));
  if (
    !entries.length ||
    keys.size !== entries.length ||
    rest.length + entries.length !== data.trash?.length
  )
    throw Error("回收站已变化，请重新选择");
  return rest;
}

export function discard(data: Data, entries: Deleted[]): Data {
  const rest = remaining(data, entries);
  const gone = new Set(
    entries.flatMap((e) => ("item" in e ? [e.item.id] : [])),
  );
  return {
    ...data,
    trash: rest.map((e) =>
      "item" in e
        ? {
            ...e,
            relations: e.relations.filter(
              (r) => !gone.has(r.from) && !gone.has(r.to),
            ),
          }
        : e,
    ),
  };
}

export function restore(data: Data, entries: Deleted[], now = Date.now()) {
  const rest = remaining(data, entries);
  const live = new Map(data.items.map((i) => [i.id, i]));
  const logIds = new Set(data.logs.map((l) => l.id));
  const logs = [...data.logs];
  const relations: Relation[] = [];
  const warnings = new Set<string>();
  for (const entry of entries) {
    if ("log" in entry) {
      const l = entry.log;
      if (logIds.has(l.id))
        throw Error("已有同一条时间记录，无法重复恢复 · " + l.title);
      for (const { start, end } of intervals(l)) {
        if (data.timer && conflicts([], data.timer, start, end, now).length)
          throw Error("与其他记录或计时重叠，请先核对 · " + l.title);
      }
      logs.push(l);
      logIds.add(l.id);
    } else {
      const i = entry.item;
      if (live.has(i.id)) throw Error("同一条目已存在，无法覆盖 · " + i.title);
      const item = { ...i, project: "" };
      if (item.links) item.links = [];
      if (i.pool && !data.pools.includes(i.pool)) {
        warnings.add("原任务池已移除，相关任务将转为未分组");
        item.pool = "";
      }
      live.set(i.id, item);
      relations.push(...entry.relations);
    }
  }
  if (logs.length !== data.logs.length) {
    // Existing records may overlap each other. Only block intersections
    // involving a restored span, including other records in this batch.
    const spans = logs
      .flatMap((l, index) =>
        intervals(l).map((span) => ({
          ...span,
          restored: index >= data.logs.length,
          title: l.title,
        })),
      )
      .sort((a, b) => a.start - b.start);
    let occupiedUntil = 0,
      restoredUntil = 0,
      lastTitle = "";
    for (const span of spans) {
      if (span.start >= span.end) continue;
      if (span.start < (span.restored ? occupiedUntil : restoredUntil))
        throw Error(
          "与其他记录或计时重叠，请先核对 · " +
            (span.restored ? span.title : lastTitle),
        );
      occupiedUntil = Math.max(occupiedUntil, span.end);
      if (span.restored) {
        restoredUntil = span.end;
        lastTitle = span.title;
      }
    }
  }
  const pending = new Map<string, Relation[]>();
  for (const edge of relations) {
    const { from, to, kind } = edge;
    const source = live.get(from),
      target = live.get(to);
    if (!source || !target) {
      const missing = source ? to : from;
      if (!pending.has(missing)) pending.set(missing, []);
      pending.get(missing)!.push(edge);
      warnings.add("部分关联内容不在工作区，暂不连接");
    } else if (kind === "project") {
      if (
        target.kind !== "项目" ||
        (source.project && source.project !== to) ||
        source.id === data.timer?.id
      ) {
        warnings.add("保留现有项目归属和正在计时的任务");
      } else live.set(from, { ...source, project: to });
    } else if (!source.links?.includes(to)) {
      live.set(from, { ...source, links: [...(source.links ?? []), to] });
    }
  }
  const trash = rest.map((e) => {
    if (!("item" in e)) return e;
    const edges = pending.get(e.item.id);
    if (!edges) return e;
    pending.delete(e.item.id);
    return { ...e, relations: [...e.relations, ...edges] };
  });
  if (logs.length !== data.logs.length) logs.sort((a, b) => b.time - a.time);
  return {
    data: { ...data, items: [...live.values()], logs, trash },
    warnings: [...warnings],
  };
}
