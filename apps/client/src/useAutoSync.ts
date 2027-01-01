import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { observeConnectivity } from "./connectivity";
import type { Data, SyncPoint } from "./model";
import {
  changesSince,
  progress,
  type PauseReason,
  type SaveState,
} from "./syncQueue";
import { SyncRevoked, SyncConflict, syncOnce } from "./sync";
import { deviceObservation, useDeviceStatus } from "./deviceStatus";
import { recoveryHint, retryPlan } from "./syncRecovery";

import { forget, remember, restore, type Session } from "./deviceVault";
export type AutoSync = ReturnType<typeof useAutoSync>;

export function useAutoSync(
  data: Data,
  ready: boolean,
  apply: Dispatch<SetStateAction<Data>>,
  save: SaveState,
) {
  const [session, connect] = useState<Session | null>(null);
  const [status, setStatus] = useState("");
  const statusFor = useRef<Data | null>(null);
  function report(text: string) {
    statusFor.current = data;
    setStatus(text);
  }
  const point = data.local?.sync;
  const pending = useMemo(
    () => (point ? changesSince(point.base, data) : undefined),
    [data, point],
  );
  const [lastCheck, rememberCheck] = useState<{
    endpoint: string;
    space: string;
    revision: number;
    at: number;
  } | null>(null);
  function confirmed(point: SyncPoint) {
    if (warning && !session) warn("");
    const { endpoint, space, revision } = point;
    rememberCheck({ endpoint, space, revision, at: Date.now() });
  }
  const [warning, setWarning] = useState("");
  const [dismissed, dismiss] = useState(false);
  const [hint, setHint] = useState("");
  function warn(text: string, advice = text) {
    setWarning(text);
    setHint(advice);
    dismiss(false);
  }
  const [paused, pause] = useState<PauseReason>(false);
  const [verified, verify] = useState(false);
  const [storing, store] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [plan, retry] = useState<ReturnType<typeof retryPlan>>(null);
  const retrying = !!plan;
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
        else {
          // Reconnecting does not prove a previous acknowledgement is still current.
          synced.current = null;
          retry(null);
        }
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
    retry(null);
    failSave(false);
    clearStored();
    rememberCheck(null);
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
    retry(null);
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
    if (offline) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let failures = 0;
    let running = false;
    let retryOnReconnect = false;
    function schedule(ms: number) {
      clearTimeout(timer);
      timer = window.setTimeout(run, ms);
    }
    async function run() {
      if (running || signal.aborted || !session) return;
      running = true;
      if (failures > 0) {
        retry(null);
        report("正在重新核对工作区");
      }
      try {
        const next = await syncOnce(data, session.token, signal, (s) => {
          if (!signal.aborted) report(s);
        });
        if (signal.aborted) return;
        verify(true);
        if (next.local?.sync) confirmed(next.local.sync);
        retry(null);
        if (next !== data) {
          report("正在保存同步结果");
          apply((current) => (current === data ? next : current));
        } else {
          synced.current = data;
          report("已同步 · " + new Date().toLocaleTimeString());
          failures = 0;
          schedule(15000);
        }
      } catch (error) {
        if (signal.aborted) return;
        synced.current = null;
        const nextRetry = retryPlan(error, ++failures, retryOnReconnect);
        if (nextRetry) {
          retry(nextRetry);
          report("暂未同步");
          schedule(nextRetry.delay);
        } else {
          retry(null);
          if (error instanceof SyncRevoked) stop();
          else pause(error instanceof SyncConflict ? "conflict" : "attention");
          report("");
          warn(
            "自动同步已暂停 · " +
              (error instanceof Error ? error.message : "请到设置检查连接"),
            recoveryHint(error),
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
  }, [data, ready, session, apply, paused, offline]);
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
    if (point && save === "failed") return "本机未保存";
    if (warning || paused) return "已暂停";
    if (!session) return data.local?.sync ? "手动同步" : "";
    if (offline) return "离线";
    if (retrying) return "重试中";
    return synced.current === data && verified ? "已同步" : "同步中";
  }
  const badge = syncBadge();
  const checkedAt =
    lastCheck &&
    point &&
    lastCheck.endpoint === point.endpoint &&
    lastCheck.space === point.space &&
    lastCheck.revision === point.revision
      ? lastCheck.at
      : undefined;
  const bound =
    session &&
    point &&
    session.endpoint === point.endpoint &&
    session.space === point.space;
  useDeviceStatus(
    bound ? session : null,
    deviceObservation({
      verified,
      online: !offline,
      saved: save,
      pending: pending?.total,
      paused: !!paused,
      retrying,
      synced: badge === "已同步",
    }),
    checkedAt,
  );
  const detail = progress({
    save,
    paused: paused || (warning ? "attention" : false),
    offline,
    retrying,
    active: !!session,
    ready,
    synced: badge === "已同步",
  });
  return {
    badge,
    pending,
    save,
    detail,
    confirmed,
    checkedAt,
    recovery: save === "saved" ? hint : "",
    conflict: paused === "conflict",
    retryPlan: session && !offline && ready && !paused ? plan : null,
    retryNow:
      session && !offline && ready && retrying && !paused
        ? () => onReconnect.current?.()
        : undefined,
    saveError,
    enabled: !!session && !paused,
    suspend: () => {
      pause("manual");
      report("");
    },
    session,
    start,
    stop,
    status:
      offline && session && !paused
        ? "暂未同步，联网后自动重试"
        : statusFor.current === data
          ? status
          : "等待同步",
    warning: dismissed ? "" : warning,
    keep,
    storing,
    verified,
    dismiss: () => dismiss(true),
  };
}
