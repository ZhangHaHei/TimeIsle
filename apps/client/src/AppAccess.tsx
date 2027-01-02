import { ProfileChooser } from "./ProfileChooser";
import { profileKey } from "./localProfiles";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import {
  idleLimit,
  lockKey,
  makeLock,
  readLock,
  updateLock,
  verifyLock,
} from "./appLock";
import "./appAccess.css";

type Access = {
  enabled: boolean;
  locked: boolean;
  lock: () => void;
  change: (password: string, next: string | null) => Promise<void>;
};
const AccessContext = createContext<Access | null>(null);
export function useAccess() {
  return useContext(AccessContext)!;
}

function Unlock({
  cold,
  unavailable,
  unlock,
  recheck,
}: {
  cold: boolean;
  unavailable: boolean;
  unlock: (password: string) => Promise<void>;
  recheck: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [error, fail] = useState("");
  const [busy, working] = useState(false);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    field.current?.focus();
    return () => el.close();
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !field.current) return;
    const password = field.current.value;
    field.current.value = "";
    working(true);
    fail("");
    try {
      await unlock(password);
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : "暂时无法解锁，请重试。");
      field.current?.focus();
    } finally {
      working(false);
    }
  }
  return (
    <dialog
      className="access-gate"
      aria-labelledby="access-title"
      ref={dialog}
      onCancel={(e) => e.preventDefault()}
    >
      <div>
        <LockKeyhole aria-hidden="true" className="lock-symbol" />
        <h2 id="access-title">
          {unavailable ? "无法核对应用锁" : "时光屿已锁定"}
        </h2>
        {unavailable ? (
          <>
            <p role="alert">
              请检查本机存储权限，关闭其他时光屿窗口后重试。工作区尚未显示。
            </p>
            <button type="button" className="primary" onClick={recheck}>
              重新检查
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <label>
              应用锁密码
              <input
                type="password"
                required
                autoComplete="off"
                maxLength={512}
                ref={field}
                readOnly={busy}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="primary" disabled={busy}>
              {busy ? "正在验证…" : "解锁工作区"}
            </button>
            <small>
              使用这台设备上设置的应用锁密码。服务器令牌和日记密码不能代替它。
            </small>
          </form>
        )}
        {cold && !busy && <ProfileChooser cold />}
      </div>
    </dialog>
  );
}

