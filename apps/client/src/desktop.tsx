import React, { useState, useEffect, useEffectEvent, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Workspace } from "./storage";
import { PanelBottomClose } from "lucide-react";

export const desktop =
  isTauri() && !/Android|iPhone|iPad/i.test(navigator.userAgent);
type Action = "capture" | "task" | "today" | "timer" | "open" | "quit";
const command = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl";
const options = {
  space: command + " + Shift + Space",
  i: command + " + Alt + I",
  off: "关闭全局快捷键",
};
type Key = keyof typeof options;
const preferences = { tray: false, closeToTray: false };

function hideToTray() {
  window.dispatchEvent(new Event("timeisle-before-tray"));
  return getCurrentWindow().hide();
}

export function useDesktop(
  workspace: Workspace,
  modal: string,
  saved: boolean,
  action: (name: Action) => void,
) {
  const [tray, enableTray] = useState(false);
  const [shortcut, setKey] = useState<Key>(
    () => (desktop && (localStorage.getItem("desktop-key") as Key)) || "space",
  );
  const [status, report] = useState("");
  const [background, setBackground] = useState(
    () => desktop && localStorage.getItem("close-tray") === "true",
  );
  const temporary = useRef(false);
  const onAction = useEffectEvent(
    async ([name, wasBackground]: [Action, boolean]) => {
      if (name === "quit") {
        if (modal) {
          action("quit");
          return;
        }
        try {
          await workspace.flush();
        } catch {
          return;
        }
        if (!workspace.pending()) await getCurrentWindow().destroy();
        return;
      }
      if (name === "open") temporary.current = false;
      if (modal) {
        document.querySelector<HTMLElement>("dialog [data-focus]")?.focus();
        return;
      }
      temporary.current =
        tray && wasBackground && (name === "capture" || name === "task");
      action(name);
    },
  );
  useEffect(() => {
    if (!desktop) return;
    const off = listen<[Action, boolean]>("desktop-action", (e) =>
      onAction(e.payload),
    );
    return () => {
      void off.then((unlisten) => unlisten());
    };
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let disposed = false;
    async function register() {
      try {
        const ready = await invoke<boolean>("desktop_shortcut", {
          key: shortcut,
        });
        if (!disposed) {
          enableTray(ready);
          report(shortcut === "off" ? "已关闭" : "已注册");
        }
      } catch {
        if (disposed) return;
        const ready = await invoke<boolean>("desktop_shortcut", {
          key: "off",
        }).catch(() => false);
        if (!disposed) {
          enableTray(ready);
          report("注册失败，请更换组合键");
        }
      }
    }
    void register();
    return () => {
      disposed = true;
    };
  }, [shortcut]);
  preferences.tray = tray;
  preferences.closeToTray = background;
  useEffect(() => {
    if (!modal && temporary.current && saved) {
      temporary.current = false;
      void hideToTray();
    }
  }, [modal, saved]);
  function hide() {
    void hideToTray();
  }
  const button = tray ? (
    <button onClick={hide} title="隐藏到托盘" aria-label="隐藏到托盘">
      <PanelBottomClose />
    </button>
  ) : null;
  const settings = desktop ? (
    <div>
      <div className="row">
        <label htmlFor="global-key">快速记录快捷键</label>
        <select
          id="global-key"
          value={shortcut}
          disabled={!status}
          onChange={(e) => {
            report("");
            localStorage.setItem("desktop-key", e.target.value);
            setKey(e.target.value as Key);
          }}
        >
          {Object.entries(options).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <small role="status">
        {status} · {tray ? "托盘已启用" : "托盘不可用"}
      </small>
      {tray && (
        <label className="inline">
          <input
            type="checkbox"
            checked={background}
            onChange={(e) => {
              localStorage.setItem("close-tray", String(e.target.checked));
              setBackground(e.target.checked);
            }}
          />
          关闭窗口时在托盘继续运行
        </label>
      )}
      <p>
        可从托盘快速收件、添加待办、查看今天或返回专注。选择「退出时光屿」可结束进程。
      </p>
    </div>
  ) : null;
  return { button, settings };
}

export async function closeToTray() {
  if (!preferences.tray || !preferences.closeToTray) return false;
  await hideToTray();
  return true;
}
