import { profileKey } from "./localProfiles";
import { useEffect, useState } from "react";
import { Compass, Lightbulb, MapPin, RefreshCw } from "lucide-react";
import { type Item } from "./model";
import { fold } from "./tags";
import {
  defaults,
  discoverable,
  initialVisits,
  missingField,
  modes,
  revisit,
  validPresets,
  validVisits,
  type Preset,
  type Scene,
  type Visits,
} from "./moment";
import "./moment.css";

type Toast = (text: string) => void;
function usePreference<T>(
  preference: string,
  fallback: T,
  valid: (v: unknown) => v is T,
  toast: Toast,
) {
  const key = profileKey(preference);
  function read() {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null");
      if (valid(v)) return v;
    } catch {
      /* Device preferences must not block opening a workspace. */
    }
    return fallback;
  }
  const [value, set] = useState<T>(read);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) set(read());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  function save(next: T) {
    if (!valid(next)) return;
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      toast("无法写入本机偏好，本次更改仅在当前页面有效");
    }
  }
  return [value, save] as const;
}

export function useVisits(toast: Toast) {
  return usePreference("timeisle.visits.v1", initialVisits, validVisits, toast);
}

export function Revisit({
  ideas,
  visits,
  save,
  today,
  open,
  browse,
  create,
}: {
  ideas: Item[];
  visits: Visits;
  save: (v: Visits) => void;
  today: string;
  open: (i: Item) => void;
  browse: () => void;
  create: () => void;
}) {
  const current = revisit(ideas, visits, today);
  useEffect(() => {
    if (current !== visits) save(current);
  }, [current, visits]);
  const eligible = discoverable(ideas, current, today).filter(
    (i) => i.created < today,
  );
  const idea = eligible.find((i) => i.id === current.shown.at(-1));
  const canChange =
    current.shown.length < 3 &&
    eligible.some((i) => !current.shown.includes(i.id));
  return (
    <section className="idea">
      <header>
        <h2>
          <Lightbulb />
          灵感漫游
        </h2>
        {!current.off && idea && canChange && (
          <button
            aria-label="换条灵感"
            onClick={() => save(revisit(ideas, current, today, "next"))}
          >
            <RefreshCw size={17} />
          </button>
        )}
        <button onClick={browse}>浏览全部</button>
      </header>
      {current.off ? (
        <button onClick={() => save({ ...current, off: false })}>
          开启每日漫游
        </button>
      ) : (
        <>
          {idea ? (
            <>
              <button className="title" onClick={() => open(idea)}>
                <b>{idea.title}</b>
                <span>{idea.note}</span>
                <small>
                  {idea.created} 收藏 · 今天第 {current.shown.length} 条
                </small>
              </button>
              <div className="inline">
                <button
                  onClick={() => save(revisit(ideas, current, today, "later"))}
                >
                  明天再看
                </button>
                <button
                  onClick={() => save(revisit(ideas, current, today, "hide"))}
                >
                  不再推荐
                </button>
              </div>
            </>
          ) : (
            <p>
              {current.shown.length >= 3
                ? "今天的三条已经看完了。"
                : "今天没有可回访的旧灵感。"}
            </p>
          )}
          {!ideas.length && <button onClick={create}>添加灵感</button>}
          <details>
            <summary>漫游设置</summary>
            <small>
              本机每天最多展示三条以前收藏的灵感。隐藏或延后不影响原文，也不会限制主动浏览。
            </small>
            <div className="inline">
              <button onClick={() => save({ ...current, off: true })}>
                关闭每日漫游
              </button>
              {current.hidden.length > 0 && (
                <button onClick={() => save({ ...current, hidden: [] })}>
                  恢复已隐藏的灵感（{current.hidden.length}）
                </button>
              )}
            </div>
          </details>
        </>
      )}
    </section>
  );
}

