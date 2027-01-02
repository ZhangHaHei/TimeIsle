import { add, date, pad, type Item } from "./model";
import { weekday } from "./planning";

// Only a single, leading civil day is actionable. No inference from URLs,
// notes, attachments or calendar text embedded in an arbitrary sentence.
const dayPattern =
  /^(?:请?提醒我\s*)?([今明后][天早晚]|下(?:周|个?星期|礼拜)[一二三四五六日天1-7])\s*/u;
const periodPattern = /^(凌晨|早晨|早上|上午|中午|下午|傍晚|晚上|夜里)\s*/u;
const link =
  /(?:(?:https?|file|javascript|mailto|data|tel):|www\.|\/\/|[a-z\d]\.[a-z]{2,16}\b|@)/i;
const num = "[0-9零〇一二两三四五六七八九十百千]{1,6}";
const shortMinute =
  "(?:[零〇][一二三四五六七八九]|[一二三四五]?十[一二三四五六七八九]?|[0-9]{2})(?![分秒])";
const clock = new RegExp(
  `^(?:(\\d{1,2}):(\\d{2})(?!\\d)|(${num})(?:点钟?|时)\\s*(半|一刻|三刻|${num}分(?!钟)|${shortMinute})?)`,
);
const durationPattern = new RegExp(
  `(?:半个?小时|(${num})\\s*个?\\s*(半小时|小时半|小时(?:\\s*(${num})\\s*分钟?)?)|(${num})\\s*分钟)$`,
);
// A second time/date, recurring schedule, negation or range needs human review.
const anotherTime =
  /[今明后][早晚天]|(?:周|星期|礼拜)[一二三四五六日天1-7]|上午|下午|晚上|早上|凌晨|中午|傍晚|每天|每周|每月|工作日|周末|小时|分钟|[0-9零〇一二两三四五六七八九十][点时]|[0-9]月[0-9]|[0-9]-[0-9]/u;
const uncertain =
  /提醒|[?？:;；/]|左右|大概|改到|改成|或者|还是|(?:^|\s)[-~—至或]|^(?:[，,。.＋+\d分秒钟的]|不要|取消|别|请勿|是否|提前|延后|推迟|不再|不用|可能)|[吗呢]$|怎么样|UTC|GMT|北京时间/iu;

function numberOf(input: string): number {
  if (/^\d+$/.test(input)) return Number(input);
  const text = input.replaceAll("〇", "零").replaceAll("两", "二");
  const digit = (v: string) => "零一二三四五六七八九".indexOf(v);
  if (/^零?[零一二三四五六七八九]$/.test(text)) return digit(text.slice(-1));
  const tens = /^([一二三四五六七八九])?十([一二三四五六七八九])?$/.exec(text);
  if (tens)
    return (tens[1] ? digit(tens[1]) : 1) * 10 + (tens[2] ? digit(tens[2]) : 0);
  const hundreds =
    /^([一二三四五六七八九])百(零[一二三四五六七八九]|[一二三四五六七八九]十[一二三四五六七八九]?)?$/.exec(
      text,
    );
  if (hundreds)
    return digit(hundreds[1]) * 100 + (hundreds[2] ? numberOf(hundreds[2]) : 0);
  return NaN;
}

function hourOf(value: number, period: string, colon: boolean) {
  if (!Number.isInteger(value) || value < 0 || value >= 24) return;
  if (!period) return colon || value === 0 || value > 12 ? value : undefined;
  const hour = value >= 1 && value < 12 ? value + 12 : value;
  switch (period) {
    case "凌晨":
      return value <= 5 ? value : undefined;
    case "早晨":
    case "早上":
    case "上午":
      return value >= 5 && value < 12 ? value : undefined;
    case "中午":
      return value === 11 ? 11 : hour >= 12 && hour <= 14 ? hour : undefined;
    case "下午":
      return hour >= 13 && hour <= 18 ? hour : undefined;
    case "傍晚":
      return hour >= 17 && hour <= 19 ? hour : undefined;
    case "晚上":
    case "夜里":
      return hour >= 18 && hour <= 23 ? hour : undefined;
  }
}

