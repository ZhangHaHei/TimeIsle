import { profileKey } from "./localProfiles";
import { useEffect, useRef, useState } from "react";
import { type Timer } from "./model";
import { dueSignal, signalPlan } from "./focusSignals";

const storageKey = "timeisle.focusSignals.v1";
const privacyKey = "timeisle.notificationPrivacy.v1";
function hideDetails() {
  try {
    return localStorage.getItem(profileKey(privacyKey)) === "on";
  } catch {
    return true;
  }
}
let notification: Notification | null = null;

// Only close the notification created by this document.
export function closeFocusNotification() {
  const active = notification;
  notification = null;
  try {
    active?.close();
  } catch {
    // A revoked permission or unavailable desktop bridge must not block sign-out.
  }
}

let audio: AudioContext | undefined;
function prepare() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
  } catch {
    /* Visual feedback is always available. */
  }
}
function beep() {
  if (!audio || audio.state !== "running") return;
  const osc = audio.createOscillator(),
    gain = audio.createGain(),
    now = audio.currentTime;
  osc.frequency.value = 760;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(0.09, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
  osc.connect(gain).connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.56);
}
export function useFocusSignals(
  timer: Timer | null,
  now: number,
  toast: (s: string) => void,
) {
  const native = !!window.TimeIsleAlerts;
  const [enabled, set] = useState(() => {
    try {
      const v = localStorage.getItem(profileKey(storageKey));
      return v === null ? native : v === "on";
    } catch {
      return native;
    }
  });
  const [permission, update] = useState(() =>
    !native && "Notification" in window ? Notification.permission : null,
  );
  const previous = useRef<{ end: number; rest: number; now: number } | null>(
    null,
  );
  const last = useRef(0);
  const [hidden, setHidden] = useState(hideDetails);
  useEffect(() => {
    if (native) return;
    function onChange(event: StorageEvent) {
      if (
        event.key === null ||
        (event.key === profileKey(storageKey) && event.newValue !== "on")
      ) {
        // A shared browser was cleared or another tab disabled these signals.
        closeFocusNotification();
        set(false);
      }
      if (event.key !== profileKey(privacyKey)) return;
      closeFocusNotification();
      setHidden(hideDetails());
    }
    window.addEventListener("storage", onChange);
    window.addEventListener("pagehide", closeFocusNotification);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener("pagehide", closeFocusNotification);
      closeFocusNotification();
    };
  }, [native]);
  useEffect(() => {
    if (native || !enabled) return;
    window.addEventListener("pointerdown", prepare);
    window.addEventListener("keydown", prepare);
    return () => {
      window.removeEventListener("pointerdown", prepare);
      window.removeEventListener("keydown", prepare);
    };
  }, [enabled, native]);
  const { end, rest, overtime } = signalPlan(timer);
  useEffect(() => {
    closeFocusNotification();
    previous.current = null;
  }, [end, rest, enabled]);
  useEffect(() => {
    if (!enabled || !end) return;
    const before = previous.current;
    previous.current = { end, rest, now };
    if (!before) return;
    const event = dueSignal({ end, rest, overtime }, before.now, now);
    if (!event || event.at === last.current) return;
    last.current = event.at;
    toast(event.text);
    if (native) return;
    beep();
    navigator.vibrate?.([220, 120, 220]);
    if (
      document.hidden &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        closeFocusNotification();
        notification = new Notification("时光屿", {
          body: hidden || hideDetails() ? "打开应用查看提醒" : event.text,
          tag: "timeisle-focus",
          silent: true,
        });
      } catch {
        /* Not all webviews implement desktop notifications. */
      }
    }
  }, [now, end, rest, overtime, enabled, native, hidden, toast]);
  function changePrivacy(value: boolean) {
    closeFocusNotification();
    try {
      localStorage.setItem(profileKey(privacyKey), value ? "on" : "off");
      setHidden(value);
    } catch {
      setHidden(true);
      toast("本次隐藏通知详情，未能保存设置");
    }
  }
  function change(value: boolean) {
    set(value);
    if (value && !native) prepare();
    try {
      localStorage.setItem(profileKey(storageKey), value ? "on" : "off");
    } catch {
      toast("设置仅本次有效");
    }
  }
  return {
    enabled,
    control: (
      <div className="focus-signal">
        <label className="inline">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => change(e.target.checked)}
          />
          专注与休息到点提醒
        </label>
        {enabled && (
          <small>
            {native
              ? "请在设置开启系统通知。响铃与振动由「专注到点」通知类别控制。"
              : "仅本机生效。保持应用打开，浏览器可能限制后台提示音或通知。"}
          </small>
        )}
        {!native && permission !== null && (
          <>
            <label className="inline">
              <input
                type="checkbox"
                checked={hidden}
                onChange={(event) => changePrivacy(event.target.checked)}
              />
              隐藏通知详情
            </label>
            <small>
              仅本机。开启后，后台通知只提示「打开应用查看提醒」，应用内仍显示专注与休息状态。
            </small>
          </>
        )}
        {enabled && !native && (
          <div className="inline">
            <button
              type="button"
              onClick={() => {
                prepare();
                setTimeout(beep, 120);
              }}
            >
              试听提示音
            </button>
            {permission === "default" && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    update(await Notification.requestPermission());
                  } catch {
                    toast("当前环境不支持桌面通知");
                  }
                }}
              >
                允许后台通知
              </button>
            )}
            {permission === "denied" && <small>浏览器已阻止系统通知</small>}
          </div>
        )}
      </div>
    ),
  };
}
