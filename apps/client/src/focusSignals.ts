import { targetMs, type Timer } from "./model";

// Only timestamps and the timer policy leave the web layer.
export function signalPlan(timer: Timer | null) {
  const f = timer?.focus;
  const remaining = timer && f ? targetMs(f) - timer.ms : 0;
  const end =
    f?.finishedAt ||
    (timer?.start && remaining > 0 ? timer.start + remaining : 0);
  return {
    end,
    rest: f && f.rest && end ? end + f.rest * 60_000 : 0,
    overtime: !!f?.overtime,
  };
}
export type SignalPlan = ReturnType<typeof signalPlan>;
export const signalWindow = 60_000;
export function dueSignal(plan: SignalPlan, previous: number, now: number) {
  const rest = plan.rest > 0 && plan.rest <= now;
  const at = rest ? plan.rest : plan.end;
  if (!at || at <= previous || at > now || now - at >= signalWindow) return;
  return {
    at,
    text: rest
      ? "休息结束，可以开始下一轮"
      : plan.overtime
        ? "倒计时结束，仍在计时"
        : plan.rest
          ? "专注结束，休息一下"
          : "倒计时结束，已暂停",
  };
}
