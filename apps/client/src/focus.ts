import {
  clock,
  elapsed,
  pause,
  targetMs,
  type Timer,
  type FocusRound,
} from "./model";

export const modeLabels = {
  open: "正计时",
  countdown: "倒计时",
  pomodoro: "番茄钟",
} as const;
export type FocusMode = keyof typeof modeLabels;
const within = (n: number, lo: number, hi: number) =>
  Number.isSafeInteger(n) && n >= lo && n <= hi;
export function validRound(t: Timer) {
  const f = t.focus;
  if (f === undefined) return true;
  if (
    !f ||
    typeof f !== "object" ||
    Array.isArray(f) ||
    Object.keys(f).some(
      (k) =>
        ![
          "mode",
          "minutes",
          "rest",
          "base",
          "round",
          "finishedAt",
          "overtime",
        ].includes(k),
    )
  )
    return false;
  if (
    (f.overtime !== undefined &&
      (f.overtime !== true ||
        f.mode !== "countdown" ||
        f.finishedAt !== undefined)) ||
    !within(f.minutes, 1, 1440) ||
    !within(f.round, 1, Number.MAX_SAFE_INTEGER) ||
    !within(f.base, 0, t.ms) ||
    !(f.mode === "pomodoro"
      ? within(f.rest, 1, 60)
      : f.mode === "countdown" && f.rest === 0) ||
    !within(t.begin, 0, 8640000000000000) ||
    !within(t.start, 0, 8640000000000000) ||
    !within(t.ms, 0, f.overtime ? Number.MAX_SAFE_INTEGER : targetMs(f)) ||
    !Number.isSafeInteger(targetMs(f))
  )
    return false;
  if (f.finishedAt === undefined)
    return (
      (!!f.overtime || t.ms < targetMs(f)) &&
      (!t.start ||
        (t.start >= t.begin &&
          t.start + (targetMs(f) - t.ms) <= 8640000000000000))
    );
  return (
    !t.start &&
    t.ms === targetMs(f) &&
    within(f.finishedAt, t.begin + t.ms, 8640000000000000) &&
    (!t.spans || t.spans.at(-1)?.end === f.finishedAt)
  );
}
// A late tick, wake-up or second client produces the same span endpoint.
export function settle(t: Timer, now: number): Timer {
  return t.start &&
    t.focus &&
    !t.focus.overtime &&
    elapsed(t, now) >= targetMs(t.focus)
    ? pause(t, now)
    : t;
}
function checkClock(t: Timer, now: number) {
  if (
    now <
    Math.max(t.start, t.spans?.at(-1)?.end ?? t.begin, t.focus?.finishedAt ?? 0)
  )
    throw Error("当前时间早于上一段结束时间，请检查系统时间");
}
export function configureRound(
  t: Timer,
  now: number,
  mode: FocusMode,
  minutes: number,
  rest: number,
  overtime = false,
): Timer {
  checkClock(t, now);
  const current = settle(t, now);
  const plain = { ...current };
  delete plain.focus;
  if (mode === "open") return plain;
  const focus: FocusRound = {
    mode,
    minutes,
    rest: mode === "pomodoro" ? rest : 0,
    round: 1,
    ...(mode === "countdown" && overtime ? { overtime: true as const } : {}),
    base: elapsed(current, now),
  };
  // Close the current span. Its elapsed part belongs to the session,
  // but the new round starts only when the user confirms the settings.
  const next = { ...pause(plain, now), focus, start: current.start ? now : 0 };
  if (!validRound(next))
    throw Error("专注时长请填 1–1440 分钟，休息请填 1–60 分钟的整数。");
  return next;
}
export function toggleTimer(t: Timer, now: number): Timer {
  if (t.start) return pause(t, now);
  if (t.focus?.finishedAt) return t;
  checkClock(t, now);
  return { ...t, start: now };
}
export function nextRound(t: Timer, now: number): Timer {
  const f = t.focus;
  if (!f?.finishedAt || t.start) return t;
  checkClock(t, now);
  return {
    ...t,
    start: now,
    focus: {
      mode: f.mode,
      minutes: f.minutes,
      rest: f.rest,
      round: f.round + 1,
      base: t.ms,
    },
  };
}
export function roundDisplay(t: Timer, now: number) {
  const current = settle(t, now),
    f = current.focus;
  const ms = elapsed(current, now);
  const restMs = f?.finishedAt
    ? Math.max(0, f.finishedAt + f.rest * 60000 - now)
    : 0;
  const left = f ? targetMs(f) - ms : 0;
  const label = f ? modeLabels[f.mode] + " · 第 " + f.round + " 轮" : "正计时";
  const over = !!f?.overtime && left <= 0;
  const status = over
    ? current.start
      ? "时间到，继续计时"
      : "时间到，已暂停"
    : restMs
      ? "休息中"
      : f?.finishedAt
        ? f.rest
          ? "休息结束"
          : "倒计时结束"
        : current.start
          ? "专注中"
          : "已暂停";
  return {
    label,
    status,
    restMs,
    finished: !!f?.finishedAt,
    display: over
      ? "+" + clock(Math.floor(-left / 1000))
      : clock(f ? Math.ceil((restMs || left) / 1000) : Math.floor(ms / 1000)),
    total: clock(Math.floor(ms / 1000)),
    fraction: f
      ? restMs
        ? 1 - restMs / (f.rest * 60000)
        : 1 - Math.max(0, left) / (f.minutes * 60000)
      : 0,
  };
}