// Check storage before mounting the workspace. A running session stays mounted
// behind the gate to preserve unfinished drafts and the original timer.
export function AppAccess({ children }: { children: ReactNode }) {
  const [started, start] = useState(false);
  const [record, setRecord] = useState<string | null>(null);
  const [locked, cover] = useState(false);
  const [unavailable, failed] = useState(false);
  const generation = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const active = useRef(false);
  const lastFocus = useRef<HTMLElement | null>(null);
  function conceal() {
    if (!active.current) {
      const focus = document.activeElement;
      lastFocus.current =
        focus instanceof HTMLElement && focus !== document.body ? focus : null;
      window.dispatchEvent(new Event("timeisle-lock"));
    }
    active.current = true;
    // Hide an open native dialog too, before React's next render on pagehide.
    document.documentElement.dataset.appLocked = "true";
    cover(true);
  }
  function reveal() {
    active.current = false;
    delete document.documentElement.dataset.appLocked;
    start(true);
    cover(false);
  }
  useLayoutEffect(() => {
    if (!locked && lastFocus.current) {
      const target = lastFocus.current;
      lastFocus.current = null;
      if (target.isConnected) target.focus({ preventScroll: true });
    }
  }, [locked]);
  async function check() {
    const ticket = ++generation.current;
    try {
      const raw = await readLock();
      if (generation.current !== ticket) return;
      setRecord(raw);
      failed(false);
      if (raw) conceal();
      else reveal();
    } catch {
      if (generation.current === ticket) {
        failed(true);
        conceal();
      }
    }
  }
  useEffect(() => {
    const notify = () => {
      conceal();
      void check();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === profileKey(lockKey)) notify();
    };
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel.current = new BroadcastChannel(profileKey(lockKey));
        channel.current.onmessage = notify;
      } catch {
        /* storage event fallback below */
      }
    }
    // A frozen page can miss a lock change made by a different window.
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) notify();
    };
    window.addEventListener("pageshow", restored);
    window.addEventListener("storage", storage);
    void check();
    return () => {
      generation.current++;
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("storage", storage);
      channel.current?.close();
      delete document.documentElement.dataset.appLocked;
    };
  }, []);
  function lock() {
    if (!record || active.current) return;
    generation.current++;
    conceal();
  }
  useLayoutEffect(() => {
    if (!record) return;
    let alarm = 0;
    function arm() {
      clearTimeout(alarm);
      if (!locked) alarm = window.setTimeout(lock, idleLimit);
    }
    function hide() {
      generation.current++;
      conceal();
    }
    function visibility() {
      if (document.hidden) hide();
    }
    function key(e: KeyboardEvent) {
      if (
        !locked &&
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.code === "KeyL" &&
        !e.isComposing
      ) {
        e.preventDefault();
        e.stopPropagation();
        lock();
      }
    }
    const events = ["keydown", "pointerdown", "wheel", "input", "touchstart"];
    for (const event of events)
      window.addEventListener(event, arm, { passive: true });
    window.addEventListener("keydown", key, true);
    window.addEventListener("pagehide", hide);
    window.addEventListener("timeisle-before-tray", hide);
    document.addEventListener("visibilitychange", visibility);
    if (document.hidden) hide();
    else arm();
    return () => {
      clearTimeout(alarm);
      for (const event of events) window.removeEventListener(event, arm);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("timeisle-before-tray", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [record, locked]);

  async function unlock(password: string) {
    if (!record) return;
    const ticket = generation.current;
    await verifyLock(record, password);
    const latest = await readLock();
    if (ticket !== generation.current || latest !== record || document.hidden) {
      void check();
      throw Error("窗口或应用锁已变化，请重新验证。");
    }
    reveal();
  }
  async function change(password: string, next: string | null) {
    const ticket = generation.current;
    if (record) await verifyLock(record, password);
    const fresh = next === null ? null : await makeLock(next);
    if (ticket !== generation.current || active.current)
      throw Error("已锁定，请重新设置。");
    await updateLock(record, fresh);
    generation.current++;
    setRecord(fresh);
    if (fresh) conceal();
    else reveal();
    if (channel.current) channel.current.postMessage("changed");
    else
      try {
        localStorage.setItem(profileKey(lockKey), String(Date.now()));
      } catch {
        /* No credentials in this hint. */
      }
  }
  return (
    <AccessContext.Provider value={{ enabled: !!record, locked, lock, change }}>
      {started && (
        <div className="access-content" inert={locked}>
          {children}
        </div>
      )}
      {locked && (
        <Unlock
          key={record ?? "failed"}
          cold={!started}
          unavailable={unavailable}
          unlock={unlock}
          recheck={() => void check()}
        />
      )}
    </AccessContext.Provider>
  );
}

export function LockSettings() {
  const { enabled, lock, locked, change } = useAccess();
  const [mode, select] = useState<"set" | "off" | null>(null);
  const [error, fail] = useState("");
  const [busy, working] = useState(false);
  useLayoutEffect(() => {
    if (locked) {
      select(null);
      fail("");
    }
  }, [locked]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !mode) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("old") ?? "");
    const next = String(data.get("next") ?? "");
    if (mode === "set" && next !== data.get("confirm")) {
      fail("两次输入的密码不一致。");
      return;
    }
    fail("");
    working(true);
    try {
      await change(password, mode === "off" ? null : next);
      form.reset();
      select(null);
    } catch (reason) {
      fail(reason instanceof Error ? reason.message : "设置未保存，请重试。");
    } finally {
      working(false);
    }
  }
  return (
    <section className="access-settings" aria-label="本机应用锁">
      <h3>
        <ShieldCheck aria-hidden="true" /> 应用锁 ·{" "}
        {enabled ? "已开启" : "未开启"}
      </h3>
      <small>
        开启后，重新打开、页面隐藏或 5 分钟无操作时需要密码。可按 Ctrl + Shift +
        L 立即锁定。计时与已开启的同步照常运行。
      </small>
      {!mode ? (
        <div>
          {enabled && (
            <button className="primary" onClick={lock}>
              立即锁定
            </button>
          )}
          <button
            className="soft"
            onClick={() => {
              fail("");
              select("set");
            }}
          >
            {enabled ? "更改应用锁密码" : "开启应用锁"}
          </button>
          {enabled && (
            <button
              onClick={() => {
                fail("");
                select("off");
              }}
            >
              关闭应用锁
            </button>
          )}
        </div>
      ) : (
        <form onSubmit={submit}>
          <p>
            只保护此浏览器或应用内的显示，不加密普通数据。密码不会同步，忘记后无法找回。请先妥善备份数据和密码。
          </p>
          {enabled && (
            <label>
              当前应用锁密码
              <input
                type="password"
                name="old"
                autoComplete="off"
                required
                maxLength={512}
              />
            </label>
          )}
          {mode === "set" && (
            <>
              <label>
                新应用锁密码
                <input
                  name="next"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={512}
                  placeholder="至少 8 个字符"
                />
              </label>
              <label>
                再次输入应用锁密码
                <input
                  name="confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={512}
                />
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div>
            <button className="primary" disabled={busy}>
              {busy
                ? "正在验证…"
                : mode === "off"
                  ? "确认关闭应用锁"
                  : "保存并锁定"}
            </button>
            <button type="button" disabled={busy} onClick={() => select(null)}>
              取消
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
