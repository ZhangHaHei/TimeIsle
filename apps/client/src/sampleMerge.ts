import { add, date, seed, type Item, type Log, type Snapshot } from "./model";

// Older clients created the same examples without flags. Only recognise those
// when the complete original set (including the three linked logs) is present.
const template = seed();
const byId = new Map(template.items.map((t) => [t.id, t]));
const day = template.items[0].created;
const sampleKey = (i: Item) => i.kind + "\0" + i.title;
const expected = new Map(template.items.map((i) => [sampleKey(i), i]));
type Equal = (a: unknown, b: unknown) => boolean;
function identify(d: Snapshot, same: Equal) {
  const items = new Map<string, Item>(),
    logs = new Map<string, Log>();
  const all = new Map(d.items.map((t) => [t.id, t]));
  const ambiguous = new Set<string>();
  for (const i of d.items) {
    const k = sampleKey(i),
      ref = expected.get(k);
    if (!ref || i.demo === false || ambiguous.has(k)) continue;
    if (ref.project) {
      const project = all.get(i.project);
      if (!project || sampleKey(project) !== sampleKey(byId.get(ref.project)!))
        continue;
    } else if (i.project) continue;
    const planned = ref.date ? add(i.created, ref.date === day ? 0 : 1) : "";
    if (i.date !== planned) continue;
    if (
      i.completedAt !== undefined &&
      (!ref.completedAt || date(i.completedAt) !== i.created)
    )
      continue;
    const normalized = {
      ...ref,
      id: i.id,
      created: i.created,
      date: planned,
      project: i.project,
      completedAt: i.completedAt,
      demo: i.demo,
    };
    if (!same(normalized, i)) continue;
    const previous = items.get(k);
    if (previous?.demo && !i.demo) continue;
    if (previous && !!previous.demo === !!i.demo) {
      ambiguous.add(k);
      items.delete(k);
      continue;
    }
    items.set(k, i);
  }
  for (const ref of template.logs) {
    const key = sampleKey(byId.get(ref.tid)!);
    const task = items.get(key);
    if (!task) continue;
    const time = new Date(task.created + "T00:00:00");
    time.setHours(new Date(ref.time).getHours());
    const hits = d.logs.filter(
      (l) =>
        l.tid === task.id &&
        l.demo !== false &&
        l.time === +time &&
        same(l, { ...ref, id: l.id, tid: l.tid, time: l.time, demo: l.demo }),
    );
    if (hits.length === 1) logs.set(key, hits[0]);
  }
  const legacy =
    items.size === template.items.length &&
    logs.size === template.logs.length &&
    [...items.values(), ...logs.values()].every((v) => v.demo === undefined);
  if (!legacy) {
    for (const [k, i] of items) if (!i.demo) items.delete(k);
    for (const [k, l] of logs) if (!l.demo) logs.delete(k);
  }
  return { items, logs };
}

export function alignSamples(local: Snapshot, remote: Snapshot, same: Equal) {
  const a = identify(local, same),
    b = identify(remote, same);
  const ids = new Map<string, string>(),
    dropLogs = new Set<string>();
  const existing = new Set(local.items.map((i) => i.id)),
    records = new Set(local.logs.map((l) => l.id));
  // Resolve parents first. Never detach a task from an edited local project.
  for (const project of [true, false]) {
    for (const [k, i] of a.items) {
      const other = b.items.get(k);
      if (!other || (i.kind === "项目") !== project || existing.has(other.id))
        continue;
      if ((ids.get(i.project) ?? i.project) !== other.project) continue;
      ids.set(i.id, other.id);
    }
  }
  for (const [k, l] of a.logs) {
    const other = b.logs.get(k);
    if (
      other &&
      !records.has(other.id) &&
      (ids.get(l.tid) ?? l.tid) === other.tid
    )
      dropLogs.add(l.id);
  }
  const count = ids.size + dropLogs.size;
  if (!count) return { value: local, count };
  const map = (id: string) => ids.get(id) ?? id;
  const value: Snapshot = {
    ...local,
    items: local.items
      .filter((i) => !ids.has(i.id))
      .map((i) => ({
        ...i,
        project: map(i.project),
        ...(i.habit?.task
          ? { habit: { ...i.habit, task: map(i.habit.task) } }
          : {}),
        ...(i.source ? { source: map(i.source) } : {}),
        ...(i.nextTask ? { nextTask: map(i.nextTask) } : {}),
        ...(i.series ? { series: map(i.series) } : {}),
        ...(i.links ? { links: [...new Set(i.links.map(map))] } : {}),
      })),
    logs: local.logs
      .filter((l) => !dropLogs.has(l.id))
      .map((l) => ({
        ...l,
        tid: map(l.tid),
        ...(l.project ? { project: map(l.project) } : {}),
      })),
    timer: local.timer ? { ...local.timer, id: map(local.timer.id) } : null,
  };
  return { value, count };
}
