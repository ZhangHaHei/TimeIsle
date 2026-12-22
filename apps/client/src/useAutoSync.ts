import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { Data } from "./model";
import { RetrySync, syncOnce } from "./sync";

import { forget, remember, restore, type Session } from "./deviceVault";
export type AutoSync = ReturnType<typeof useAutoSync>;

export function useAutoSync(
  data: Data,
  ready: boolean,
  apply: Dispatch<SetStateAction<Data>>,
) {
  const [session, connect] = useState<Session | null>(null);
  const [status, report] = useState("");
  const [warning, warn] = useState("");
  const [paused, pause] = useState(false);
  const [verified, verify] = useState(false);
  const [storing, store] = useState(false);
  const startup = useRef(data.local?.sync);
  const changed = useRef(false);
  useEffect(() => {
    const point = startup.current;
    if (!point) return;
    let alive = true;
    restore(point)
      .then((login) => {
        if (alive && !changed.current && login) {
          connect(login);
          report("正在恢复同步");
        }
      })
      .catch(() => {
        if (alive && !changed.current) warn("无法恢复设备登录，请重新验证");
      });
    return () => {
      alive = false;
    };
  }, []);
  function clearStored() {
    void forget().catch(() => warn("无法移除已保存的登录，请在原设备撤销授权"));
  }
  function stop() {
    changed.current = true;
    pause(false);
    clearStored();
    verify(false);
    connect(null);
    report("");
    warn("");
  }
  function start(token: string) {
    const point = data.local?.sync;
    if (!point || !token.trim()) return;
    changed.current = true;
    pause(false);
    warn("");
    if (session?.remembered && session.token !== token.trim()) clearStored();
    verify(false);
    report("等待同步");
    connect({
      endpoint: point.endpoint,
      space: point.space,
      token: token.trim(),
      remembered:
        session?.remembered === true && session.token === token.trim(),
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
      stop();
      return;
    }
    if (!ready || paused) return;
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
        const next = await syncOnce(data, session.token, signal, (s) => {
          if (!signal.aborted) report(s);
        });
        if (signal.aborted) return;
        verify(true);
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
          if (error instanceof Error && error.message.includes("令牌")) stop();
          else pause(true);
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
  }, [data, ready, session, apply, paused]);
  const latest = useRef(session);
  latest.current = session;
  async function keep() {
    if (!session || storing) return;
    store(true);
    try {
      await remember(session);
      if (latest.current === session) connect({ ...session, remembered: true });
      else clearStored();
    } catch {
      report("无法记住设备，请检查本机存储权限。本次同步仍可用");
    } finally {
      store(false);
    }
  }
  return {
    enabled: !!session && !paused,
    suspend: () => {
      pause(true);
      report("");
    },
    session,
    start,
    stop,
    status,
    warning,
    keep,
    storing,
    verified,
    dismiss: () => warn(""),
  };
}
