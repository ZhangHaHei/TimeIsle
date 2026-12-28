import { add, date, pad, type Item } from "./model";

export const cadenceLabels = {
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  weekdays: "工作日",
  custom: "自选星期",
  interval: "每隔 N 天",
};
export const priorities = ["普通", "重要", "优先"];
export const weekdayNames = Array.from("一二三四五六日");
export const weekday = (day: string) =>
  new Date(day + "T12:00:00").getDay() || 7;
const calendar = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  date(+new Date(s + "T12:00:00")) === s;
const civilTime = (s: string) =>
  typeof s === "string" &&
  calendar(s.slice(0, 10)) &&
  /^.{10}T([01]\d|2[0-3]):[0-5]\d$/.test(s);
export function advancedPlan(t: Item) {
  return (
    t.habit !== undefined ||
    t.habitEntries !== undefined ||
    t.habitPauses !== undefined ||
    t.intervalDays !== undefined ||
    t.weekdays !== undefined ||
    t.cycleBase !== undefined ||
    t.skipped !== undefined ||
    t.snoozedUntil !== undefined ||
    ["interval", "custom", "weekdays"].includes(t.cadence || "")
  );
}
export function validPlan(t: Item) {
  if (
    t.cadence !== undefined &&
    (typeof t.cadence !== "string" ||
      !Object.hasOwn(cadenceLabels, t.cadence) ||
      t.kind !== "待办" ||
      t.repeat ||
      !calendar(t.date))
  )
    return false;
  if (
    t.cadence === "interval"
      ? !Number.isInteger(t.intervalDays) ||
        t.intervalDays! < 1 ||
        t.intervalDays! > 365
      : t.intervalDays !== undefined
  )
    return false;
  const days = t.weekdays;
  if (
    t.cadence === "custom"
      ? !Array.isArray(days) ||
        !days.length ||
        days.length > 7 ||
        new Set(days).size !== days.length ||
        days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)
      : days !== undefined
  )
    return false;
  if (
    t.skipped !== undefined &&
    (!t.cadence || t.skipped !== true || t.done || t.completedAt !== undefined)
  )
    return false;
  if (
    t.snoozedUntil !== undefined &&
    (!Number.isSafeInteger(t.snoozedUntil) ||
      t.snoozedUntil <= 0 ||
      !Number.isFinite(+new Date(t.snoozedUntil)) ||
      t.kind !== "待办" ||
      !t.remind ||
      t.acknowledged ||
      t.done ||
      t.skipped)
  )
    return false;
  const base = t.cycleBase;
  return (
    base === undefined ||
    !!(
      t.cadence &&
      base &&
      Object.keys(base).length === 3 &&
      calendar(base.date) &&
      (base.due === "" || calendar(base.due)) &&
      (base.remind === "" || civilTime(base.remind))
    )
  );
}
export const cycleTimes = (t: Item) =>
  t.cycleBase ?? { date: t.date, due: t.due || "", remind: t.remind || "" };
