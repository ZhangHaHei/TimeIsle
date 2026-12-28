import { add, date, type Growth, type Snapshot, type Log } from "./model";
import { boundary, report, reportWindow } from "./practice";

export function validGrowth(groups: Growth[] | undefined, dirs: string[]) {
  if (groups === undefined) return true;
  return (
    Array.isArray(groups) &&
    groups.every(
      (g) =>
        g &&
        dirs.includes(g.dir) &&
        typeof g.next === "string" &&
        (g.target === undefined ||
          (Number.isSafeInteger(g.target) && g.target > 0)) &&
        Array.isArray(g.outcomes) &&
        g.outcomes.every(
          (o) =>
            o &&
            typeof o.id === "string" &&
            o.id &&
            typeof o.text === "string" &&
            o.text.trim() &&
            typeof o.day === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(o.day) &&
            date(boundary(o.day, 12)) === o.day,
        ) &&
        new Set(g.outcomes.map((o) => o.id)).size === g.outcomes.length,
    ) &&
    new Set(groups.map((g) => g.dir)).size === groups.length
  );
}

export const WEEK = -7,
  MONTH = -30;
function shiftMonth(day: string, n: number) {
  const d = new Date(boundary(day, 12));
  d.setMonth(d.getMonth() + n, 1);
  return date(+d);
}
export function periodWindow(
  now: number,
  period: number,
  hour = 0,
  offset = 0,
) {
  const today = date(reportWindow(now, 1, hour).from);
  if (period === 0)
    return {
      from: -Infinity,
      to: Infinity,
      start: "",
      end: "",
      label: "全部记录",
    };
  let start: string, end: string;
  if (period === MONTH) {
    start = shiftMonth(today, offset);
    end = shiftMonth(start, 1);
  } else if (period === WEEK) {
    start = add(
      today,
      offset * 7 - ((new Date(boundary(today, 12)).getDay() + 6) % 7),
    );
    end = add(start, 7);
  } else {
    end = add(today, 1 + period * offset);
    start = add(end, -period);
  }
  return {
    start,
    end,
    from: boundary(start, hour),
    to: boundary(end, hour),
    label:
      period === MONTH
        ? start.slice(0, 7)
        : period === 1
          ? start
          : start + " 至 " + add(end, -1),
  };
}

export function distribution(rows: ReturnType<typeof report>) {
  const sums = new Map<
    string,
    { dir: string; seconds: number; count: number }
  >();
  for (const r of rows) {
    const dir = r.log.dir || "未分类";
    const group = sums.get(dir) ?? { dir, seconds: 0, count: 0 };
    group.seconds += r.seconds;
    if (r.started) group.count++;
    sums.set(dir, group);
  }
  return [...sums.values()].sort((a, b) => b.seconds - a.seconds);
}
export function monthProgress(logs: Log[], now: number, goal?: number) {
  const { from, to } = periodWindow(now, MONTH);
  const seconds = report(logs, from, to).reduce((s, r) => s + r.seconds, 0);
  return { seconds, percent: goal ? (seconds / (goal * 60)) * 100 : undefined };
}

export function clearSamples(data: Snapshot) {
  const logs = data.logs.filter((l) => !l.demo);
  const keep = new Set(logs.map((l) => l.tid));
  if (data.timer) keep.add(data.timer.id);
  for (const l of logs) if (l.project) keep.add(l.project);
  const byId = new Map(data.items.map((i) => [i.id, i]));
  for (const t of data.items) if (!t.demo) keep.add(t.id);
  // Set iteration also visits newly added ancestors.
  for (const id of keep) {
    const t = byId.get(id);
    if (t?.project) keep.add(t.project);
    if (t?.source) keep.add(t.source);
    if (t?.habit?.task) keep.add(t.habit.task);
    for (const link of t?.links || []) keep.add(link);
  }
  const items = data.items
    .filter((t) => keep.has(t.id))
    .map((t) => (t.demo ? { ...t, demo: undefined } : t));
  return { ...data, items, logs };
}

export function dailyBreakdown(
  logs: Log[],
  start: string,
  end: string,
  hour: number,
) {
  const days = [];
  for (let day = start; day < end; day = add(day, 1)) {
    const from = boundary(day, hour),
      to = boundary(add(day, 1), hour);
    const entries = report(logs, from, to);
    days.push({
      day,
      seconds: entries.reduce((n, r) => n + r.seconds, 0),
      entries,
      from,
      to,
    });
  }
  return days;
}