export function parseQuickIntent(raw: string, now: number) {
  if (!Number.isFinite(now) || raw.length > 240 || /[\r\n]/.test(raw)) return;
  const text = raw
    .trim()
    .replace(/[０-９：]/gu, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 65248),
    );
  if (link.test(text)) return;
  const start = dayPattern.exec(text);
  if (!start) return;
  const day = start[1],
    today = date(now),
    last = day.slice(-1);
  const offset = day.startsWith("下")
    ? 7 - weekday(today) + (last === "日" || last === "天" ? 7 : numberOf(last))
    : "今明后".indexOf(day[0]);
  const planned = add(today, offset);
  let rest = text.slice(start[0].length).replace(/^[,，]\s*/, "");
  rest = rest.replace(/^请?提醒我\s*/u, "");
  const marker = periodPattern.exec(rest);
  const period =
    last === "早" ? "早上" : last === "晚" ? "晚上" : (marker?.[1] ?? "");
  if (marker) {
    if (last === "早" || last === "晚") return;
    rest = rest.slice(marker[0].length);
  }
  const time = clock.exec(rest);
  let remind: string | undefined;
  if (time) {
    const hour = hourOf(numberOf(time[1] ?? time[3]), period, !!time[1]);
    const tail = time[4];
    const minute = time[1]
      ? Number(time[2])
      : !tail
        ? 0
        : tail === "半"
          ? 30
          : tail === "一刻"
            ? 15
            : tail === "三刻"
              ? 45
              : numberOf(tail.replace(/分$/, ""));
    if (hour === undefined || !(minute >= 0 && minute < 60)) return;
    remind = planned + "T" + pad(hour) + ":" + pad(minute);
    const instant = new Date(remind);
    if (
      +instant <= now ||
      instant.getHours() !== hour ||
      instant.getMinutes() !== minute
    )
      return;
    rest = rest.slice(time[0].length).trim();
    if (
      /^(?:之前|之后|以前|以后|前|后|[零〇一二两三四五六七八九十百千])/u.test(
        rest,
      )
    )
      return;
  }
  rest = rest
    .replace(/^[,，]?\s*(?:请?提醒我\s*)?/u, "")
    .replace(/[。！!]+$/u, "")
    .trim();
  const duration = durationPattern.exec(rest);
  let min = 0;
  if (duration) {
    const [, hours, unit, minutes, only] = duration;
    const extra = minutes ? numberOf(minutes) : 0;
    if (extra >= 60 || (hours && numberOf(hours) === 0)) return;
    min = only
      ? numberOf(only)
      : hours
        ? numberOf(hours) * 60 + (unit.includes("半") ? 30 : extra)
        : 30;
    rest = rest
      .slice(0, duration.index)
      .trim()
      .replace(/[,，]$/u, "")
      .trim();
    if (
      !(min > 0 && min <= 1440) ||
      /[0-9零〇一二两三四五六七八九十百千约到至或~—.－-]$/u.test(rest)
    )
      return;
  }
  if (!rest || anotherTime.test(rest) || uncertain.test(rest)) return;
  return { title: rest, date: planned, min, remind };
}

export function quickIntent(draft: Item, now: number) {
  if (
    (draft.kind !== "收件箱" && draft.kind !== "待办") ||
    draft.source ||
    draft.url
  )
    return;
  const intent = parseQuickIntent(draft.title, now);
  if (!intent || link.test(draft.note)) return;
  if (
    (draft.date && draft.date !== intent.date) ||
    (draft.remind && draft.remind.slice(0, 10) !== intent.date)
  )
    return { conflict: true } as const;
  if (
    draft.kind === "待办" &&
    draft.date &&
    (!intent.remind || draft.remind) &&
    (!intent.min || draft.min)
  )
    return;
  const original = "原文 · " + draft.title;
  const patch = {
    kind: "待办" as const,
    title: intent.title,
    date: intent.date,
    remind: draft.remind || intent.remind,
    min: draft.min || intent.min,
    note: draft.note.split("\n").includes(original)
      ? draft.note
      : [draft.note, original].filter(Boolean).join("\n"),
  };
  return { conflict: false, before: draft, patch } as const;
}

export type Applied = Extract<
  ReturnType<typeof quickIntent>,
  { conflict: false }
>;
export function undoIntent(
  draft: Item,
  { before, patch }: Applied,
  hasStep = false,
): Partial<Item> {
  // Never hide manually entered task fields by moving an edited task back to the inbox.
  const after = { ...before, ...patch };
  const keepTask =
    hasStep ||
    (Object.keys(draft) as (keyof Item)[]).some(
      (key) =>
        !["title", "note", "files", "image", "tags"].includes(key) &&
        draft[key] !== after[key],
    );
  return {
    kind: keepTask ? "待办" : before.kind,
    title: draft.title === patch.title ? before.title : draft.title,
    note: draft.note === patch.note ? before.note : draft.note,
    date:
      draft.date === patch.date && !draft.cadence ? before.date : draft.date,
    remind: draft.remind === patch.remind ? before.remind : draft.remind,
    min: draft.min === patch.min ? before.min : draft.min,
  };
}