export function ruleLabel(t: Item) {
  if (t.cadence === "custom")
    return (
      "每周" + (t.weekdays ?? []).map((n) => weekdayNames[n - 1]).join("、")
    );
  if (t.cadence === "interval") return "每隔 " + t.intervalDays + " 天";
  return t.cadence ? cadenceLabels[t.cadence] : "";
}
export function status(t: Item, today: string) {
  if (t.skipped) return "已跳过";
  if (t.done) return "";
  if (t.due && t.due < today) return "已逾期";
  if (t.due === today) return "今天截止";
  if (t.date && t.date < today) return "待重排";
  return "";
}
const distance = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 86400000;
// Use civil dates so a 23- or 25-hour day still advances the schedule by one day.
export function nextDate(t: Item, today: string) {
  if (!t.cadence || !validPlan(t)) return "";
  const start = cycleTimes(t).date;
  const after = [start, t.date, today].sort().at(-1)!;
  let next = "";
  if (t.cadence === "monthly") {
    const monthDay = t.monthDay || Number(start.slice(-2));
    const d = new Date(after.slice(0, 8) + "01T12:00:00");
    for (let i = 0; i < 2; i++) {
      d.setMonth(d.getMonth() + 1, 0);
      d.setDate(Math.min(monthDay, d.getDate()));
      next = date(+d);
      if (next > after) break;
      d.setMonth(d.getMonth() + 1, 1);
    }
  } else if (t.cadence === "weekdays" || t.cadence === "custom") {
    const days = t.cadence === "weekdays" ? [1, 2, 3, 4, 5] : t.weekdays!;
    for (let i = 1; i <= 7; i++) {
      next = add(after, i);
      if (days.includes(weekday(next))) break;
    }
  } else {
    const every =
      t.cadence === "interval"
        ? t.intervalDays!
        : t.cadence === "weekly"
          ? 7
          : 1;
    next = add(after, every - (distance(start, after) % every));
  }
  return calendar(next) && next > after ? next : "";
}
function advance(
  items: Item[],
  task: Item,
  today: string,
  skipped: boolean,
  completedAt?: number,
) {
  if (
    task.done ||
    task.skipped ||
    !items.some((t) => t.id === task.id && !t.done && !t.skipped)
  )
    return items;
  const next = nextDate(task, today);
  if (skipped && !next) return items;
  const updated = items.map((t) =>
    t.id === task.id
      ? {
          ...t,
          done: !skipped,
          skipped: skipped || undefined,
          completedAt,
          snoozedUntil: undefined,
          demo: undefined,
        }
      : t,
  );
  if (!next) return updated;
  const series = task.series || task.id;
  const id = "cycle-" + series + "-" + next;
  if (
    items.some(
      (t) =>
        t.id === id ||
        (t.id !== task.id &&
          t.series === series &&
          !t.skipped &&
          !t.done &&
          t.date > task.date),
    )
  )
    return updated;
  const base = cycleTimes(task);
  const days = distance(base.date, next);
  const due = base.due ? add(base.due, days) : "";
  const reminder = base.remind
    ? add(base.remind.slice(0, 10), days) + base.remind.slice(10)
    : "";
  const successor: Item = {
    ...task,
    id,
    series,
    // Direct attachments belong to this occurrence. Shared source links persist.
    files: undefined,
    monthDay: task.monthDay || Number(base.date.slice(-2)),
    created: today,
    date: next,
    completedAt: undefined,
    demo: undefined,
    focused: undefined,
    done: false,
    acknowledged: false,
    due: calendar(due) ? due : "",
    remind: civilTime(reminder) ? reminder : "",
    cycleBase: undefined,
    snoozedUntil: undefined,
    skipped: undefined,
    steps: task.steps?.map((s) => ({ ...s, done: false })),
  };
  return [successor, ...updated];
}
export function complete(
  items: Item[],
  task: Item,
  today: string,
  completedAt?: number,
) {
  return advance(items, task, today, false, completedAt);
}
export function skipOccurrence(items: Item[], task: Item, today: string) {
  return advance(items, task, today, true);
}
export function reminderAt(t: Item) {
  return t.snoozedUntil ?? +new Date(t.remind || "");
}
export function reminderLabel(t: Item) {
  if (!t.snoozedUntil) return t.remind?.replace("T", " ") || "";
  const time = new Date(t.snoozedUntil);
  return (
    date(+time) + " " + pad(time.getHours()) + ":" + pad(time.getMinutes())
  );
}
export function pendingReminder(t: Item) {
  return (
    t.kind === "待办" && !t.done && !t.skipped && !t.acknowledged && !!t.remind
  );
}
export function snooze(t: Item, now: number, minutes: number): Item {
  if (
    !pendingReminder(t) ||
    reminderAt(t) > now ||
    ![10, 30, 60].includes(minutes)
  )
    return t;
  return { ...t, snoozedUntil: now + minutes * 60000, acknowledged: false };
}
export function alerts(tasks: Item[], now: number) {
  return tasks
    .filter((t) => pendingReminder(t) && reminderAt(t) <= now)
    .sort((a, b) => reminderAt(a) - reminderAt(b));
}
export function onDay(t: Item, day: string) {
  return (
    t.date === day ||
    (!t.skipped && (t.due === day || reminderLabel(t).slice(0, 10) === day))
  );
}
