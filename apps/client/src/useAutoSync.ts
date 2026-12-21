import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { Data } from "./model";
import { RetrySync, syncOnce } from "./sync";

type Session = { endpoint: string; space: string; token: string };
export type AutoSync = ReturnType<typeof useAutoSync>;

export function useAutoSync(
  data: Data,
  ready: boolean,
  apply: Dispatch<SetStateAction<Data>>,
) {
  const [session, connect] = useState<Session | null>(null);
  const [status, report] = useState("");
  const [warning, warn] = useState("");
  function stop() {
    connect(null);
    report("");
    warn("");
  }
  function start(token: string) {
    const point = data.local?.sync;
    if (!point || !token.trim()) return;
    warn("");
    report("等待同步");
    connect({
      endpoint: point.endpoint,
      space: point.space,
      token: token.trim(),
    });
  }
  useEffect(() => {
    if (!session) return;
    const point = data.local?.sync;
    if (
      !point ||
      point.endpoint !== session.endpoint ||
      point.space !== session.space
    ) {
      connect(null);
      report("");
      return;
    }
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let delay = 2000;
    let running = false;
    function schedule(ms: number) {
      clearTimeout(timer);
      timer = window.setTimeout(run, ms);
    }
    async function run() {
      if (running || signal.aborted || !session) return;
      running = true;
      try {
        const next = await syncOnce(data, session.token, signal);
        if (signal.aborted) return;
        if (next !== data) {
          report("正在保存同步结果");
          apply((current) => (current === data ? next : current));
        } else {
          report("已同步 · " + new Date().toLocaleTimeString());
          delay = 2000;
          schedule(15000);
        }
      } catch (error) {
        if (signal.aborted) return;
        if (
          error instanceof RetrySync ||
          error instanceof TypeError ||
          error instanceof DOMException
        ) {
          report("暂未同步，联网后自动重试");
          schedule(delay);
          delay = Math.min(60000, delay * 2);
        } else {
          connect(null);
          report("");
          warn(
            "自动同步已暂停 · " +
              (error instanceof Error ? error.message : "请到设置检查连接"),
          );
        }
      } finally {
        running = false;
      }
    }
    function wake() {
      if (!running && !document.hidden) schedule(100);
    }
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    schedule(1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [data, ready, session, apply]);
  return { enabled: !!session, start, stop, status, warning };
}
