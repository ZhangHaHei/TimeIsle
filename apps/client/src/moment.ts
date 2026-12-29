import {
  add,
  devices,
  draw,
  duration,
  eligible,
  type Device,
  type Item,
  type Log,
} from "./model";
import { report, reportWindow } from "./practice";
import { fold, validTags } from "./tags";

export const modes = [
  "按方向推荐",
  "纯随机",
  "续做",
  "均衡",
  "短任务",
  "灵感探索",
] as const;
export type Scene = {
  minutes: number;
  pool: string;
  dir: string;
  place: string;
  energy: number;
  available?: Device[];
  mode: (typeof modes)[number];
};
export const defaults: Scene = {
  minutes: 30,
  pool: "",
  dir: "",
  place: "",
  energy: 3,
  mode: modes[0],
};
export const durations = [5, 15, 30, 60, 120, 0];
export const locationTag = (place: string) => "地点-" + place;
export function locations(item: Item) {
  return (item.tags ?? [])
    .filter((t) => t.startsWith("地点-") && t.length > 3)
    .map((t) => t.slice(3));
}
export function placeOptions(items: Item[]) {
  const values = new Map<string, string>();
  for (const place of [
    "家里",
    "办公室",
    "通勤",
    "户外",
    ...items.flatMap(locations),
  ]) {
    if (!values.has(fold(place))) values.set(fold(place), place);
  }
  return [...values.values()];
}
export type Preset = Scene & { name: string };
export function validPresets(value: unknown): value is Preset[] {
  return (
    Array.isArray(value) &&
    value.every(
      (p) =>
        p &&
        typeof p.name === "string" &&
        p.name.trim() === p.name &&
        p.name.length > 0 &&
        p.name.length <= 30 &&
        typeof p.pool === "string" &&
        typeof p.dir === "string" &&
        typeof p.place === "string" &&
        (!p.place || validTags([locationTag(p.place)])) &&
        Number.isSafeInteger(p.minutes) &&
        p.minutes >= 0 &&
        [1, 2, 3].includes(p.energy) &&
        modes.includes(p.mode) &&
        (p.available === undefined ||
          (Array.isArray(p.available) &&
            p.available.every((d: Device) => devices.includes(d)) &&
            new Set(p.available).size === p.available.length)),
    ) &&
    new Set(value.map((p) => fold(p.name))).size === value.length
  );
}
export function missingField(p: Scene, pools: string[], dirs: string[]) {
  if (p.pool && !pools.includes(p.pool))
    return "任务池「" + p.pool + "」已不存在";
  if (p.dir && !dirs.includes(p.dir)) return "方向「" + p.dir + "」已不存在";
  return "";
}
export function candidates(
  scene: Scene,
  tasks: Item[],
  suggestions: Item[],
  latest: Map<string, Log>,
) {
  return eligible(
    tasks,
    scene.minutes,
    scene.pool,
    scene.energy,
    scene.available,
    suggestions,
  ).filter((t) => {
    if (t.archived || (scene.dir && scene.dir !== t.dir)) return false;
    if (scene.mode === "续做" && !latest.get(t.id)?.more) return false;
    const places = locations(t);
    return (
      !scene.place ||
      !places.length ||
      places.some((p) => fold(p) === fold(scene.place))
    );
  });
}

