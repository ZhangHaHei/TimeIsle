import { validRound } from "./focus";
import { validStudy } from "./study";
import { validHabit } from "./habits";
import { validPlan } from "./planning";
import { validFiles } from "./files";
import { validTags } from "./tags";
import { validLinks } from "./library";
import { validGrowth } from "./growth";
import { validSpans } from "./practice";
import { stages, kinds, devices, type Data } from "./model";
export function decode(raw: string): Data {
  return validate(JSON.parse(raw));
}

function validate(d: Data): Data {
  const strings = (v: unknown) =>
    Array.isArray(v) && v.every((s) => typeof s === "string");
  const number = (n: number) => Number.isFinite(n) && n >= 0;
  const valid =
    d &&
    typeof d.dark === "boolean" &&
    strings(d.dirs) &&
    validGrowth(d.growth, d.dirs) &&
    strings(d.pools) &&
    Array.isArray(d.items) &&
    d.items.every(
      (i: Data["items"][number]) =>
        i &&
        kinds.includes(i.kind) &&
        validLinks(i) &&
        validStudy(i) &&
        validPlan(i) &&
        validHabit(i) &&
        (i.files === undefined || validFiles(i.files)) &&
        (i.tags === undefined || validTags(i.tags)) &&
        (i.demo === undefined || typeof i.demo === "boolean") &&
        (i.completedAt === undefined ||
          (number(i.completedAt) &&
            Number.isSafeInteger(i.completedAt) &&
            Number.isFinite(+new Date(i.completedAt)))) &&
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
        [i.focused, i.watched, i.paused].every(
          (x) => x === undefined || typeof x === "boolean",
        ) &&
        [i.resumeWhen, i.goal, i.nextTask].every(
          (x) => x === undefined || typeof x === "string",
        ) &&
        (i.stage === undefined || stages.includes(i.stage)) &&
        (i.progressMode === undefined ||
          ["tasks", "amount", "notes"].includes(i.progressMode)) &&
        [i.amount, i.target].every((x) => x === undefined || number(x)) &&
        number(i.min) &&
        number(i.energy) &&
        (i.devices === undefined ||
          (Array.isArray(i.devices) &&
            new Set(i.devices).size === i.devices.length &&
            i.devices.every((x) => devices.includes(x)))) &&
        typeof i.done === "boolean" &&
        typeof i.repeat === "boolean" &&
        (!i.checks || strings(i.checks)),
    ) &&
    Array.isArray(d.logs) &&
    d.logs.every(
      (l: Data["logs"][number]) =>
        l &&
        strings([l.id, l.title, l.tid, l.dir, l.note, l.next]) &&
        [l.project, l.projectTitle].every(
          (x) => x === undefined || typeof x === "string",
        ) &&
        (l.savedAt === undefined ||
          (Number.isSafeInteger(l.savedAt) && l.savedAt >= 0)) &&
        (l.manual === undefined || typeof l.manual === "boolean") &&
        validSpans(l.spans, l.time, l.sec, true) &&
        (l.demo === undefined || typeof l.demo === "boolean") &&
        number(l.time) &&
        number(l.sec),
    ) &&
    (d.timer === null ||
      (d.timer &&
        number(d.timer.begin) &&
        number(d.timer.start) &&
        number(d.timer.ms) &&
        validSpans(d.timer.spans, d.timer.begin, d.timer.ms) &&
        validRound(d.timer) &&
        (!d.timer.start ||
          !d.timer.spans ||
          d.timer.start >= (d.timer.spans.at(-1)?.end ?? d.timer.begin)) &&
        d.items.some(
          (i: Data["items"][number]) =>
            i.kind === "待办" && !i.skipped && i.id === d.timer?.id,
        )));
  if (!valid) throw new Error("无效的时光屿数据");
  if (d.trash !== undefined) {
    const keys = new Set<string>();
    const items: Data["items"] = [],
      logs: Data["logs"] = [];
    if (!Array.isArray(d.trash)) throw Error("回收站格式异常");
    for (const e of d.trash) {
      if (
        !e ||
        typeof e.key !== "string" ||
        !e.key ||
        keys.has(e.key) ||
        !Number.isSafeInteger(e.at) ||
        e.at < 0 ||
        typeof e.remote !== "boolean" ||
        "item" in e === "log" in e
      )
        throw Error("回收站记录异常");
      keys.add(e.key);
      if ("item" in e) {
        if (
          !Array.isArray(e.relations) ||
          !e.relations.every(
            (r) =>
              r &&
              strings([r.from, r.to]) &&
              r.from !== r.to &&
              (r.kind === "project" || r.kind === "links"),
          )
        )
          throw Error("回收站关联异常");
        items.push(e.item);
      } else logs.push(e.log);
    }
    validate({ items, logs, pools: [], dirs: [], timer: null, dark: false });
  }
  if (d.cache !== undefined) {
    const c = d.cache;
    if (
      !c ||
      typeof c.onDemand !== "boolean" ||
      !c.remote ||
      typeof c.remote !== "object" ||
      Array.isArray(c.remote) ||
      Object.entries(c.remote).some(
        ([key, revision]) =>
          !/^[a-f0-9]{64}$/.test(key) ||
          !Number.isSafeInteger(revision) ||
          revision < 1 ||
          !d.local?.sync ||
          revision > d.local.sync.revision,
      )
    )
      throw Error("本机附件缓存记录异常");
  }
  return d;
}
