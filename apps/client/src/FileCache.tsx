import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { bytes, groupOriginals, workspaceOriginals } from "./files";
import { siteEstimate } from "./SpaceOverview";
import { readOriginal } from "./originalTransfer";
import { remoteClient } from "./sync";
import type { AutoSync } from "./useAutoSync";
import type { Data } from "./model";

type Controls = {
  data: Data;
  ready: boolean;
  connected: boolean;
  doing: string;
  message: string;
  cancel: () => void;
  run: (kind: "release" | "retrieve", key?: string) => Promise<void>;
  toggle: () => void;
};
const Context = createContext<Controls | null>(null);
export function useFileCache() {
  return useContext(Context);
}

export function FileCacheProvider({
  data,
  saved,
  set,
  auto,
  transfer,
  children,
}: {
  data: Data;
  saved: boolean;
  set: Dispatch<SetStateAction<Data>>;
  auto: AutoSync;
  transfer: (active: boolean) => void;
  children: ReactNode;
}) {
  const [doing, working] = useState("");
  const [message, say] = useState("");
  const task = useRef<AbortController | null>(null);
  // Retain at most one interrupted original, only for this device session and workspace revision.
  const partial = useRef<Parameters<typeof readOriginal>[1]>(new Map());
  const live = useRef(data);
  live.current = data;
  const point = data.local?.sync;
  const session = auto.session;
  const connected = Boolean(
    auto.enabled &&
    point &&
    session &&
    point.endpoint === session.endpoint &&
    point.space === session.space,
  );
  useEffect(
    () => () => {
      task.current?.abort();
      partial.current.clear();
    },
    [session, data],
  );
  const ready = saved && !doing;
  function toggle() {
    if (!ready) return;
    say("");
    set((current) =>
      current === data
        ? {
            ...current,
            cache: {
              onDemand: !data.cache?.onDemand,
              remote: data.cache?.remote ?? {},
            },
          }
        : current,
    );
  }
  async function run(kind: "retrieve" | "release", key?: string) {
    if (!ready || task.current) return;
    if (!connected || !point || !session)
      throw Error("请开启此空间的自动同步，或关闭按需下载后手动同步。");
    const refs = workspaceOriginals(data);
    const remote = { ...data.cache?.remote };
    const ids = key ? [key] : Object.keys(remote);
    if (!ids.length) return;
    if (kind === "release") {
      if (!key || !data.cache?.onDemand || remote[key] || !refs.has(key))
        throw Error("当前不能释放这份原件。");
      const base = groupOriginals(point.base.items).get(key);
      const file = refs.get(key)![0];
      if (!base || base[0].size !== file.size)
        throw Error("未上传的原件不能释放。");
      if (
        !window.confirm(
          "释放「" +
            file.name +
            "」的本机副本（" +
            bytes(file.size) +
            "）？所有引用将共用云端原件，离线时无法打开。服务器和其他设备不受影响。",
        )
      )
        return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    task.current = controller;
    working(key ?? "all");
    transfer(true);
    try {
      let next = data;
      if (kind === "release" && key) {
        say("正在确认服务器原件…");
        const result = await remoteClient(
          point,
          session.token,
          signal,
        )({ action: "checkFiles", hashes: [key] });
        if (!Array.isArray(result.missing) || result.missing.length)
          throw Error("未能确认服务器原件，已保留本机文件。");
        remote[key] = point.revision;
      } else {
        const needed = ids.reduce(
          (total, id) => total + (refs.get(id)?.[0].size ?? 0),
          0,
        );
        const space = await siteEstimate();
        if (signal.aborted || live.current !== data)
          throw Error("工作区已变化，请重试。");
        if (space && needed > space.available) {
          if (
            document.hidden ||
            document.documentElement.dataset.appLocked ||
            !window.confirm(
              "取回原件约需 " +
                bytes(needed) +
                "，浏览器站点预计只剩 " +
                bytes(space.available) +
                "，保存可能失败。建议先释放已同步副本或逐份取回。仍要继续吗？",
            )
          ) {
            say("已取消取回，未下载原件。");
            return;
          }
        }
        // Keep downloaded bytes detached until every selected original verifies.
        next = structuredClone(data);
        const copies = workspaceOriginals(next);
        for (const [index, k] of ids.entries()) {
          const files = copies.get(k);
          if (!files || !remote[k]) throw Error("附件已变化，请重新打开。");
          if (!partial.current.has(k)) partial.current.clear();
          await readOriginal(
            files,
            partial.current,
            remoteClient(point, session.token, signal, remote[k]),
            (text) => say(index + 1 + " / " + ids.length + " · " + text),
          );
          partial.current.delete(k);
          delete remote[k];
        }
      }
      if (signal.aborted || live.current !== data)
        throw Error("工作区已变化，请重试。");
      const result = {
        ...next,
        cache: { onDemand: data.cache?.onDemand ?? false, remote },
      };
      set((current) => (current === data ? result : current));
      say("");
    } catch (e) {
      if (signal.aborted) partial.current.clear();
      const error = signal.aborted
        ? "操作已取消，原有文件未改动。"
        : e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : "连接失败，请联网后重试。";
      say(error);
      throw Error(error);
    } finally {
      task.current = null;
      working("");
      transfer(false);
    }
  }
  return (
    <Context.Provider
      value={{
        data,
        ready,
        connected,
        doing,
        message,
        cancel: () => task.current?.abort(),
        run,
        toggle,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function CacheSettings() {
  const c = useFileCache();
  if (!c) return null;
  const { data, ready, connected, doing, message } = c;
  const keys = Object.keys(data.cache?.remote ?? {});
  return (
    <div className="cache-settings">
      <label>
        <input
          type="checkbox"
          checked={!!data.cache?.onDemand}
          disabled={!ready}
          onChange={c.toggle}
        />
        按需下载新附件
      </label>
      <small>
        {data.cache?.onDemand
          ? "新附件先同步名称和引用。点云朵箭头取回，离线也能用。已同步的副本可手动释放。"
          : "下次同步会取回当前条目中尚未下载的附件。"}
      </small>
      {keys.length > 0 && !connected && (
        <small>
          单独取回需要开启自动同步。也可关闭按需下载后手动同步，补齐当前条目的原件。
        </small>
      )}
      {!!message && <small role="status">{message}</small>}
      {doing ? (
        <button type="button" className="soft" onClick={c.cancel}>
          取消传输
        </button>
      ) : (
        keys.length > 0 && (
          <button
            type="button"
            className="soft"
            disabled={!ready || !connected}
            onClick={() => void c.run("retrieve").catch(() => {})}
          >
            全部取回 · {keys.length} 份
          </button>
        )
      )}
    </div>
  );
}