export function recommend(
  scene: Scene,
  options: Item[],
  seen: string[],
  logs: Log[],
  now: number,
  rng = Math.random,
) {
  if (!options.length) return;
  const history = new Set(seen);
  let rest = options.filter((t) => !history.has(t.id));
  const newRound = !rest.length;
  if (newRound)
    rest =
      options.length > 1
        ? options.filter((t) => t.id !== seen.at(-1))
        : options;
  let why: string;
  switch (scene.mode) {
    case "均衡": {
      const { from, to } = reportWindow(now, 7);
      const totals = new Map<string, number>();
      for (const { log, seconds } of report(logs, from, to))
        totals.set(log.dir, (totals.get(log.dir) ?? 0) + seconds);
      const score = (t: Item) => totals.get(t.dir) ?? 0;
      const min = rest.reduce((n, t) => Math.min(n, score(t)), Infinity);
      rest = rest.filter((t) => score(t) === min);
      why = "这个方向近 7 天投入 " + duration(min) + "，在剩余方向中最少";
      break;
    }
    case "短任务": {
      const min = rest.reduce((n, t) => Math.min(n, t.min), Infinity);
      rest = rest.filter((t) => t.min === min);
      why = "预计 " + min + " 分钟，在剩余候选中用时最短";
      break;
    }
    case "续做":
      why = "上次选了「下次继续」，现在有时间接着做";
      break;
    case "灵感探索":
      why = "主动探索 · 只浏览灵感，保存待办后再行动";
      break;
    case "纯随机":
      why = "剩余 " + rest.length + " 项等概率抽取";
      break;
    default:
      why =
        "先从 " +
        new Set(rest.map((t) => t.dir)).size +
        " 个方向等概率抽取，再选一项";
  }
  const item =
    scene.mode === "纯随机" || scene.mode === "灵感探索"
      ? rest[Math.floor(rng() * rest.length)]
      : draw(rest, [], rng);
  if (scene.place && scene.mode !== "灵感探索")
    why += " · " + (locations(item).length ? "适合" + scene.place : "地点不限");
  return { id: item.id, seen: newRound ? [item.id] : [...seen, item.id], why };
}

export type Visits = {
  day: string;
  shown: string[];
  hidden: string[];
  later: { id: string; until: string }[];
  off: boolean;
};
export const initialVisits: Visits = {
  day: "",
  shown: [],
  hidden: [],
  later: [],
  off: false,
};
const ids = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.every((id) => typeof id === "string") &&
  v.length === new Set(v).size;
export function validVisits(v: unknown): v is Visits {
  const x = v as Visits;
  return (
    !!x &&
    typeof x.day === "string" &&
    typeof x.off === "boolean" &&
    ids(x.shown) &&
    x.shown.length <= 3 &&
    ids(x.hidden) &&
    Array.isArray(x.later) &&
    x.later.every(
      (t) => t && typeof t.id === "string" && typeof t.until === "string",
    )
  );
}
export function discoverable(ideas: Item[], v: Visits, today: string) {
  const skip = new Set([
    ...v.hidden,
    ...v.later.filter((t) => t.until > today).map((t) => t.id),
  ]);
  return ideas.filter(
    (i) => i.kind === "灵感" && !i.archived && !skip.has(i.id),
  );
}
// Keep the consumed slots even if an idea is removed or hidden during the day.
export function revisit(
  ideas: Item[],
  saved: Visits,
  today: string,
  action: "show" | "next" | "later" | "hide" = "show",
) {
  if (saved.off) return saved;
  const old = ideas.filter((i) => i.created < today);
  const last = saved.shown.at(-1);
  let v =
    saved.day === today
      ? saved
      : {
          ...saved,
          day: today,
          shown: [],
          later: saved.later,
        };
  if (last && saved.day === today) {
    if (action === "hide" && !saved.hidden.includes(last))
      v = { ...v, hidden: [...v.hidden, last] };
    if (action === "later")
      v = { ...v, later: [...v.later, { id: last, until: add(today, 1) }] };
  }
  const pool = discoverable(old, v, today).sort(
    (a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id),
  );
  if (action === "show" && v.shown.length && pool.some((i) => i.id === last))
    return v;
  if (v.shown.length >= 3) return v;
  const start = pool.findIndex((i) => i.id === last) + 1;
  const due = new Set(
    saved.later.filter((t) => t.until <= today).map((t) => t.id),
  );
  const next =
    pool.find((i) => due.has(i.id) && !v.shown.includes(i.id)) ??
    [...pool.slice(start), ...pool.slice(0, start)].find(
      (i) => !v.shown.includes(i.id),
    );
  return next
    ? {
        ...v,
        shown: [...v.shown, next.id],
        later: v.later.filter((t) => t.id !== next.id),
      }
    : v;
}
