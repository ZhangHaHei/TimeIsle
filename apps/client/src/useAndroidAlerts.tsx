import { useEffect, useState } from "react";
import { signalPlan } from "./focusSignals";
import { pendingReminder, reminderAt } from "./planning";
import { targetMs, type Data } from "./model";

import { readReport, reminderTime } from "./reminderReport";

interface AlertsBridge {
  postMessage(value: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
}
declare global {
  interface Window {
    TimeIsleAlerts?: AlertsBridge;
  }
}

export function useAndroidAlerts(saved: Data, signals: boolean) {
  const [status, update] = useState("");
  const [hidden, setHidden] = useState<boolean | null>(null);
  const [report, setReport] = useState<ReturnType<typeof readReport>>(null);
  const enabled = status === "on" || status === "exact";
  const native = window.TimeIsleAlerts;
  useEffect(() => {
    if (!native) return;
    const refresh = () => {
      native.postMessage(JSON.stringify({ action: "privacy" }));
      native.postMessage(JSON.stringify({ action: "status" }));
    };
    native.onmessage = ({ data }) => {
      if (data === "private" || data === "standard") {
        setHidden(data === "private");
        return;
      }
      if (["on", "off", "exact", "blocked"].includes(data)) {
        update(data);
        if (data === "off" || data === "blocked") setReport(null);
        return;
      }
      const latest = readReport(data);
      if (latest) setReport(latest);
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      native.onmessage = null;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [native]);
  useEffect(() => {
    if (!native || !enabled) return;
    const t = saved.timer;
    const plan = signalPlan(t);
    const dates = saved.items
      .filter(pendingReminder)
      .map(reminderAt)
      .filter(Number.isFinite);
    native.postMessage(
      JSON.stringify({
        action: "update",
        dates,
        runningSince:
          t?.start && (!t.focus || t.focus.overtime) ? t.start - t.ms : 0,
        focusDue:
          t?.start && t.focus && !t.focus.overtime
            ? t.start + (targetMs(t.focus) - t.ms)
            : 0,
        signalEnd: signals ? plan.end : 0,
        signalRest: signals ? plan.rest : 0,
        signalOvertime: plan.overtime,
        roundComplete: !!t?.focus?.finishedAt,
        paused: !!t && !t.start,
      }),
    );
  }, [native, status, saved, signals, hidden]);
  useEffect(() => {
    if (!native || !enabled) return;
    const refresh = () =>
      native.postMessage(JSON.stringify({ action: "diagnostics" }));
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [native, enabled, saved, status]);
  if (!native || !status) return null;
  return (
    <>
      <div className="row">
        待办提醒与专注通知
        <button
          className="soft"
          onClick={() =>
            native.postMessage(
              JSON.stringify({
                action: enabled ? "disable" : "enable",
              }),
            )
          }
        >
          {enabled
            ? "关闭系统通知"
            : status === "blocked"
              ? "允许通知"
              : "开启系统通知"}
        </button>
      </div>
      {status === "on" && (
        <div className="row">
          <span>普通提醒在后台或锁屏时可能延迟。</span>
          <button
            className="soft"
            onClick={() =>
              native.postMessage(JSON.stringify({ action: "exact" }))
            }
          >
            设置精确提醒
          </button>
        </div>
      )}
      <small>
        {status === "exact" && "已启用精确提醒。"}
        {status === "blocked"
          ? "请在系统中允许时光屿发送通知。"
          : "通知不显示任务名称与正文。省电限制仍可能影响送达。"}
      </small>
      {hidden !== null && (
        <div className="focus-signal">
          <label className="inline">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(event) =>
                native.postMessage(
                  JSON.stringify({
                    action: "privacy",
                    hidden: event.target.checked,
                  }),
                )
              }
            />
            隐藏通知详情
          </label>
          <small>
            仅此设备。开启后撤回现有通知，隐藏常驻计时条。到点只提示「打开应用查看提醒」，系统仍可能显示通知类别。
          </small>
        </div>
      )}
      {enabled && report && (
        <>
          {report.channelBlocked && (
            <p role="alert">
              系统已关闭「待办提醒」通知类别，请在系统设置中允许。
            </p>
          )}
          <details
            onToggle={(e) => {
              if (e.currentTarget.open)
                native.postMessage(JSON.stringify({ action: "diagnostics" }));
            }}
          >
            <summary>查看提醒时间与通知设置</summary>
            <p>
              {report.next
                ? "下次计划提醒 · " + reminderTime(report.next)
                : "暂无待提醒事项"}
            </p>
            {report.due > 0 && (
              <>
                <p>
                  上次计划 · {reminderTime(report.due)}
                  <br />
                  提交系统 · {reminderTime(report.submitted)}（相差{" "}
                  {Math.round((report.submitted - report.due) / 1000)} 秒）
                </p>
                <small>
                  多条逾期提醒合并时按最早一条计算。提交时间不能证明通知已显示或屏幕已亮起。
                </small>
              </>
            )}
            <p>精确提醒不保证自动亮屏。可检查系统中的锁屏通知与通知光效。</p>
            <div className="row">
              <button
                className="soft"
                onClick={() =>
                  native.postMessage(JSON.stringify({ action: "diagnostics" }))
                }
              >
                刷新提醒状态
              </button>
              {report.channelSettings && (
                <button
                  className="soft"
                  onClick={() =>
                    native.postMessage(JSON.stringify({ action: "channel" }))
                  }
                >
                  待办通知设置
                </button>
              )}
            </div>
          </details>
          {report.channelSettings && signals && (
            <button
              className="soft"
              onClick={() =>
                native.postMessage(JSON.stringify({ action: "focusChannel" }))
              }
            >
              专注到点通知设置
            </button>
          )}
        </>
      )}
      {status === "exact" && (
        <details>
          <summary>锁屏后提醒仍然延迟？</summary>
          <small>
            可在手机的应用详情检查后台限制。小米手机可尝试允许本应用自启动，并将省电策略设为「无限制」，这可能增加耗电。
          </small>
        </details>
      )}
    </>
  );
}
