import {
  pause,
  uid,
  type Data,
  type Log,
  type Snapshot,
  type Span,
  type Timer,
} from "./model";
import { intervals, timestamp } from "./practice";

// Inputs are validated, ordered, half-open practice spans. Only a newly
// occupied part of a historical record can create a new conflict.
function subtract(source: Span[], old?: Log): Span[] {
  if (!old) return source;
  const before = intervals(old);
  const result: Span[] = [];
  let i = 0;
  for (const span of source) {
    let { start, end } = span;
    while (i < before.length && before[i].end <= start) i++;
    while (i < before.length && before[i].start < end) {
      const prior = before[i];
      if (start < prior.start) result.push({ start, end: prior.start });
      start = Math.max(start, prior.end);
      if (start >= end) break;
      i++;
    }
    if (start < end) result.push({ start, end });
  }
  return result;
}

type Piece = Span & { side: 0 | 1; id: string };

// All opposite spans intersecting this start point now belong to the
// same connected component. Keep only the longest-reaching witness for
// subsequent joins, so dense histories don't require a quadratic scan.
function connect(pieces: Piece[], link: (a: string, b: string) => void) {
  const open: Piece[][] = [[], []];
  for (const p of pieces.sort((a, b) => a.start - b.start)) {
    const other = open[1 - p.side];
    let furthest: Piece | undefined;
    for (const prior of other) {
      if (prior.end <= p.start) continue;
      link(p.id, prior.id);
      if (!furthest || prior.end > furthest.end) furthest = prior;
    }
    other.length = 0;
    if (furthest) other.push(furthest);
    open[p.side].push(p);
  }
}

export function competingSessions(
  local: Snapshot,
  remote: Snapshot,
  base: Snapshot | undefined,
  left: Timer | null,
  right: Timer | null,
  now: number,
  removed: ReadonlySet<string>,
) {
  const prior = new Map(base?.logs.map((l) => [l.id, l]));
  function additions(side: Snapshot, other: Snapshot, t: Timer | null) {
    const known = new Set(other.logs.map((l) => l.id));
    const logs = side.logs.filter(
      (l) => !l.demo && !removed.has(l.id) && (base || !known.has(l.id)),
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
  // Compare only spans unique to this side. If a segment already existed
  // together on one device, merging it does not introduce a new overlap.
  const exclusive: Piece[] = [],
    introduced: Piece[] = [];
  for (const side of [0, 1] as const) {
    const [own, opposite] = side === 0 ? [a, b] : [b, a];
    const known = new Map(opposite.logs.map((log) => [log.id, log]));
    for (const log of own.logs) {
      const id = log.id;
      const spans = subtract(
        intervals(log).filter((s) => s.end > s.start),
        known.get(id),
      );
      if (!spans.length) continue;
      for (const s of spans) exclusive.push({ ...s, side, id });
      for (const s of subtract(spans, prior.get(id)))
        introduced.push({ ...s, side, id });
    }
  }
  const affected = new Set<string>();
  connect(introduced, (x, y) => {
    affected.add(x);
    affected.add(y);
  });
  if (a.active && b.active) {
    affected.add(a.active.id);
    affected.add(b.active.id);
  }
  if (!affected.size) return;
  // Reverting a move may reoccupy a slot filled by another edit. Include
  // just those linked moves, not every historical edit on the losing side.
  if (base) {
    const adjacent = new Map<string, string[]>();
    function edge(x: string, y: string) {
      if (!adjacent.has(x)) adjacent.set(x, []);
      adjacent.get(x)!.push(y);
    }
    connect(exclusive, (x, y) => {
      edge(x, y);
      edge(y, x);
    });
    for (const id of affected)
      for (const next of adjacent.get(id) ?? []) affected.add(next);
  }
  const l = new Set(a.logs.filter((log) => affected.has(log.id)));
  const r = new Set(b.logs.filter((log) => affected.has(log.id)));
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
    affected,
    historical: [...affected].some((id) => prior.has(id)),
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
