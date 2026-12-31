import type { Item } from "./model";
import { noteText } from "./library";
import { fold } from "./tags";

export const reviewTypes = ["日回顾", "周报", "月报", "其他笔记"] as const;
export type ReviewType = (typeof reviewTypes)[number];
export type HistoryEntry = { item: Item; type: ReviewType; day: string };
export const historyPageSize = 12;

// Period titles denote civil dates, not instants in the current time zone.
function dayStamp(day: string) {
  const stamp = Date.parse(day + "T00:00:00Z");
  return Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0, 10) === day
    ? stamp
    : NaN;
}

function entry(item: Item): HistoryEntry {
  const daily = /^日回顾 · (\d{4}-\d\d-\d\d)$/.exec(item.title);
  if (daily && Number.isFinite(dayStamp(daily[1])))
    return { item, type: "日回顾", day: daily[1] };
  const monthly = /^月报 · (\d{4}-\d\d)$/.exec(item.title);
  if (monthly && Number.isFinite(dayStamp(monthly[1] + "-01")))
    return { item, type: "月报", day: monthly[1] + "-01" };
  const weekly = /^周报 · (\d{4}-\d\d-\d\d) 至 (\d{4}-\d\d-\d\d)$/.exec(
    item.title,
  );
  if (weekly) {
    const monday = dayStamp(weekly[1]);
    if (
      new Date(monday).getUTCDay() === 1 &&
      dayStamp(weekly[2]) - monday === 6 * 86400000
    )
      return { item, type: "周报", day: weekly[1] };
  }
  return { item, type: "其他笔记", day: item.created };
}

export function historyEntries(items: Item[]) {
  return items
    .filter((i) => i.kind === "笔记" && i.tags?.includes("复盘"))
    .map(entry)
    .sort(
      (a, b) =>
        b.day.localeCompare(a.day) ||
        b.item.created.localeCompare(a.item.created),
    );
}

export function findReviews(
  entries: HistoryEntry[],
  type: string,
  query: string,
) {
  const words = fold(query).trim().split(/\s+/u).filter(Boolean);
  return entries.filter((row) => {
    if (type && row.type !== type) return false;
    if (!words.length) return true;
    const text = fold(row.item.title + "\n" + noteText(row.item.note));
    return words.every((word) => text.includes(word));
  });
}

export function historyCalendar(month: string, entries: HistoryEntry[]) {
  const first = dayStamp(month + "-01");
  if (!Number.isFinite(first)) return [];
  const counts = new Map<string, number>();
  for (const { day } of entries) counts.set(day, (counts.get(day) ?? 0) + 1);
  const weekday = (new Date(first).getUTCDay() + 6) % 7;
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return Array.from({ length: last.getUTCDate() }, (_, i) => {
    const day = month + "-" + String(i + 1).padStart(2, "0");
    return {
      day,
      count: counts.get(day) ?? 0,
      column: i === 0 ? weekday + 1 : undefined,
    };
  });
}

export function historyExcerpt(item: Item, query: string) {
  const body = noteText(item.note)
    .replace(/^# [^\n]*\n/, (heading) =>
      heading.trim() === "# " + item.title ? "" : heading,
    )
    .replace(/\s+/gu, " ")
    .trim();
  const text = fold(body);
  const hit = fold(query)
    .split(/\s+/u)
    .find((term) => term && text.includes(term));
  const from = hit ? Math.max(0, text.indexOf(hit) - 22) : 0;
  return (
    (from ? "…" : "") +
    body.slice(from, from + 110) +
    (body.length > from + 110 ? "…" : "")
  );
}
