import { add, date, duration, type Item, type Log } from "./model";
import { itemText, noteText, readingState } from "./library";
import { positionText, studyText, questionCount } from "./study";
import { fold, matches, termsOf } from "./tags";

export type Hit = {
  key: string;
  record: Item | Log;
  kind: string;
  state: string;
  day: string;
  tags: string[];
  labels: string[];
  text: string;
  body: string;
  title: string;
  details: string;
  image: boolean;
};
export function stateOf(i: Item) {
  if (i.archived || i.stage === "归档") return "已归档";
  if (i.skipped) return "已跳过";
  if (i.kind === "资料库") return readingState(i);
  if (i.kind === "项目")
    return i.paused
      ? "已暂停"
      : i.stage === "完成"
        ? "已完成"
        : i.stage || "进行";
  if (i.kind === "待办" || i.kind === "愿望")
    return i.done ? "已完成" : "未完成";
  return "";
}
export function buildIndex(
  items: Item[],
  logs: Log[],
  fileBodies?: Map<string, string>,
): Hit[] {
  const names = new Map(items.map((i) => [i.id, i.title]));
  const byId = new Map(items.map((i) => [i.id, i]));
  const list: Hit[] = items.map((i) => {
    const state = stateOf(i);
    const body = noteText(i.note);
    const labels = i.tags ?? [];
    const files = fileBodies?.get(i.id);
    return {
      key: "i/" + i.id,
      record: i,
      kind: i.kind,
      state,
      day: i.created,
      labels,
      tags: labels.map(fold),
      title: fold(i.title),
      text:
        itemText(i, names, body) +
        " " +
        state +
        (files ? " " + fold(files) : ""),
      body:
        [body, studyText(i), files].filter(Boolean).join(" ") ||
        i.goal ||
        i.url ||
        i.steps?.map((s) => s.text).join(" · ") ||
        "",
      details: [
        i.dir,
        i.category,
        positionText(i.position),
        i.study && "学习队列",
        i.files?.map((file) => file.name).join("、"),
        names.get(i.project),
        i.date && "计划 " + i.date,
        i.due && "截止 " + i.due,
      ]
        .filter(Boolean)
        .join(" · "),
      image:
        !!i.image ||
        i.note !== body ||
        !!i.files?.some((file) => /\.(png|jpe?g|webp)$/i.test(file.name)),
    };
  });
  for (const l of logs) {
    const day = date(l.time),
      state = l.more ? "待续" : l.manual ? "补记" : "已记录";
    const labels = byId.get(l.tid)?.tags ?? [];
    const body = noteText(
      [l.note, l.next && "下一步 " + l.next].filter(Boolean).join(" · "),
    );
    list.push({
      key: "l/" + l.id,
      record: l,
      kind: "时间记录",
      state,
      day,
      labels,
      tags: labels.map(fold),
      title: fold(l.title),
      text: fold(
        [
          l.title,
          body,
          day,
          l.dir,
          l.projectTitle,
          state,
          "时间记录",
          ...labels,
        ].join(" "),
      ),
      body,
      details: [day, duration(l.sec), l.dir, l.projectTitle]
        .filter(Boolean)
        .join(" · "),
      image: false,
    });
  }
  return list;
}

// Only immutable workspace arrays participate. A temporary body scan never
// enters either cache, even when the caller passes an empty map.
const indexes = new WeakMap<Item[], WeakMap<Log[], Hit[]>>();
const chronological = new WeakMap<Hit[], Hit[]>();
const newest = (a: Hit, b: Hit) => b.day.localeCompare(a.day);

export function searchIndex(
  items: Item[],
  logs: Log[],
  fileBodies?: Map<string, string>,
): Hit[] {
  if (fileBodies) return buildIndex(items, logs, fileBodies);
  let byLogs = indexes.get(items);
  if (!byLogs) {
    byLogs = new WeakMap();
    indexes.set(items, byLogs);
  }
  let index = byLogs.get(logs);
  if (!index) {
    index = buildIndex(items, logs);
    byLogs.set(logs, index);
    // Keep original order for filter menus and stable ties on the same day.
    chronological.set(index, index.slice().sort(newest));
  }
  return index;
}

