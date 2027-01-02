import { cycleTimes } from "./planning";
import { type Item } from "./model";

export const focusLimit = 3;
export const closed = (p: Pick<Item, "stage">) =>
  ["完成", "放弃", "归档"].includes(p.stage || "进行");
export function blockedProjects(items: Item[]) {
  return new Set(
    items
      .filter((p) => p.kind === "项目" && (closed(p) || p.paused))
      .map((p) => p.id),
  );
}

export function dayPlan(tasks: Item[], today: string) {
  tasks = tasks.filter((t) => !t.skipped);
  const daily = tasks.filter((t) => t.date === today);
  const open = tasks.filter((t) => !t.done);
  const marked = daily.filter((t) => t.focused);
  // Independently chosen offline priorities may overlap after a merge.
  const focus = marked.slice(0, focusLimit);
  return {
    daily,
    focus,
    overflow: marked.slice(focusLimit),
    planned: daily.filter((t) => !t.done && !t.focused),
    completed: daily.filter((t) => t.done && !t.focused),
    stale: open
      .filter((t) => t.date && t.date < today)
      .sort((a, b) => a.date.localeCompare(b.date)),
    due: open.filter((t) => t.due === today),
    overdue: open
      .filter((t) => t.due && t.due < today)
      .sort((a, b) => a.due!.localeCompare(b.due!)),
    backlog: open.filter((t) => !t.date),
  };
}

export function reschedule(t: Item, date: string): Item {
  if (date === t.date) return t;
  const updated = { ...t, date };
  delete updated.focused;
  if (!date) {
    delete updated.cadence;
    delete updated.series;
    delete updated.monthDay;
    delete updated.cycleBase;
    delete updated.weekdays;
    delete updated.intervalDays;
    delete updated.repeatEvery;
  } else if (t.cadence) updated.cycleBase = cycleTimes(t);
  return updated;
}

export function projectPlan(p: Item, tasks: Item[]) {
  const linked = tasks.filter((t) => !t.skipped && t.project === p.id);
  const open = linked.filter((t) => !t.done);
  const next = open.find((t) => t.id === p.nextTask) ?? open[0];
  const mode = p.progressMode || "tasks";
  const total = mode === "amount" ? p.target || 0 : linked.length;
  const value = mode === "amount" ? p.amount || 0 : linked.length - open.length;
  return {
    linked,
    open,
    next,
    progress: mode === "notes" || !total ? null : { total, value },
  };
}
export function projectStamp(task: Item, items: Item[]) {
  const p = items.find((i) => i.kind === "项目" && i.id === task.project);
  return p ? { project: p.id, projectTitle: p.title } : {};
}

export type ProjectStage = NonNullable<Item["stage"]>;
export function stageChange(stage: ProjectStage): Partial<Item> {
  return closed({ stage })
    ? { stage, paused: false, watched: false }
    : { stage };
}
export function projectLane(p: Item) {
  return closed(p) ? "已结束" : p.stage || "进行";
}
export function milestoneChange(
  steps: NonNullable<Item["steps"]>,
  index: number,
  by: -1 | 1,
) {
  const other = index + by;
  if (!steps[index] || !steps[other]) return steps;
  return steps.map((s, j) =>
    j === index ? steps[other] : j === other ? steps[index] : s,
  );
}
