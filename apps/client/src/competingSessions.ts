import {
  pause,
  uid,
  type Data,
  type Log,
  type Snapshot,
  type Timer,
} from "./model";
import { intervals, timestamp } from "./practice";

// Only compare sessions newly introduced on opposite sides. Existing overlapping
// history is not a reason to block an unrelated edit, and breaks are free time.
export function competingSessions(
  local: Snapshot,
  remote: Snapshot,
  base: Snapshot | undefined,
  left: Timer | null,
  right: Timer | null,
  now: number,
) {
  const prior = new Set(base?.logs.map((l) => l.id));
  function additions(side: Snapshot, other: Snapshot, t: Timer | null) {
    const known = new Set(other.logs.map((l) => l.id));
    const logs = side.logs.filter(
      (l) => !l.demo && !prior.has(l.id) && !known.has(l.id),
    );
    if (!t) return { logs, active: null };
    const task =
      side.items.find((i) => i.id === t.id) ??
      other.items.find((i) => i.id === t.id)!;
    const frozen = pause(t, now);
    const active: Log = {
      id: "session-" + t.begin + "-" + t.id,
      tid: t.id,
      title: task.title,
      dir: task.dir || "未分类",
      time: t.begin,
      savedAt: now,
      spans: frozen.spans,
      sec: Math.floor(frozen.ms / 1000),
      note: "计时冲突 · 截至预览时",
      next: "",
      more: true,
      ...(task.project
        ? {
            project: task.project,
            projectTitle: side.items.find((i) => i.id === task.project)?.title,
          }
        : {}),
    };
    return { logs: [...logs, active], active };
  }
  const a = additions(local, remote, left),
    b = additions(remote, local, right);
  // Prefix maximum per side, including spans that started before the other
  // side's current span. Each intersecting record is marked exactly once.
  const spans = (logs: Log[]) =>
    logs.flatMap((log) =>
      intervals(log)
        .filter((s) => s.end > s.start)
        .map((s) => ({ ...s, log })),
    );
  const aa = spans(a.logs),
    bb = spans(b.logs);
  function hits(subject: typeof aa, other: typeof bb) {
    const set = new Set<Log>();
    other.sort((x, y) => x.start - y.start);
    subject.sort((x, y) => x.end - y.end);
    let i = 0,
      end = -Infinity;
    for (const x of subject) {
      while (i < other.length && other[i].start < x.end)
        end = Math.max(end, other[i++].end);
      if (end > x.start) set.add(x.log);
    }
    return set;
  }
  const l = hits(aa, bb),
    r = hits(bb, aa);
  // A workspace can have only one live timer, even for non-overlapping pauses.
  if (a.active && b.active) {
    l.add(a.active);
    r.add(b.active);
  }
  if (!l.size) return;
  const describe = (set: Set<Log>, active: Log | null) =>
    [...set]
      .map((log) =>
        [
          log.title,
          timestamp(log.time),
          log.sec + " 秒" + (log.spans ? "" : "（估算）"),
          log === active ? "活动计时" : log.note,
        ]
          .filter(Boolean)
          .join(" · "),
      )
      .join("\n");
  return {
    local: describe(l, a.active),
    remote: describe(r, b.active),
    localLogs: [...l],
    remoteLogs: [...r],
    hasTimer: !!(
      (a.active && l.has(a.active)) ||
      (b.active && r.has(b.active))
    ),
  };
}

// Keep rejected candidates off the wire and out of statistics. checkpoint()
// already captures some local removals when syncing an existing workspace.
export function keepCandidates(
  data: Data,
  candidates: Log[],
  at = Date.now(),
): Data {
  if (!candidates.length) return data;
  const present = new Set(
    data.trash?.flatMap((e) =>
      "log" in e && e.at === data.local?.savedAt ? [e.log.id] : [],
    ),
  );
  const extra = candidates
    .filter((l) => l.sec > 0 && !present.has(l.id))
    .map((log) => ({ key: uid(), remote: true, at, log }));
  return extra.length
    ? { ...data, trash: [...extra, ...(data.trash ?? [])] }
    : data;
}
