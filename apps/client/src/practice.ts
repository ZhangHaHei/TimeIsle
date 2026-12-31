import {
  activeEnd,
  add,
  date,
  pad,
  type Item,
  type Log,
  type Span,
  type Timer,
} from "./model";

export function validSpans(
  spans: Span[] | undefined,
  begin: number,
  total: number,
  seconds = false,
) {
  if (spans === undefined) return true;
  if (!Array.isArray(spans)) return false;
  let last = begin,
    ms = 0;
  for (const s of spans) {
    if (
      !s ||
      !Number.isSafeInteger(s.start) ||
      !Number.isSafeInteger(s.end) ||
      s.start < last ||
      s.end <= s.start ||
      !Number.isFinite(+new Date(s.end))
    )
      return false;
    ms += s.end - s.start;
    last = s.end;
  }
  return seconds ? total > 0 && Math.floor(ms / 1000) === total : ms === total;
}
export const localClock = (time: number) => {
  const t = new Date(time);
  return [t.getHours(), t.getMinutes(), t.getSeconds()].map(pad).join(":");
};
export const timestamp = (time: number) => date(time) + " " + localClock(time);
export function intervals(l: Log) {
  return l.spans ?? [{ start: l.time, end: l.time + l.sec * 1000 }];
}
function intersections(spans: Span[], from: number, to: number) {
  return spans.reduce(
    (n, s) => n + Math.max(0, Math.min(s.end, to) - Math.max(s.start, from)),
    0,
  );
}
export function conflicts(
  logs: Log[],
  timer: Timer | null,
  from: number,
  to: number,
  now: number,
  skip?: string,
) {
  const result = logs
    .filter((l) => l.id !== skip)
    .map((l) => ({
      title: l.title,
      time: l.time,
      estimated: !l.spans,
      ms: intersections(intervals(l), from, to),
    }))
    .filter((r) => r.ms > 0);
  if (timer) {
    const spans = timer.spans ?? [
      { start: timer.begin, end: timer.begin + timer.ms },
    ];
    const ms =
      intersections(spans, from, to) +
      (timer.start
        ? intersections(
            [{ start: timer.start, end: activeEnd(timer, now) }],
            from,
            to,
          )
        : 0);
    if (ms)
      result.unshift({
        title: "当前专注",
        time: timer.begin,
        estimated: !timer.spans,
        ms,
      });
  }
  return result;
}

// Example sessions may be seeded later today than a real session just saved.
function comparePractice(a: Log, b: Log) {
  return (
    Number(!!a.demo) - Number(!!b.demo) ||
    (b.savedAt ?? b.time) - (a.savedAt ?? a.time)
  );
}

export function recentPractice(logs: Log[]) {
  const latest = new Map<string, Log>();
  for (const l of logs) {
    if (l.manual || !l.sec) continue;
    const previous = latest.get(l.tid);
    if (!previous || comparePractice(l, previous) < 0) latest.set(l.tid, l);
  }
  return latest;
}
export function resumeList(
  latest: Map<string, Log>,
  tasks: Item[],
  blocked: Set<string>,
  limit = 3,
) {
  const allowed = new Set(
    tasks
      .filter((t) => !t.done && !t.skipped && !blocked.has(t.project))
      .map((t) => t.id),
  );
  return [...latest.values()]
    .filter((l) => l.more && allowed.has(l.tid))
    .sort(comparePractice)
    .slice(0, limit);
}

export function boundary(day: string, hour: number) {
  return +new Date(day + "T" + pad(hour) + ":00:00");
}
export function reportWindow(now: number, days: number, hour = 0) {
  const current = date(now);
  const day = now < boundary(current, hour) ? add(current, -1) : current;
  return days
    ? {
        from: boundary(add(day, 1 - days), hour),
        to: boundary(add(day, 1), hour),
      }
    : { from: -Infinity, to: Infinity };
}
// Round cumulative milliseconds at each boundary so adjacent days sum to the saved seconds.
export function report(logs: Log[], from: number, to: number) {
  return logs
    .map((log) => {
      const started = log.time >= from && log.time < to;
      const before = (limit: number) =>
        Math.floor(intersections(log.spans!, -Infinity, limit) / 1000);
      const seconds = log.spans
        ? before(to) - before(from)
        : started
          ? log.sec
          : 0;
      return { log, started, seconds };
    })
    .filter((row) => row.seconds > 0 || row.started)
    .sort((a, b) => b.log.time - a.log.time);
}
