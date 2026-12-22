import { useRef, useState, type ReactNode } from "react";
import { Star, CalendarCheck, CalendarClock, Bell, Plus } from "lucide-react";
import { add, type Item } from "./model";
import { dayPlan, focusLimit, reschedule } from "./dayPlan";

type Props = {
  plan: ReturnType<typeof dayPlan>;
  today: string;
  blocked: Set<string>;
  list: (items: Item[], extra?: (t: Item) => ReactNode) => ReactNode;
  create: () => void;
  save: (item: Item) => void;
};
export function Today({ plan, today, blocked, list, create, save }: Props) {
  const {
    daily,
    focus,
    overflow,
    planned,
    completed,
    stale,
    due,
    overdue,
    backlog,
  } = plan;
  const deadlines = useRef<HTMLElement>(null);
  const pending = useRef<HTMLElement>(null);
  function jump(target: HTMLElement | null) {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }
  const [confirm, setConfirm] = useState("");
  const [query, setQuery] = useState("");
  const finished = daily.filter((t) => t.done).length;
  function star(t: Item) {
    const full = !t.focused && focus.length >= focusLimit;
    if (!t.focused && blocked.has(t.project)) return null;
    return (
      <button
        className="day-star"
        aria-pressed={!!t.focused}
        disabled={full}
        aria-label={(t.focused ? "取消重点 " : "设为重点 ") + t.title}
        title={
          full ? "最多选三件，先取消一件" : t.focused ? "取消重点" : "设为重点"
        }
        onClick={() => save({ ...t, focused: !t.focused })}
      >
        <Star fill={t.focused ? "currentColor" : "none"} />
      </button>
    );
  }
  function move(t: Item, day: string) {
    setConfirm("");
    save(reschedule(t, day));
  }
  const arrange = (t: Item) => (
    <button className="soft" onClick={() => move(t, today)}>
      排到今天
    </button>
  );
  const matches = backlog.filter((t) =>
    (t.title + " " + t.dir).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="stack planner">
      <header>
        <div>
          <small>
            {today} · 已完成 {finished} / {daily.length}
          </small>
          <h2>{daily.length ? "今天的安排" : "留点时间给自己"}</h2>
        </div>
        <button className="primary" onClick={create}>
          <Plus />
          新增待办
        </button>
      </header>
      {(due.length > 0 || overdue.length > 0 || stale.length > 0) && (
        <div className="day-jumps">
          {overdue.length > 0 && (
            <button onClick={() => jump(deadlines.current)}>
              已逾期 {overdue.length}
            </button>
          )}
          {due.length > 0 && (
            <button onClick={() => jump(deadlines.current)}>
              今天截止 {due.length}
            </button>
          )}
          {stale.length > 0 && (
            <button onClick={() => jump(pending.current)}>
              待重排 {stale.length}
            </button>
          )}
        </div>
      )}
      <div className="day-columns">
        <div className="stack">
          <section className="focus-panel">
            <header>
              <h2>
                <Star />
                今日重点
              </h2>
              <b>
                {focus.length} / {focusLimit}
              </b>
            </header>
            {focus.length ? (
              list(focus, star)
            ) : (
              <p>点计划旁的星标，选出最想推进的 1–3 件事。</p>
            )}
            {focus.length === focusLimit && (
              <small>已选满三件，取消星标后可以换一件。</small>
            )}
            {overflow.length > 0 && (
              <div role="status">
                合并后多出的星标请取消。{list(overflow, star)}
              </div>
            )}
          </section>
          <section>
            <h2>
              <CalendarCheck />
              其他计划 · {planned.length}
            </h2>
            {planned.length ? list(planned, star) : <p>没有其他安排。</p>}
            {completed.length > 0 && (
              <details>
                <summary>已完成的其他计划 · {completed.length}</summary>
                {list(completed)}
              </details>
            )}
            <details>
              <summary>从未排期待办中选择 · {backlog.length}</summary>
              {backlog.length > 0 && (
                <input
                  type="search"
                  aria-label="搜索未排期待办"
                  placeholder="搜索标题或方向"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {list(matches, arrange)}
            </details>
          </section>
        </div>
        <div className="stack">
          <section className="deadlines" ref={deadlines} tabIndex={-1}>
            <h2>
              <Bell />
              截止提醒
            </h2>
            {!overdue.length && !due.length && (
              <p>没有逾期或今天到期的待办。</p>
            )}
            {overdue.length > 0 && (
              <>
                <b>已逾期 · {overdue.length}</b>
                {list(overdue, (t) => (!t.date ? arrange(t) : null))}
              </>
            )}
            {due.length > 0 && (
              <>
                <b>今天截止 · {due.length}</b>
                {list(due, (t) => (!t.date ? arrange(t) : null))}
              </>
            )}
          </section>
          <section ref={pending} tabIndex={-1}>
            <h2>
              <CalendarClock />
              待重排 · {stale.length}
            </h2>
            {!stale.length && <p>没有遗留计划。</p>}
            {stale.map((t) => (
              <div className="stale-entry" key={t.id}>
                {list([t])}
                {confirm === t.id ? (
                  <div className="inline">
                    <small>
                      移出计划将同时停止周期重复，保留截止日和提醒。
                    </small>
                    <button onClick={() => setConfirm("")}>取消</button>
                    <button className="soft" onClick={() => move(t, "")}>
                      确认停止并移出
                    </button>
                  </div>
                ) : (
                  <div className="inline">
                    {arrange(t)}
                    <button onClick={() => move(t, add(today, 1))}>明天</button>
                    <button
                      onClick={() =>
                        t.cadence ? setConfirm(t.id) : move(t, "")
                      }
                    >
                      移出计划
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}