export const shortcuts = [
  "今天计划",
  "未完成待办",
  "待续记录",
  "未读资料",
  "学习队列",
  "待解问题",
  "含图片",
  "含附件",
  "未加标签",
] as const;
export type Filters = {
  query: string;
  kind: string;
  state: string;
  dir: string;
  period: number;
  tags: string[];
  shortcut: string;
};
export const initialFilters: Filters = {
  query: "",
  kind: "",
  state: "",
  dir: "",
  period: 0,
  tags: [],
  shortcut: "",
};
function quick(hit: Hit, choice: string, today: string) {
  switch (choice) {
    case "今天计划":
      return (
        hit.kind === "待办" && "date" in hit.record && hit.record.date === today
      );
    case "未完成待办":
      return hit.kind === "待办" && hit.state === "未完成";
    case "待续记录":
      return hit.kind === "时间记录" && hit.state === "待续";
    case "未读资料":
      return hit.kind === "资料库" && hit.state === "未读";
    case "学习队列":
      return "study" in hit.record && !!hit.record.study;
    case "待解问题":
      return "studyMarks" in hit.record && questionCount(hit.record) > 0;
    case "含附件":
      return "files" in hit.record && !!hit.record.files?.length;
    case "含图片":
      return hit.image;
    case "未加标签":
      return hit.tags.length === 0;
    default:
      return true;
  }
}

export function lookup(
  index: Hit[],
  filters: Filters,
  recent: string[],
  today: string,
) {
  const { query, kind, state, dir, period, shortcut } = filters;
  const words = termsOf(query);
  words.tags.push(...filters.tags.map(fold));
  const start = period ? add(today, 1 - period) : "";
  const whole = words.terms.join(" ");
  const ordered = chronological.get(index);
  const source = ordered ?? index;
  const filtered = kind || dir || state || period || shortcut;
  const hasWords = whole || words.tags.length;
  const single = words.terms.length === 1 && !words.tags.length;
  if (!filtered && !hasWords && !recent.length)
    return ordered ? ordered.slice() : index.slice().sort(newest);

  // Stable buckets replace sorting every matching row on each keystroke.
  // Only the handful of recent results need their own ordering.
  const pinned: Hit[][] = [[], [], [], []];
  const normal: Hit[][] = [[], [], [], []];
  for (const hit of source) {
    if (
      filtered &&
      ((kind && hit.kind !== kind) ||
        (dir && hit.record.dir !== dir) ||
        (state && hit.state !== state) ||
        (period && !(hit.day >= start && hit.day <= today)) ||
        (shortcut && !quick(hit, shortcut, today)))
    )
      continue;
    if (
      hasWords &&
      !(single ? hit.text.includes(whole) : matches(hit.text, hit.tags, words))
    )
      continue;
    let score = 0;
    if (whole) {
      if (hit.title === whole) score = 3;
      else if (hit.title.includes(whole)) score = 2;
      else if (
        words.terms.length > 1 &&
        words.terms.some((term) => hit.title.includes(term))
      )
        score = 1;
    }
    const group = recent.length && recent.includes(hit.key) ? pinned : normal;
    group[score].push(hit);
  }
  const hits: Hit[] = [];
  for (let score = 3; score >= 0; score--) {
    pinned[score].sort(
      (a, b) => recent.indexOf(a.key) - recent.indexOf(b.key) || newest(a, b),
    );
    if (!ordered) normal[score].sort(newest);
    for (const hit of pinned[score]) hits.push(hit);
    for (const hit of normal[score]) hits.push(hit);
  }
  return hits;
}
export function excerpt(body: string, query: string) {
  const text = body.replace(/\s+/g, " ").trim();
  const normalized = fold(text);
  for (const term of termsOf(query).terms) {
    const index = normalized.indexOf(term);
    if (index > 30)
      return (
        "…" +
        text.slice(index - 22, index + 75) +
        (text.length > index + 75 ? "…" : "")
      );
    if (index >= 0) break;
  }
  return text.slice(0, 100) + (text.length > 100 ? "…" : "");
}
