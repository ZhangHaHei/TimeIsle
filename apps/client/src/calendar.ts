import { date, add, type Item, type Log } from "./model";
import {
  weekday,
  onDay,
  reminderLabel,
  pendingReminder,
  cycleTimes,
  nextDate,
} from "./planning";
import { boundary, report } from "./practice";
export type CalendarView = "日" | "周" | "月";

export function stepCalendar(day: string, view: CalendarView, delta: number) {
  if (view !== "月") return add(day, delta * (view === "周" ? 7 : 1));
  const d = new Date(day.slice(0, 8) + "01T12:00:00");
  d.setMonth(d.getMonth() + delta + 1, 0);
  d.setDate(Math.min(Number(day.slice(-2)), d.getDate()));
  return date(+d);
}
export function calendarDays(
  day: string,
  view: CalendarView,
  items: Item[],
  logs: Log[],
  today = date(),
) {
  const month = day.slice(0, 7);
  const start = view === "月" ? month + "-01" : day;
  const first = view === "日" ? start : add(start, 1 - weekday(start));
  const tasks = items.filter((t) => t.kind === "待办" && !t.skipped);
  const length = view === "日" ? 1 : view === "周" ? 7 : 42;
  const last = add(first, length - 1);
  // Read-only projections. Keep only the latest open occurrence per series
  // if an older one was reopened. Never add previews to plans or reminders.
  const previews = new Map<string, Item[]>();
  if (last > today) {
    const active = new Map<string, Item>();
    for (const t of tasks) {
      if (!t.cadence || t.done) continue;
      const key = t.series || t.id;
      const prior = active.get(key);
      if (!prior || cycleTimes(prior).date < cycleTimes(t).date)
        active.set(key, t);
    }
    for (const t of active.values()) {
      let cursor = first > today ? add(first, -1) : today;
      while (cursor < last) {
        const next = nextDate(t, cursor);
        if (!next || next > last) break;
        const onDate = previews.get(next) ?? [];
        onDate.push(t);
        previews.set(next, onDate);
        cursor = next;
      }
    }
  }
  const cells = Array.from({ length }, (_, n) => {
    const key = add(first, n);
    const matches = tasks.filter((t) => onDay(t, key));
    const plans = matches.filter((t) => t.date === key);
    const due = matches.filter((t) => !t.done && t.due === key);
    const reminders = matches.filter(
      (t) => pendingReminder(t) && reminderLabel(t).startsWith(key),
    );
    const times = reminders.map((t) => reminderLabel(t).slice(11));
    const marks = new Set<string>(),
      collisions = new Set<string>();
    for (const time of times) {
      if (marks.has(time)) collisions.add(time);
      marks.add(time);
    }
    const clashes = [...collisions].sort();
    const rows = report(logs, boundary(key, 0), boundary(add(key, 1), 0));
    const seconds = rows.reduce((n, x) => n + x.seconds, 0);
    return {
      key,
      outside: view === "月" && !key.startsWith(month),
      plans,
      previews: previews.get(key) ?? [],
      due,
      reminders,
      clashes,
      seconds,
      rows,
      matches,
    };
  });
  const period = cells.filter((c) => !c.outside);
  return {
    cells,
    current: cells.find((c) => c.key === day)!,
    planCount: period.reduce((n, c) => n + c.plans.length, 0),
    planned: period.reduce(
      (n, c) => n + c.plans.reduce((m, t) => m + t.min, 0),
      0,
    ),
    actual: period.reduce((n, c) => n + c.seconds, 0),
  };
}
