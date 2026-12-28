import {
  clock,
  type Item,
  type StudyPlan,
  type ReadingPosition,
  type ReadingCopy,
  type StudyMark,
} from "./model";

export const units = {
  page: "页",
  chapter: "章",
  episode: "集",
  time: "时间点",
};
export const progressFilters = [
  "有位置",
  "未记位置",
  "有待解问题",
  "允许推荐",
] as const;
export const studyKeys = [
  "position",
  "study",
  "studyMarks",
  "readingCopies",
] as const;
export const hasStudy = (i: Item) => studyKeys.some((k) => i[k] !== undefined);
export const questionCount = (i: Item) =>
  i.studyMarks?.filter((m) => m.type === "question").length ?? 0;
const integer = (v: number, from: number, to: number) =>
  Number.isSafeInteger(v) && v >= from && v <= to;
function fields(value: unknown, allowed: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => allowed.includes(k))
  );
}
export function validPosition(p: ReadingPosition) {
  return (
    fields(p, ["unit", "value", "total"]) &&
    typeof p.unit === "string" &&
    Object.hasOwn(units, p.unit) &&
    integer(p.value, p.unit === "time" ? 0 : 1, 9999999) &&
    integer(p.total, 0, 9999999) &&
    (!p.total || p.total >= p.value)
  );
}
export function parsePosition(
  unit: ReadingPosition["unit"],
  value: string,
  total: string,
) {
  function parse(s: string) {
    if (unit !== "time") return /^\d+$/.test(s) ? Number(s) : NaN;
    if (!/^(?:\d+:[0-5]\d:[0-5]\d|\d+:[0-5]\d)$/.test(s)) return NaN;
    return s.split(":").reduce((acc, n) => acc * 60 + Number(n), 0);
  }
  const p = {
    unit,
    value: parse(value.trim()),
    total: total.trim() ? parse(total.trim()) : 0,
  };
  return validPosition(p) && (!total.trim() || p.total > 0) ? p : undefined;
}
export function positionText(p?: ReadingPosition) {
  if (!p) return "";
  const format = (n: number) =>
    p.unit === "time" ? clock(n) : n + " " + units[p.unit];
  return (
    (p.unit === "time" ? "" : "第 ") +
    format(p.value) +
    (p.total ? " / " + format(p.total) : "")
  );
}
function validPlan(p: StudyPlan) {
  return (
    fields(p, ["recommend", "dir", "pool", "min"]) &&
    typeof p.recommend === "boolean" &&
    typeof p.pool === "string" &&
    typeof p.dir === "string" &&
    integer(p.min, 1, 1440) &&
    (!p.recommend || !!(p.pool.trim() && p.dir.trim()))
  );
}
export const maxCopyLength = 100000,
  maxMarks = 500,
  maxCopies = 10;
function validEntries(rows: (ReadingCopy | StudyMark)[], marks: boolean) {
  return (
    Array.isArray(rows) &&
    rows.length <= (marks ? maxMarks : maxCopies) &&
    rows.every((r) => {
      if (
        !fields(
          r,
          marks
            ? ["id", "at", "text", "position", "type"]
            : ["id", "at", "text"],
        ) ||
        typeof r.id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,80}$/.test(r.id) ||
        !integer(r.at, 1, 8640000000000000) ||
        typeof r.text !== "string" ||
        !r.text.trim() ||
        Array.from(r.text).length > (marks ? 2000 : maxCopyLength)
      )
        return false;
      return (
        !marks ||
        ("type" in r &&
          ["note", "question", "resolved"].includes(r.type) &&
          (r.position === undefined || validPosition(r.position)))
      );
    }) &&
    new Set(rows.map((r) => r.id)).size === rows.length
  );
}
export function validStudy(t: Item) {
  return (
    !hasStudy(t) ||
    (t.kind === "资料库" &&
      (t.study === undefined || validPlan(t.study)) &&
      (t.position === undefined || validPosition(t.position)) &&
      (t.studyMarks === undefined || validEntries(t.studyMarks, true)) &&
      (t.readingCopies === undefined || validEntries(t.readingCopies, false)))
  );
}
function searchablePosition(p?: ReadingPosition) {
  const label = positionText(p);
  return p && p.unit !== "time"
    ? label + " " + label.replaceAll(" ", "")
    : label;
}
export function studyText(i: Item) {
  if (i.kind !== "资料库") return "";
  return [
    searchablePosition(i.position),
    i.study && "学习队列",
    i.study?.dir,
    i.study?.pool,
    ...(i.studyMarks ?? []).map((m) =>
      [
        m.type === "note"
          ? "批注"
          : m.type === "question"
            ? "待解问题"
            : "已解决",
        searchablePosition(m.position),
        m.text,
      ].join(" "),
    ),
    ...(i.readingCopies ?? []).map((c) => "阅读副本 " + c.text),
  ]
    .filter(Boolean)
    .join(" ");
}
export function progressMatches(i: Item, criterion: string) {
  switch (criterion) {
    case "有位置":
      return !!i.position;
    case "未记位置":
      return !i.position;
    case "有待解问题":
      return questionCount(i) > 0;
    case "允许推荐":
      return !!i.study?.recommend;
    default:
      return true;
  }
}
// Suggestions remain source materials until a user saves a task. A pending action
// from the same source already represents that material in the user's plans.
export function studySuggestions(
  items: Item[],
  pools: string[],
  dirs: string[],
) {
  const pending = new Set(
    items
      .filter((t) => t.kind === "待办" && !t.done && !t.skipped)
      .map((t) => t.source),
  );
  return items.flatMap((i) => {
    const p = i.study;
    if (
      i.kind !== "资料库" ||
      !p?.recommend ||
      i.done ||
      i.archived ||
      pending.has(i.id) ||
      !pools.includes(p.pool) ||
      !dirs.includes(p.dir)
    )
      return [];
    return [{ ...i, dir: p.dir, pool: p.pool, min: p.min }];
  });
}
