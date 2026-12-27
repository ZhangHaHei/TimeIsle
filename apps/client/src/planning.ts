import { add, date, type Item } from "./model";

export const cadenceLabels = { daily: "每天", weekly: "每周", monthly: "每月" };
export const priorities = ["普通", "重要", "优先"];
export function status(t: Item, today: string) {
  if (t.done) return "";
  if (t.due && t.due < today) return "已逾期";
  if (t.due === today) return "今天截止";
  if (t.date && t.date < today) return "待重排";
  return "";
}

export function complete(
  items: Item[],
  task: Item,
  today: string,
  completedAt?: number,
) {
  const updated = items.map((t) =>
    t.id === task.id ? { ...t, done: true, completedAt, demo: undefined } : t,
  );
  if (!task.cadence || !task.date || task.done) return updated;
  const series = task.series || task.id;
  const monthDay = task.monthDay || Number(task.date.slice(-2));
  let next = task.date;
  // Missed days do not generate a backlog.
  do {
    if (task.cadence === "monthly") {
      const d = new Date(next + "T12:00:00");
      d.setMonth(d.getMonth() + 2, 0);
      d.setDate(Math.min(monthDay, d.getDate()));
      next = date(+d);
    } else next = add(next, task.cadence === "daily" ? 1 : 7);
  } while (next <= today);
  const id = "cycle-" + series + "-" + next;
  if (items.some((t) => t.id === id)) return updated;
  const days = (Date.parse(next) - Date.parse(task.date)) / 86400000;
  return [
    {
      ...task,
      id,
      series,
      // Direct attachments belong to this occurrence. Shared source links persist.
      files: undefined,
      monthDay,
      created: today,
      date: next,
      completedAt: undefined,
      demo: undefined,
      focused: undefined,
      done: false,
      acknowledged: false,
      due: task.due ? add(task.due, days) : "",
      remind: task.remind
        ? add(task.remind.slice(0, 10), days) + task.remind.slice(10)
        : "",
      steps: task.steps?.map((s) => ({ ...s, done: false })),
    },
    ...updated,
  ];
}

export function alerts(tasks: Item[], now: number) {
  return tasks
    .filter(
      (t) =>
        !t.done && !t.acknowledged && t.remind && +new Date(t.remind) <= now,
    )
    .sort((a, b) => a.remind!.localeCompare(b.remind!));
}
export function onDay(t: Item, day: string) {
  return t.date === day || t.due === day || t.remind?.slice(0, 10) === day;
}
