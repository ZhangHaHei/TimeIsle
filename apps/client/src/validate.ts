import { kinds, type Data } from "./model";
export function decode(raw: string): Data {
  const d = JSON.parse(raw);
  const strings = (v: unknown) =>
    Array.isArray(v) && v.every((s) => typeof s === "string");
  const number = (n: number) => Number.isFinite(n) && n >= 0;
  const valid =
    d &&
    typeof d.dark === "boolean" &&
    strings(d.dirs) &&
    strings(d.pools) &&
    Array.isArray(d.items) &&
    d.items.every(
      (i: Data["items"][number]) =>
        i &&
        kinds.includes(i.kind) &&
        strings([
          i.id,
          i.title,
          i.note,
          i.date,
          i.dir,
          i.pool,
          i.project,
          i.created,
        ]) &&
        number(i.min) &&
        number(i.energy) &&
        typeof i.done === "boolean" &&
        typeof i.repeat === "boolean" &&
        (!i.checks || strings(i.checks)),
    ) &&
    Array.isArray(d.logs) &&
    d.logs.every(
      (l: Data["logs"][number]) =>
        l &&
        strings([l.id, l.title, l.tid, l.dir, l.note, l.next]) &&
        number(l.time) &&
        number(l.sec),
    ) &&
    (d.timer === null ||
      (d.timer &&
        number(d.timer.begin) &&
        number(d.timer.start) &&
        number(d.timer.ms) &&
        d.items.some(
          (i: Data["items"][number]) =>
            i.kind === "待办" && i.id === d.timer.id,
        )));
  if (!valid) throw new Error("无效的时光屿数据");
  return d;
}
