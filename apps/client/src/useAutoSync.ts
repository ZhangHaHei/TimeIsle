import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { observeConnectivity } from "./connectivity";
import type { Data, SyncPoint } from "./model";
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
  const [offline, setOffline] = useState(!navigator.onLine);
  const [retrying, retry] = useState(false);
  const [saveError, failSave] = useState(false);
  const pendingLogin = useRef<Session | null>(null);
  const synced = useRef<Data | null>(null);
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
  const onReconnect = useRef<(() => void) | null>(null);
  useEffect(
    () =>
      observeConnectivity((online) => {
        setOffline(!online);
        if (online) onReconnect.current?.();
      }),
    [],
  );
  function clearStored() {
    void forget().catch(() => warn("无法移除已保存的登录，请在原设备撤销授权"));
  }
  function stop() {
    changed.current = true;
    pause(false);
    pendingLogin.current = null;
    synced.current = null;
    retry(false);
    failSave(false);
    clearStored();
    verify(false);
    connect(null);
    report("");
    warn("");
  }
  function start(token: string, confirmed?: SyncPoint) {
    const point = confirmed ?? data.local?.sync;
    if (!point || !token.trim()) return;
    changed.current = true;
    pause(false);
    warn("");
    if (session?.remembered && session.token !== token.trim()) clearStored();
    verify(!!confirmed);
    retry(false);
    failSave(false);
    synced.current = null;
    report("等待同步");
    const next: Session = {
      endpoint: point.endpoint,
      space: point.space,
      token: token.trim(),
      remembered:
        session?.remembered === true && session.token === token.trim(),
    };
    // A successful exchange binds the new point. Wait for its local save before remembering it.
    pendingLogin.current = confirmed && !next.remembered ? next : null;
    connect(next);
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
    if (pendingLogin.current === session && !storing) {
      pendingLogin.current = null;
      void keep();
    }
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let delay = 2000;
    let running = false;
    let retryOnReconnect = false;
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
        retry(false);
        if (next !== data) {
          report("正在保存同步结果");
          apply((current) => (current === data ? next : current));
        } else {
          synced.current = data;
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
          retry(true);
          report(
            error instanceof RetrySync
              ? "同步暂不可用，稍后自动重试"
              : "暂未同步，联网后自动重试",
          );
          schedule(retryOnReconnect ? 100 : delay);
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
        retryOnReconnect = false;
      }
    }
    function wake() {
      // Flush a saved edit before Android suspends the WebView. Recheck on return.
      if (!running) {
        if (document.hidden) {
          clearTimeout(timer);
          void run();
        } else schedule(100);
      }
    }
    onReconnect.current = () => {
      if (running) retryOnReconnect = true;
      else wake();
    };
    document.addEventListener("visibilitychange", wake);
    if (document.hidden) void run();
    else schedule(1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
      onReconnect.current = null;
      document.removeEventListener("visibilitychange", wake);
    };
  }, [data, ready, session, apply, paused]);
  const latest = useRef(session);
  latest.current = session;
  async function keep() {
    if (!session || storing) return;
    store(true);
    failSave(false);
    try {
      await remember(session);
      if (latest.current === session) connect({ ...session, remembered: true });
      else clearStored();
    } catch {
      if (latest.current === session) failSave(true);
    } finally {
      store(false);
    }
  }
  function syncBadge() {
    if (warning || paused) return "已暂停";
    if (!session) return data.local?.sync ? "手动同步" : "";
    if (offline) return "离线";
    if (retrying) return "重试中";
    return synced.current === data && verified ? "已同步" : "同步中";
  }
  return {
    badge: syncBadge(),
    saveError,
    enabled: !!session && !paused,
    suspend: () => {
      pause(true);
      report("");
    },
    session,
    start,
    stop,
    status: offline && session && !paused ? "暂未同步，联网后自动重试" : status,
    warning,
    keep,
    storing,
    verified,
    dismiss: () => warn(""),
  };
}
