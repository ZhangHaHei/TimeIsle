import { useEffect, useRef, useState } from "react";
import { Layers, ArrowRightLeft } from "lucide-react";
import {
  currentProfile,
  profiles,
  supportsSwitch,
  switchProfile,
} from "./localProfiles";
import "./profiles.css";

export function ProfileSettings({ open }: { open: () => void }) {
  return (
    <section className="profile-settings" aria-label="当前本机工作区">
      <div>
        <Layers size={19} aria-hidden />
        <div>
          <small>本机工作区</small>
          <bdi>{currentProfile().name}</bdi>
        </div>
      </div>
      {supportsSwitch() ? (
        <button className="soft" type="button" onClick={open}>
          <ArrowRightLeft size={16} aria-hidden />
          切换工作区
        </button>
      ) : (
        <small>当前浏览器不支持安全切换，请使用支持网页锁的 HTTPS 页面。</small>
      )}
    </section>
  );
}

// The cold-start picker never mounts a workspace and never unlocks one.
// An already open session must first be unlocked to protect unsaved edits.
export function ProfileChooser({
  cold = false,
  protectedSpace = false,
  pending,
  blocked = "",
  lock,
  close,
}: {
  cold?: boolean;
  protectedSpace?: boolean;
  pending?: number;
  blocked?: string;
  lock?: (busy: boolean) => void;
  close?: () => void;
}) {
  const others = profiles().filter((p) => p.id !== currentProfile().id);
  const [target, pick] = useState(others[0]?.id ?? "");
  const [name, type] = useState("");
  const [accepted, accept] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const guard = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const acknowledge = !cold && !protectedSpace;
  const valid =
    !!(target || (!cold && name.trim())) &&
    !blocked &&
    (!acknowledge || accepted);
  guard.current = valid;
  const opening = useRef(false);
  async function switchTo() {
    if (!valid || opening.current) return;
    opening.current = true;
    wait(true);
    lock?.(true);
    fail("");
    try {
      await switchProfile(
        target ? { id: target } : { name },
        () =>
          live.current &&
          guard.current &&
          !document.hidden &&
          (cold || !document.documentElement.dataset.appLocked),
      );
    } catch (e) {
      fail(
        e instanceof Error &&
          !(e instanceof DOMException) &&
          !(e instanceof TypeError)
          ? e.message.replace("再重试退出", "再重试切换")
          : "切换失败，请检查站点存储权限后重试。",
      );
      wait(false);
      lock?.(false);
      opening.current = false;
    }
  }
  if (cold && (!others.length || !supportsSwitch())) return null;
  return (
    <div className="profile-chooser">
      <p>
        当前工作区 · <bdi>{currentProfile().name}</bdi>
      </p>
      <label>
        切换到
        <select
          value={target}
          disabled={busy}
          onChange={(e) => {
            pick(e.target.value);
            fail("");
          }}
        >
          {others.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
          {!cold && <option value="">新建独立工作区</option>}
        </select>
      </label>
      {!target && !cold && (
        <label>
          新工作区名称
          <input
            data-focus
            maxLength={36}
            autoComplete="off"
            disabled={busy}
            value={name}
            placeholder="例如 · 个人学习"
            onChange={(e) => {
              type(e.target.value);
              fail("");
            }}
          />
        </label>
      )}
      {!cold && (
        <>
          <small>
            切换会重新打开网页。各工作区的资料、附件、日记、登录和应用锁分开保存。名称在切换列表中可见。新工作区从空白开始，需单独连接同步。
          </small>
          {!!pending && (
            <strong>本机还有 {pending} 项待同步，切回此工作区后可继续。</strong>
          )}
          {acknowledge && (
            <label className="profile-confirm">
              <input
                type="checkbox"
                checked={accepted}
                disabled={busy}
                onChange={(e) => accept(e.target.checked)}
              />
              <span>
                我知道当前工作区未上锁，切回时可直接查看内容。共用电脑建议先开启应用锁。
              </span>
            </label>
          )}
        </>
      )}
      {(blocked || error) && <small role="alert">{blocked || error}</small>}
      <footer>
        {close && (
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={!valid || busy}
          onClick={() => void switchTo()}
        >
          {busy ? "正在切换…" : target ? "确认切换" : "新建并切换"}
        </button>
      </footer>
    </div>
  );
}