export function SceneControls({
  scene,
  places,
  dirs,
  pools,
  change,
  invalid,
  toast,
}: {
  scene: Scene;
  places: string[];
  dirs: string[];
  pools: string[];
  change: (scene: Scene, preset?: boolean) => void;
  invalid: boolean;
  toast: Toast;
}) {
  const [saved, save] = usePreference<Preset[]>(
    "timeisle.scenes.v1",
    [],
    validPresets,
    toast,
  );
  const [name, setName] = useState("");
  const current = saved.find((p) => fold(p.name) === fold(name.trim()));
  const missing = missingField(scene, pools, dirs);
  function apply(p: Preset) {
    const problem = missingField(p, pools, dirs);
    setName(p.name);
    if (problem) {
      toast(problem + "，请调整后更新场景");
      return;
    }
    const { name, ...conditions } = p;
    change(conditions, true);
    toast("已套用「" + name + "」");
  }
  return (
    <>
      <div className="fields moment-style">
        <label>
          <Compass />
          <select
            aria-label="推荐方式"
            value={scene.mode}
            onChange={(e) =>
              change({ ...scene, mode: e.target.value as Scene["mode"] })
            }
          >
            {modes.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        {scene.mode === "灵感探索" ? (
          <button
            className="soft"
            onClick={() => change({ ...scene, mode: defaults.mode })}
          >
            回到任务
          </button>
        ) : (
          <label>
            <MapPin />
            <select
              aria-label="当前地点"
              value={scene.place}
              onChange={(e) => change({ ...scene, place: e.target.value })}
            >
              <option value="">地点不限</option>
              {Array.from(
                new Set([...places, scene.place].filter(Boolean)),
              ).map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {scene.mode === "灵感探索" ? (
        <small>
          主动探索不限次数。仅浏览灵感，不使用任务条件，不自动生成待办。
        </small>
      ) : (
        <>
          {!!saved.length && (
            <div className="scene-pills">
              {saved.map((p) => (
                <button
                  key={p.name}
                  onClick={() => apply(p)}
                  title={missingField(p, pools, dirs) || "套用场景"}
                >
                  {p.name}
                  {missingField(p, pools, dirs) ? " · 待调整" : ""}
                </button>
              ))}
            </div>
          )}
          <details className="scene-tools">
            <summary>
              {scene.dir
                ? "方向 · " + scene.dir + "　管理场景"
                : "选择方向与保存场景"}
            </summary>
            <label>
              限定方向
              <select
                aria-label="抽取方向"
                value={scene.dir}
                onChange={(e) => change({ ...scene, dir: e.target.value })}
              >
                <option value="">全部方向</option>
                {scene.dir && !dirs.includes(scene.dir) && (
                  <option disabled value={scene.dir}>
                    {scene.dir}（已移除）
                  </option>
                )}
                {dirs.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </label>
            <small>
              保存本机的时长、方向、任务池、精力、设备、地点和推荐方式。任务没有地点标签时，任何地点都可做。
            </small>
            <div className="scene-edit">
              <input
                aria-label="场景名称"
                placeholder="例如，下班路上"
                maxLength={30}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                className="soft"
                disabled={!name.trim() || invalid || !!missing}
                onClick={() => {
                  const next = { ...scene, name: name.trim() };
                  save(
                    current
                      ? saved.map((p) => (p === current ? next : p))
                      : [...saved, next],
                  );
                  setName("");
                }}
              >
                {current ? "更新场景" : "保存场景"}
              </button>
              {current && (
                <button
                  onClick={() => {
                    save(saved.filter((p) => p !== current));
                    setName("");
                  }}
                >
                  删除场景
                </button>
              )}
            </div>
            {current && (
              <small>
                将更新或删除「{current.name}
                」。删除场景会保留任务和当前筛选条件。
              </small>
            )}
          </details>
          {missing && <p role="alert">{missing}，请重新选择条件。</p>}
        </>
      )}
    </>
  );
}
