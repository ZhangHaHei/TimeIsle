import { date, add, type Item, type Log } from "./model";
import { weekday, onDay, reminderLabel, pendingReminder } from "./planning";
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
) {
  const month = day.slice(0, 7);
  const start = view === "月" ? month + "-01" : day;
  const first = view === "日" ? start : add(start, 1 - weekday(start));
  const tasks = items.filter((t) => t.kind === "待办" && !t.skipped);
  const cells = Array.from(
    { length: view === "日" ? 1 : view === "周" ? 7 : 42 },
    (_, n) => {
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
        due,
        reminders,
        clashes,
        seconds,
        rows,
        matches,
      };
    },
  );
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
