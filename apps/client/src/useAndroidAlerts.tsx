import { useEffect, useState } from "react";
import type { Data } from "./model";

interface AlertsBridge {
  postMessage(value: string): void;
  onmessage: ((event: MessageEvent<string>) => void) | null;
}
declare global {
  interface Window {
    TimeIsleAlerts?: AlertsBridge;
  }
}

export function useAndroidAlerts(saved: Data) {
  const [status, update] = useState("");
  const native = window.TimeIsleAlerts;
  useEffect(() => {
    if (!native) return;
    const refresh = () =>
      native.postMessage(JSON.stringify({ action: "status" }));
    native.onmessage = ({ data }) => update(data);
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
    if (!native || status !== "on") return;
    const t = saved.timer;
    const dates = saved.items
      .filter(
        (i) => i.kind === "待办" && !i.done && !i.acknowledged && i.remind,
      )
      .map((i) => +new Date(i.remind!))
      .filter(Number.isFinite);
    native.postMessage(
      JSON.stringify({
        action: "update",
        dates,
        runningSince: t?.start ? t.start - t.ms : 0,
        paused: !!t && !t.start,
      }),
    );
  }, [native, status, saved]);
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
                action: status === "on" ? "disable" : "enable",
              }),
            )
          }
        >
          {status === "on"
            ? "关闭系统通知"
            : status === "blocked"
              ? "允许通知"
              : "开启系统通知"}
        </button>
      </div>
      <small>
        {status === "blocked"
          ? "请在系统中允许时光屿发送通知。"
          : "通知不显示任务名称与正文。锁屏或省电模式下提醒可能延迟。"}
      </small>
    </>
  );
}
