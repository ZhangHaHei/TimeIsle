import { add, date, pad, type Item } from "./model";

export const cadenceLabels = {
  daily: "每天",
  weekly: "每周",
  monthly: "每月",
  monthEnd: "每月最后一天",
  lastWeekday: "每月最后一个工作日",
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
export function extendedPlan(t: Item) {
  return (
    t.repeatEvery !== undefined ||
    t.cadence === "monthEnd" ||
    t.cadence === "lastWeekday"
  );
}
export function monthlyRule(cadence: Item["cadence"]) {
  return (
    cadence === "monthly" || cadence === "monthEnd" || cadence === "lastWeekday"
  );
}
export function advancedPlan(t: Item) {
  return (
    extendedPlan(t) ||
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
  if (
    t.repeatEvery !== undefined &&
    (!Number.isInteger(t.repeatEvery) ||
      t.repeatEvery < 2 ||
      t.repeatEvery > 365 ||
      !(monthlyRule(t.cadence) || t.cadence === "custom"))
  )
    return false;
  if (
    t.monthDay !== undefined &&
    (!Number.isInteger(t.monthDay) || t.monthDay < 1 || t.monthDay > 31)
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
      (t.repeatEvery ? "每 " + t.repeatEvery + " 周的周" : "每周") +
      (t.weekdays ?? []).map((n) => weekdayNames[n - 1]).join("、")
    );
  if (t.cadence === "interval") return "每隔 " + t.intervalDays + " 天";
  if (monthlyRule(t.cadence) && t.repeatEvery) {
    const day =
      t.cadence === "monthEnd"
        ? "最后一天"
        : t.cadence === "lastWeekday"
          ? "最后一个工作日"
          : (t.monthDay || Number(cycleTimes(t).date.slice(-2))) + " 日";
    return "每 " + t.repeatEvery + " 个月的" + day;
  }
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
  const stride = t.repeatEvery ?? 1;
  if (monthlyRule(t.cadence)) {
    const month = (day: string) =>
      Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
    // Jump directly to an aligned month. A shorter month must not become
    // the permanent day-of-month anchor, even after a one-time move.
    const first = Math.max(
      1,
      Math.ceil((month(after) - month(start)) / stride),
    );
    for (let i = first; i <= first + 1; i++) {
      const d = new Date(start.slice(0, 8) + "01T12:00:00");
      d.setMonth(d.getMonth() + i * stride + 1, 0);
      if (t.cadence === "monthly")
        d.setDate(Math.min(t.monthDay ?? Number(start.slice(-2)), d.getDate()));
      else if (t.cadence === "lastWeekday")
        d.setDate(d.getDate() - Math.max(0, (d.getDay() || 7) - 5));
      next = date(+d);
      if (next > after) break;
    }
  } else if (t.cadence === "weekdays" || t.cadence === "custom") {
    // Monday anchors the cycle across calendar years. More selected days
    // in the active week are eligible before we jump to the next active week.
    const days = t.cadence === "weekdays" ? [1, 2, 3, 4, 5] : t.weekdays!;
    const weeks = Math.floor((distance(start, after) + weekday(start) - 1) / 7);
    const offset = weeks % stride;
    const day = weekday(after);
    const remaining = offset ? [] : days.filter((n) => n > day);
    const delta = remaining.length
      ? Math.min(...remaining) - day
      : (stride - offset) * 7 + Math.min(...days) - day;
    next = add(after, delta);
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
