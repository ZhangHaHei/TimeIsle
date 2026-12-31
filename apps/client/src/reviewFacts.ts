import { blockedProjects } from "./dayPlan";
import { distribution, MONTH, periodWindow, WEEK } from "./growth";
import type { Item, Log, Outcome, Snapshot } from "./model";
import { boundary, recentPractice, report, resumeList } from "./practice";

export type ReviewScope = {
  now: number;
  period: number;
  offset: number;
  hour: number;
  selected: string;
  day?: string;
};

export type ReviewFacts = {
  label: string;
  start: string;
  end: string;
  unit: "日" | "周" | "月";
  seconds: number;
  previousSeconds: number;
  count: number;
  groups: ReturnType<typeof distribution>;
  done: Item[];
  outcomes: (Outcome & { dir: string })[];
  continuing: Log[];
  demo: boolean;
};

export function achievements(
  data: Snapshot,
  matches: (dir: string) => boolean,
  range?: Pick<
    ReturnType<typeof periodWindow>,
    "from" | "to" | "start" | "end"
  >,
) {
  const done = data.items.filter(
    (item) =>
      item.kind === "待办" &&
      !item.repeat &&
      item.done &&
      matches(item.dir) &&
      (!range ||
        (item.completedAt !== undefined &&
          item.completedAt >= range.from &&
          item.completedAt < range.to)),
  );
  const outcomes = (data.growth ?? [])
    .filter((group) => matches(group.dir))
    .flatMap((group) =>
      group.outcomes
        .filter(
          (outcome) =>
            !range || (outcome.day >= range.start && outcome.day < range.end),
        )
        .map((outcome) => ({ ...outcome, dir: group.dir })),
    )
    .sort((a, b) => b.day.localeCompare(a.day));

  return { done, outcomes };
}

export function reviewFacts(data: Snapshot, scope: ReviewScope): ReviewFacts {
  const { day, hour, selected } = scope;
  // A calendar choice already identifies the civil day, independently of
  // the parent period's offset. Noon also works on 23- and 25-hour days.
  const now = day ? boundary(day, 12) : scope.now;
  const period = day ? 1 : scope.period;
  const offset = day ? 0 : scope.offset;
  const current = periodWindow(now, period, hour, offset);
  const previous = periodWindow(now, period, hour, offset - 1);
  const { start, end, from, to, label } = current;
  const matches = (dir: string) => !selected || (dir || "未分类") === selected;
  const logs = data.logs.filter((log) => matches(log.dir));
  const rows = report(logs, from, to);
  const prior = report(logs, previous.from, previous.to);
  const groups = distribution(rows);
  const tasks = data.items.filter((item) => item.kind === "待办");
  const { done, outcomes } = achievements(data, matches, current);

  // Resolve the global latest practice first. A newer completion outside
  // the selected period/direction must not revive an obsolete next step.
  const latest = recentPractice(data.logs);
  const blocked = blockedProjects(data.items);
  const included = new Set(rows.map((row) => row.log));
  const continuing = resumeList(latest, tasks, blocked, Infinity).filter(
    (log) => included.has(log),
  );

  return {
    label,
    start,
    end,
    unit: period === MONTH ? "月" : period === WEEK ? "周" : "日",
    seconds: groups.reduce((total, g) => total + g.seconds, 0),
    previousSeconds: prior.reduce((total, row) => total + row.seconds, 0),
    count: groups.reduce((total, g) => total + g.count, 0),
    groups,
    done,
    outcomes,
    continuing,
    demo:
      rows.some((row) => row.log.demo) ||
      prior.some((row) => row.log.demo) ||
      done.some((item) => item.demo),
  };
}
