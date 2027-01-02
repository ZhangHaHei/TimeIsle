import { useMemo, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, CalendarClock, Plus } from "lucide-react";
import { type Item, type Log, date, duration, add } from "./model";
import { calendarDays, stepCalendar, type CalendarView } from "./calendar";
import {
  weekdayNames,
  ruleLabel,
  weekday,
  reminderLabel,
  pendingReminder,
} from "./planning";
import { reschedule } from "./dayPlan";
import { PracticeDetails } from "./PracticeViews";
import "./calendar.css";

type Props = {
  day: string;
  today: string;
  pick: (s: string) => void;
  items: Item[];
  logs: Log[];
  save: (t: Item) => boolean | undefined;
  create: () => void;
  edit: (l: Log) => void;
  list: (items: Item[], extra?: (t: Item) => ReactNode) => ReactNode;
};
export function PlanCalendar({
  day,
  today,
  pick,
  items,
  logs,
  save,
  create,
  list,
  edit,
}: Props) {
  const [view, mode] = useState<CalendarView>("月");
  const [layer, select] = useState("对照");
  const [drag, grab] = useState<Item | null>(null);
  const [target, hover] = useState("");
  const [proposal, propose] = useState<{ task: Item; day: string } | null>(
    null,
  );
  const board = useMemo(
    () => calendarDays(day, view, items, logs, today),
    [day, view, items, logs, today],
  );
  const { current, cells } = board;
  const plans = layer !== "实际",
    actual = layer !== "计划";
  const heading =
    view === "月"
      ? day.slice(0, 7)
      : view === "周"
        ? cells[0].key + " 至 " + cells[6].key.slice(5)
        : day + " 周" + weekdayNames[weekday(day) - 1];
  const max = Math.max(1, ...cells.map((c) => c.seconds));
  function move(task: Item, to: string) {
    if (!to || task.done || task.skipped) return;
    propose({ task, day: to });
  }
  const stale = !!proposal && !items.includes(proposal.task);
  const unit = view === "月" ? "个月" : view === "日" ? "天" : "周";
  const step = (n: number) => pick(stepCalendar(day, view, n));
  return (
    <div className="stack time-calendar">
      <section>
        <header className="cal-bar">
          <div className="cal-switch" role="group" aria-label="时间范围">
            {(["日", "周", "月"] as const).map((x) => (
              <button
                key={x}
                aria-label={x + "视图"}
                aria-pressed={view === x}
                onClick={() => mode(x)}
              >
                {x}
              </button>
            ))}
          </div>
          <div className="cal-switch" role="group" aria-label="显示内容">
            {["对照", "计划", "实际"].map((x) => (
              <button
                key={x}
                aria-pressed={layer === x}
                onClick={() => select(x)}
              >
                {x}
              </button>
            ))}
          </div>
        </header>
        <div className="cal-dates">
          <button
            aria-label={"上" + unit}
            title={"上" + unit}
            onClick={() => step(-1)}
          >
            <ChevronLeft />
          </button>
          <b aria-live="polite">{heading}</b>
          <button
            aria-label={"下" + unit}
            title={"下" + unit}
            onClick={() => step(1)}
          >
            <ChevronRight />
          </button>
          <button className="soft" onClick={() => pick(today)}>
            回今天
          </button>
        </div>
        <div className="cal-totals">
          {plans && (
            <span>
              计划 <b>{board.planCount} 项</b>
              {board.planned > 0 ? " · 预计 " + board.planned + " 分钟" : ""}
            </span>
          )}
          {actual && (
            <span>
              实际投入{" "}
              <b>{board.actual ? duration(board.actual) : "暂无记录"}</b>
            </span>
          )}
        </div>
        {view !== "日" && (
          <>
            <div className="calendar calendar-grid" data-view={view}>
              {weekdayNames.map((x) => (
                <small key={x}>{x}</small>
              ))}
              {cells.map((c) => (
                <button
                  key={c.key}
                  aria-pressed={c.key === day}
                  aria-current={c.key === today ? "date" : undefined}
                  aria-label={
                    c.key +
                    (plans ? " 计划 " + c.plans.length + " 项" : "") +
                    (actual ? " 实际 " + duration(c.seconds) : "") +
                    (plans && c.previews.length
                      ? " 周期预览 " + c.previews.length + " 项"
                      : "")
                  }
                  className={[
                    c.outside ? "faint" : "",
                    c.key === day ? "selected" : "",
                    target === c.key ? "drop-target" : "",
                  ].join(" ")}
                  onClick={() => pick(c.key)}
                  onDragOver={(e) => {
                    if (drag) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      hover(c.key);
                    }
                  }}
                  onDragLeave={() => hover("")}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (drag && drag.date !== c.key) move(drag, c.key);
                    grab(null);
                    hover("");
                  }}
                >
                  <b>{Number(c.key.slice(-2))}</b>
                  {plans && (
                    <span className="date-marks">
                      {c.plans.length > 0 && <i className="plan-dot" />}
                      {c.previews.length > 0 && <i className="preview-dot" />}
                      {c.due.length > 0 && <i className="due-dot" />}
                      {c.reminders.length > 0 && <i className="remind-dot" />}
                    </span>
                  )}
                  {view === "周" && plans && (
                    <span>{c.plans.length ? c.plans.length + " 项" : "—"}</span>
                  )}
                  {view === "周" && actual && (
                    <span>
                      {c.seconds
                        ? c.seconds < 60
                          ? c.seconds + "秒"
                          : Math.floor(c.seconds / 60) + "分"
                        : "—"}
                    </span>
                  )}
                  {actual && c.seconds > 0 && (
                    <span
                      className="actual-line"
                      style={{
                        width: Math.max(9, (c.seconds / max) * 85) + "%",
                      }}
                    />
                  )}
                </button>
              ))}
            </div>
            <small className="cal-key">
              {plans && "绿点计划 · 橙点截止 · 蓝点提醒"}
              {plans &&
                cells.some((c) => c.previews.length) &&
                " · 空心点周期预览"}
              {plans && actual && " · "}
              {actual && "横条表示实际投入"}
            </small>
          </>
        )}
      </section>
      {proposal && (
        <section className="cal-move" role="region" aria-label="调整计划">
          <header>
            <h2>调整计划</h2>
            <button onClick={() => propose(null)}>取消</button>
          </header>
          <b>{proposal.task.title}</b>
          <label>
            新计划日期
            <input
              type="date"
              value={proposal.day}
              onChange={(e) => propose({ ...proposal, day: e.target.value })}
            />
          </label>
          <small>
            原计划 {proposal.task.date || "未安排"}
            。仅移动本次计划，截止、提醒和已有投入保持不变。
          </small>
          {proposal.task.due && proposal.day > proposal.task.due && (
            <p>新计划晚于截止日 {proposal.task.due}。</p>
          )}
          {pendingReminder(proposal.task) && (
            <p>提醒仍在 {reminderLabel(proposal.task)}。</p>
          )}
          {stale && <p role="alert">待办已更新，请取消后重新选择。</p>}
          <footer>
            <button
              className="primary"
              disabled={
                stale ||
                proposal.task.date === proposal.day ||
                !/^\d{4}-\d{2}-\d{2}$/.test(proposal.day) ||
                date(+new Date(proposal.day + "T12:00:00")) !== proposal.day
              }
              onClick={() => {
                if (save(reschedule(proposal.task, proposal.day))) {
                  pick(proposal.day);
                  propose(null);
                }
              }}
            >
              确认调整
            </button>
          </footer>
        </section>
      )}
      {plans && (
        <section className="cal-plans">
          <header>
            <h2>{day} · 计划</h2>
            <button className="primary" onClick={create}>
              <Plus />
              添加待办
            </button>
          </header>
          {current.clashes.length > 0 && (
            <p role="status">多条待办同时提醒 · {current.clashes.join("、")}</p>
          )}
          {current.matches.length > 0 ? (
            <>
              <small>点日历图标改期，也可以把图标拖到其他日期。</small>
              {list(
                current.matches,
                (t) =>
                  !t.done && (
                    <button
                      className="move-date"
                      title="拖动或点击改期"
                      aria-label={"改期 " + t.title}
                      draggable
                      onDragStart={(e) => {
                        grab(t);
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData(
                          "application/x-timeisle-task",
                          t.id,
                        );
                      }}
                      onDragEnd={() => {
                        grab(null);
                        hover("");
                      }}
                      onClick={() =>
                        move(t, t.date === day ? add(day, 1) : day)
                      }
                    >
                      <CalendarClock size={18} />
                    </button>
                  ),
              )}
            </>
          ) : !current.previews.length ? (
            <p className="empty">这一天留白，按需安排。</p>
          ) : null}
          {current.previews.length > 0 && (
            <section aria-label="周期预览" className="cal-previews">
              <h3>周期预览</h3>
              <small>
                完成或跳过本期后才会生成下一期。预览不计入计划，也不会提醒。
              </small>
              {current.previews.map((t) => (
                <div key={t.id}>
                  <b>{t.title}</b>
                  <small>
                    {ruleLabel(t)} · 本期 {t.date}
                  </small>
                </div>
              ))}
            </section>
          )}
        </section>
      )}
      {actual && (
        <div className="cal-actual">
          <div>
            <b>{day} · 实际</b>
            <strong>{duration(current.seconds)}</strong>
          </div>
          <PracticeDetails rows={current.rows} edit={edit} />
        </div>
      )}
    </div>
  );
}
