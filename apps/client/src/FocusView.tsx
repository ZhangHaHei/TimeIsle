import { useEffect, useState, useRef } from "react";
import {
  Maximize,
  Minimize,
  Play,
  Pause,
  Square,
  Timer as Watch,
  Coffee,
  Repeat2,
  SlidersHorizontal,
} from "lucide-react";
import {
  configureRound,
  modeLabels,
  roundDisplay,
  type FocusMode,
} from "./focus";
import type { Timer, Item } from "./model";
import "./focus.css";

// The page layout is also available in WebViews without the Fullscreen API.
export function useImmersive(active: boolean, modal: string) {
  const [full, setFull] = useState(false);
  const owned = useRef(false);
  function leave() {
    setFull(false);
    if (
      owned.current &&
      document.fullscreenElement === document.documentElement
    )
      void document.exitFullscreen().catch(() => {});
    owned.current = false;
  }
  function toggle() {
    if (full) return leave();
    setFull(true);
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      owned.current = true;
      void document.documentElement.requestFullscreen().catch(() => {
        owned.current = false;
      });
    }
  }
  useEffect(() => {
    if (!active && full) leave();
    function change() {
      if (!document.fullscreenElement && owned.current) leave();
    }
    function key(e: KeyboardEvent) {
      if (full && !modal && e.key === "Escape") leave();
    }
    document.addEventListener("fullscreenchange", change);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", change);
      window.removeEventListener("keydown", key);
    };
  }, [full, modal, active]);
  return { full: active && full, toggle };
}

export function FocusView({
  signalControl,
  timer,
  task,
  now,
  change,
  hold,
  end,
  full,
  toggle,
}: {
  signalControl: React.ReactNode;
  timer: Timer;
  task: Item;
  now: number;
  change: (t: Timer) => void;
  hold: () => void;
  end: () => void;
  full: boolean;
  toggle: () => void;
}) {
  const f = timer.focus;
  const [settings, open] = useState(false);
  const [mode, select] = useState<FocusMode>("open");
  const [minutes, limit] = useState("25"),
    [rest, relax] = useState("5"),
    [autoPause, setAutoPause] = useState(false),
    [error, fail] = useState("");
  const { label, display, total, status, restMs, finished, fraction } =
    roundDisplay(timer, now);
  function setup() {
    select(f?.mode ?? "open");
    limit(String(f?.minutes ?? 25));
    relax(String(f?.rest || 5));
    setAutoPause(f?.mode === "countdown" && !f.overtime);
    fail("");
    open(true);
  }
  const icon = restMs ? (
    <Coffee />
  ) : f?.mode === "pomodoro" ? (
    <Repeat2 />
  ) : (
    <Watch />
  );
  return (
    <>
      <div className="focus-nav">
        <button
          onClick={() => (settings ? open(false) : setup())}
          aria-expanded={settings}
        >
          <SlidersHorizontal />
          计时方式
        </button>
        <button onClick={toggle}>
          {full ? <Minimize /> : <Maximize />}
          {full ? "退出全屏" : "全屏专注"}
        </button>
      </div>
      {settings && (
        <form
          className="round-form"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              change(
                configureRound(
                  timer,
                  Date.now(),
                  mode,
                  Number(minutes),
                  Number(rest),
                  !autoPause,
                ),
              );
              open(false);
            } catch (err) {
              fail((err as Error).message);
            }
          }}
        >
          <div className="round-options">
            {(Object.keys(modeLabels) as FocusMode[]).map((m) => (
              <button
                type="button"
                key={m}
                className={mode === m ? "primary" : ""}
                aria-pressed={mode === m}
                onClick={() => {
                  select(m);
                  fail("");
                  limit(
                    String(
                      m === "countdown"
                        ? Math.min(1440, Math.max(1, Math.ceil(task.min || 15)))
                        : 25,
                    ),
                  );
                }}
              >
                {modeLabels[m]}
              </button>
            ))}
          </div>
          {mode !== "open" && (
            <div className="round-lengths">
              <label>
                专注分钟
                <input
                  type="number"
                  required
                  step={1}
                  min={1}
                  max={1440}
                  inputMode="numeric"
                  value={minutes}
                  onChange={(e) => limit(e.target.value)}
                />
              </label>
              {mode === "pomodoro" && (
                <label>
                  休息分钟
                  <input
                    type="number"
                    required
                    step={1}
                    min={1}
                    max={60}
                    inputMode="numeric"
                    value={rest}
                    onChange={(e) => relax(e.target.value)}
                  />
                </label>
              )}
            </div>
          )}
          {mode === "countdown" && (
            <label className="inline">
              <input
                type="checkbox"
                checked={autoPause}
                onChange={(e) => setAutoPause(e.target.checked)}
              />
              到点自动暂停
            </label>
          )}
          <small>
            {mode === "open"
              ? "按实际投入累计，保留原有时长。"
              : (timer.start ? "确认后从现在计时，" : "设置后点继续开始，") +
                "保留原有投入。" +
                (mode === "pomodoro"
                  ? "到点自动暂停，休息后手动开始下一轮。"
                  : autoPause
                    ? "到点自动暂停，等待时间不计入投入。"
                    : "到点后继续计入投入。")}
          </small>
          {mode !== "open" && signalControl}
          {error && <p role="alert">{error}</p>}
          <footer>
            <button type="button" onClick={() => open(false)}>
              取消
            </button>
            <button className="soft">应用设置</button>
          </footer>
        </form>
      )}
      <div className="focus-mode">
        {icon}
        {label}
      </div>
      <h1>{task.title}</h1>
      <div className="clock">{display}</div>
      {f && (
        <progress
          className="round-progress"
          value={fraction}
          max={1}
          aria-label={restMs ? "休息进度" : "本轮进度"}
        />
      )}
      <p>
        <span role="status">{status}</span>
        {f ? " · 累计投入 " + total : ""} · {task.dir || "未分类"}
        {task.min ? " · 预计 " + task.min + " 分钟" : ""}
      </p>
      {finished && (
        <small>
          {restMs
            ? "本轮已完成。休息不计时，也可以提前开始。"
            : "本轮已完成。可继续下一轮，或结束并保存本次投入。"}
        </small>
      )}
      <footer>
        <button className="primary" onClick={hold}>
          {finished ? (
            <>
              <Repeat2 />
              {restMs ? "提前开始下一轮" : "开始下一轮"}
            </>
          ) : timer.start ? (
            <>
              <Pause />
              暂停
            </>
          ) : (
            <>
              <Play />
              继续
            </>
          )}
        </button>
        <button className="soft" onClick={end}>
          <Square />
          结束
        </button>
      </footer>
    </>
  );
}
