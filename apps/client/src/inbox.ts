import { make, type Item, type Data } from "./model";
import { noteText, originalUrl } from "./library";
import { same } from "./sync";

export const destinations = [
  "灵感",
  "资料库",
  "笔记",
  "愿望",
  "待办",
  "项目",
  "归档",
] as const;
export type Destination = (typeof destinations)[number] | "移回";
export type Move = { original: Item; to: Destination; edited?: Item };
export type Change = {
  before: Item[];
  after: Item[];
  created: Item[];
  label: string;
};

export function sourceKind(item: Item) {
  return originalUrl(item) || item.files?.length ? "资料库" : "灵感";
}

export function actionFor(item: Item, kind: "待办" | "项目") {
  return make(kind, item.title, {
    note: noteText(item.note),
    source: item.id,
    ...(item.tags?.length ? { tags: item.tags } : {}),
    project: kind === "待办" ? item.project : "",
    dir: item.dir,
    min: kind === "待办" ? 15 : 0,
  });
}

// Apply the complete review or none of it. Only a new action gets a new ID.
export function organize(items: Item[], moves: Move[], action?: Item) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const changed = new Map<string, Item>();
  const created: Item[] = [];
  if (!moves.length || (action && moves.length !== 1)) return null;
  for (const { original, to, edited } of moves) {
    const item = edited ?? original;
    if (
      original.kind !== "收件箱" ||
      changed.has(original.id) ||
      (original !== byId.get(original.id) &&
        !same(original, byId.get(original.id))) ||
      item.id !== original.id ||
      !item.title.trim()
    )
      return null;
    if (to === "归档" || to === "移回") {
      if (!!original.archived === (to === "归档")) return null;
      changed.set(item.id, {
        ...item,
        demo: undefined,
        archived: to === "归档",
      });
    } else if (to === "项目" || to === "待办") {
      const child = action ?? actionFor(item, to);
      if (child.kind !== to || child.source !== item.id || byId.has(child.id))
        return null;
      created.push(child);
      changed.set(item.id, {
        ...item,
        kind: sourceKind(item),
        archived: false,
      });
    } else {
      changed.set(item.id, {
        ...item,
        demo: undefined,
        kind: to,
        archived: false,
      });
    }
  }
  const label = moves.every((m) => m.to === "归档")
    ? "归档"
    : moves.every((m) => m.to === "移回")
      ? "移回"
      : "整理";
  return {
    items: [...created, ...items.map((i) => changed.get(i.id) ?? i)],
    undo: {
      before: moves.map((m) => m.edited ?? m.original),
      after: Array.from(changed.values()),
      created,
      label,
    },
  };
}

export function undoOrganization(data: Data, change: Change) {
  const current = new Map(data.items.map((i) => [i.id, i]));
  const restore = new Map(change.before.map((i) => [i.id, i]));
  const remove = new Set(change.created.map((i) => i.id));
  if (
    [...change.after, ...change.created].some(
      (i) => !same(i, current.get(i.id)),
    ) ||
    (data.timer && remove.has(data.timer.id)) ||
    data.logs.some((l) => remove.has(l.tid)) ||
    data.items.some(
      (i) =>
        i.links?.some((id) => remove.has(id)) ||
        remove.has(i.habit?.task ?? "") ||
        remove.has(i.project) ||
        remove.has(i.source ?? "") ||
        remove.has(i.series ?? ""),
    )
  )
    return null;
  return data.items
    .filter((i) => !remove.has(i.id))
    .map((i) => restore.get(i.id) ?? i);
}
