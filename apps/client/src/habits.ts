import { add, date, type HabitPlan, type Item, type Log } from "./model";
import { weekday } from "./planning";
import { boundary, report } from "./practice";
export const periods = { day: "每天", week: "每周", month: "每月" };
export const metrics = {
  days: "天数",
  count: "次数",
  minutes: "时长",
  quantity: "数量",
};
export const units = {
  days: "天",
  count: "次",
  minutes: "分钟",
  quantity: "页",
};
export const initialHabit: HabitPlan = {
  metric: "days",
  period: "day",
  unit: "天",
  target: 1,
  task: "",
};
export const vacation = (t: Item) => t.habitPauses?.at(-1)?.end === 0;
const validUnit = (s: string) =>
  typeof s === "string" &&
  !!s.trim() &&
  s.trim() === s &&
  Array.from(s).length <= 10 &&
  !/[\p{Cc}]/u.test(s);
const positive = (n: number) =>
  Number.isSafeInteger(n) && n > 0 && n <= 1000000;
const validDay = (day: string) =>
  typeof day === "string" &&
  /^\d{4}-\d\d-\d\d$/.test(day) &&
  date(+new Date(day + "T12:00:00")) === day;
export function validHabit(t: Item) {
  const p = t.habit;
  if (
    p === undefined &&
    t.habitEntries === undefined &&
    t.habitPauses === undefined
  )
    return true;
  if (
    t.kind !== "习惯" ||
    !p ||
    Object.keys(p).length !== 5 ||
    typeof p.metric !== "string" ||
    !Object.hasOwn(metrics, p.metric) ||
    typeof p.period !== "string" ||
    !Object.hasOwn(periods, p.period) ||
    !positive(p.target) ||
    !validUnit(p.unit) ||
    typeof p.task !== "string" ||
    (p.metric === "quantity" ? !!p.task : p.unit !== units[p.metric])
  )
    return false;
  if (
    p.metric === "days" &&
    p.target > { day: 1, week: 7, month: 31 }[p.period]
  )
    return false;
  const entries = t.habitEntries === undefined ? [] : t.habitEntries;
  const seen = new Set<string>();
  if (!Array.isArray(entries)) return false;
  for (const e of entries) {
    if (
      !e ||
      Object.keys(e).length !== 4 ||
      !["count", "minutes", "quantity"].includes(e.metric) ||
      !validDay(e.day) ||
      !positive(e.value) ||
      !validUnit(e.unit) ||
      (e.metric !== "quantity" && e.unit !== units[e.metric])
    )
      return false;
    const key = [e.day, e.metric, e.unit].join("/");
    if (seen.has(key)) return false;
    seen.add(key);
  }
  const pauses = t.habitPauses === undefined ? [] : t.habitPauses;
  if (!Array.isArray(pauses)) return false;
  let last = 0;
  for (const v of pauses) {
    if (
      !v ||
      Object.keys(v).length !== 2 ||
      ![v.start, v.end].every(
        (n) =>
          Number.isSafeInteger(n) && n >= 0 && Number.isFinite(+new Date(n)),
      ) ||
      v.start < last ||
      v.start <= 0 ||
      (v.end !== 0 && v.end < v.start)
    )
      return false;
    last = v.end || Infinity;
  }
  return true;
}
export function toggleVacation(t: Item, now: number): Item {
  const pauses = [...(t.habitPauses ?? [])];
  const last = pauses.at(-1);
  if (last && now < (last.end || last.start)) return t;
  if (last && last.end === 0) pauses[pauses.length - 1] = { ...last, end: now };
  else pauses.push({ start: now, end: 0 });
  return { ...t, habit: t.habit ?? initialHabit, habitPauses: pauses };
}
export function logHabit(t: Item, day: string, value: number): Item {
  if (vacation(t) || !validDay(day) || !(value === 0 || positive(value)))
    return t;
  const { metric, unit } = t.habit ?? initialHabit;
  if (metric === "days") {
    const checks = new Set(t.checks);
    if (value) checks.add(day);
    else checks.delete(day);
    return { ...t, checks: [...checks].sort() };
  }
  const entries = (t.habitEntries ?? []).filter(
    (e) => e.day !== day || e.metric !== metric || e.unit !== unit,
  );
  if (value) entries.push({ day, metric, unit, value });
  return {
    ...t,
    habitEntries: entries.sort((a, b) => a.day.localeCompare(b.day)),
  };
}
export function periodBounds(day: string, period: HabitPlan["period"]) {
  const start =
    period === "month"
      ? day.slice(0, 8) + "01"
      : period === "week"
        ? add(day, 1 - weekday(day))
        : day;
  const end =
    period === "month"
      ? add(start, 32).slice(0, 8) + "01"
      : add(start, period === "week" ? 7 : 1);
  return { start, end };
}
export function habitProgress(
  t: Item,
  day: string,
  items: Item[],
  logs: Log[],
) {
  const plan = t.habit ?? initialHabit;
  const { task, metric, unit } = plan;
  const { start, end } = periodBounds(day, plan.period);
  const manual = new Map<string, number>();
  const automatic = new Map<string, number>();
  if (metric === "days") {
    for (const d of t.checks ?? []) if (d >= start && d < end) manual.set(d, 1);
  } else {
    for (const e of t.habitEntries ?? [])
      if (
        e.metric === metric &&
        e.unit === unit &&
        e.day >= start &&
        e.day < end
      )
        manual.set(e.day, e.value);
  }
  if (task && metric !== "quantity") {
    const series = new Set([
      task,
      ...items
        .filter((i) => i.kind === "待办" && i.series === task)
        .map((i) => i.id),
    ]);
    const linked = logs.filter(
      (l) =>
        series.has(l.tid) &&
        !t.habitPauses?.some(
          (v) => l.time >= v.start && (!v.end || l.time < v.end),
        ),
    );
    for (let d = start; d < end; d = add(d, 1)) {
      const rows = report(linked, boundary(d, 0), boundary(add(d, 1), 0));
      const n =
        metric === "count"
          ? rows.filter((r) => r.started).length
          : metric === "minutes"
            ? rows.reduce((sum, r) => sum + r.seconds, 0) / 60
            : Number(rows.some((r) => r.seconds > 0));
      if (n > 0) automatic.set(d, n);
    }
  }
  const history = [...new Set([...manual.keys(), ...automatic.keys()])]
    .sort()
    .reverse()
    .map((d) => ({
      day: d,
      manual: manual.get(d) || 0,
      auto: automatic.get(d) || 0,
      total: Math.max(manual.get(d) || 0, automatic.get(d) || 0),
    }));
  const total =
    Math.round(history.reduce((n, row) => n + row.total, 0) * 60) / 60;
  return {
    plan,
    start,
    end,
    total,
    history,
    manual: manual.get(day) || 0,
    automatic: automatic.get(day) || 0,
  };
}
