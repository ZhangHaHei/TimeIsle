import { useState } from "react";
import { milestoneChange } from "./dayPlan";
import { Bell, Plus, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { date, type Item } from "./model";
import {
  cadenceLabels,
  monthlyRule,
  priorities,
  weekday,
  weekdayNames,
  ruleLabel,
  nextDate,
  cycleTimes,
  reminderLabel,
} from "./planning";
import "./recurrence.css";

type Props = { task: Item; update: (changes: Partial<Item>) => void };
export function Checklist({
  task,
  update,
  editing = false,
}: Props & { editing?: boolean }) {
  const label = task.kind === "项目" ? "里程碑" : "子任务";
  const steps = task.steps || [];
  const [text, write] = useState("");
  function append() {
    if (!text.trim()) return;
    update({ steps: [...steps, { text: text.trim(), done: false }] });
    write("");
  }
  if (!editing && !steps.length) return null;
  return (
    <div className="checklist">
      <b>
        {label} · {steps.filter((x) => x.done).length}/{steps.length}
      </b>
      {steps.map((s, i) => (
        <div
          className={
            "row" + (editing && task.kind === "项目" ? " milestone-edit" : "")
          }
          key={i}
        >
          <label className="inline">
            <input
              type="checkbox"
              aria-label={
                editing && task.kind === "项目"
                  ? "完成里程碑 " + s.text
                  : undefined
              }
              checked={s.done}
              onChange={() =>
                update({
                  steps: steps.map((x, j) =>
                    i === j ? { ...x, done: !x.done } : x,
                  ),
                })
              }
            />
            {editing && task.kind === "项目" ? null : (
              <span className={s.done ? "strike" : ""}>{s.text}</span>
            )}
          </label>
          {editing && task.kind === "项目" && (
            <>
              <input
                aria-label={"里程碑名称 " + (i + 1)}
                value={s.text}
                required
                pattern={".*\\S.*"}
                onChange={(e) =>
                  update({
                    steps: steps.map((step, j) =>
                      i === j ? { ...step, text: e.target.value } : step,
                    ),
                  })
                }
              />
              <button
                type="button"
                aria-label={"上移里程碑 " + s.text}
                disabled={i === 0}
                onClick={() => update({ steps: milestoneChange(steps, i, -1) })}
              >
                <ArrowUp />
              </button>
              <button
                type="button"
                aria-label={"下移里程碑 " + s.text}
                disabled={i === steps.length - 1}
                onClick={() => update({ steps: milestoneChange(steps, i, 1) })}
              >
                <ArrowDown />
              </button>
            </>
          )}
          {editing && (
            <button
              type="button"
              aria-label={"移除" + label + " " + s.text}
              onClick={() => update({ steps: steps.filter((_, j) => i !== j) })}
            >
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ))}
      {editing && (
        <div className="inline">
          <input
            name="newStep"
            placeholder={task.kind === "项目" ? "添加里程碑" : "添加下一步"}
            value={text}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                append();
              }
            }}
          />
          <button
            type="button"
            className="soft"
            aria-label={"添加" + label}
            onClick={append}
          >
            <Plus />
          </button>
        </div>
      )}
    </div>
  );
}

export function Planning({
  task,
  update,
  original,
  skip,
}: Props & {
  original?: Item;
  skip?: React.MouseEventHandler<HTMLButtonElement>;
}) {
  const next = nextDate(task, date());
  const days = task.weekdays ?? [];
  const base = original && cycleTimes(original);
  const canKeep =
    original?.cadence &&
    task.cadence === original.cadence &&
    !task.done &&
    original.intervalDays === task.intervalDays &&
    original.repeatEvery === task.repeatEvery &&
    String(original.weekdays) === String(task.weekdays);
  return (
    <>
      <div className="grid plan-fields">
        <label>
          截止日期
          <input
            type="date"
            value={task.due || ""}
            onChange={(e) => update({ due: e.target.value })}
          />
        </label>
        <label>
          优先级
          <select
            value={task.priority || 0}
            onChange={(e) =>
              update({ priority: +e.target.value as Item["priority"] })
            }
          >
            {priorities.map((label, i) => (
              <option key={label} value={i}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          重复方式
          <select
            value={task.repeat ? "practice" : task.cadence || ""}
            onChange={(e) => {
              const mode = e.target.value;
              update({
                repeat: mode === "practice",
                cadence:
                  mode in cadenceLabels ? (mode as Item["cadence"]) : undefined,
                monthDay: undefined,
                repeatEvery: undefined,
                cycleBase: undefined,
                intervalDays: mode === "interval" ? 2 : undefined,
                weekdays:
                  mode === "custom"
                    ? [weekday(task.date || date())]
                    : undefined,
                series: mode in cadenceLabels ? task.series : undefined,
              });
            }}
          >
            <option value="">一次性</option>
            <option value="practice">自由实践</option>
            {Object.entries(cadenceLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {window.TimeIsleAlerts ? "提醒时间" : "应用内提醒"}
          <input
            type="datetime-local"
            value={task.remind || ""}
            onChange={(e) =>
              update({
                acknowledged: false,
                snoozedUntil: undefined,
                remind: e.target.value.slice(0, 16),
              })
            }
          />
        </label>
      </div>
      {task.snoozedUntil && (
        <small>
          本次推迟至 {reminderLabel(task)}。修改提醒时间可取消推迟。
        </small>
      )}
      {task.cadence && !task.done && (
        <div className="cycle-panel">
          {(task.cadence === "custom" || monthlyRule(task.cadence)) && (
            <label>
              {task.cadence === "custom" ? "间隔周数" : "间隔月数"}
              <input
                type="number"
                min="1"
                max="365"
                step="1"
                required
                value={
                  Number.isNaN(task.repeatEvery) ? "" : (task.repeatEvery ?? 1)
                }
                onChange={(e) => {
                  const n = e.target.valueAsNumber;
                  update({
                    repeatEvery: n === 1 ? undefined : n,
                    cycleBase: undefined,
                  });
                }}
              />
            </label>
          )}
          {task.cadence === "weekly" && (
            <small>隔周或一周多次，请选「自选星期」。</small>
          )}
          {task.cadence === "custom" && (
            <>
              <div
                className="weekday-choices"
                role="group"
                aria-label="选择重复星期"
              >
                {weekdayNames.map((label, index) => {
                  const n = index + 1,
                    chosen = days.includes(n);
                  return (
                    <button
                      type="button"
                      key={n}
                      aria-label={"周" + label}
                      aria-pressed={chosen}
                      onClick={() =>
                        update({
                          weekdays: chosen
                            ? days.filter((x) => x !== n)
                            : [...days, n].sort(),
                          cycleBase: undefined,
                        })
                      }
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {!days.length && <small role="alert">请至少选择一天。</small>}
              <small>
                以计划日期所在周为第一周，周一开始。间隔填 2 即隔周重复。
              </small>
            </>
          )}
          {task.cadence === "interval" && (
            <label>
              间隔天数
              <input
                type="number"
                min="1"
                max="365"
                step="1"
                required
                value={task.intervalDays || ""}
                onChange={(e) =>
                  update({
                    intervalDays: e.target.valueAsNumber,
                    cycleBase: undefined,
                  })
                }
              />
            </label>
          )}
          {task.cadence === "lastWeekday" && (
            <small>取当月最后一个周一至周五，不考虑节假日和调休。</small>
          )}
          {task.cadence === "weekdays" && (
            <small>按周一至周五重复，不考虑节假日和调休。</small>
          )}
          {canKeep && base && (
            <label className="cycle-once">
              <input
                type="checkbox"
                checked={!!task.cycleBase}
                onChange={(e) =>
                  update({
                    cycleBase: e.target.checked ? base : undefined,
                    monthDay: e.target.checked ? original.monthDay : undefined,
                  })
                }
              />
              仅本次调整计划、截止和提醒
            </label>
          )}
          {next ? (
            <>
              <strong>
                {ruleLabel(task)} · 下期 {next}
              </strong>
              <small>
                {task.cycleBase
                  ? "后续沿用原计划 " + task.cycleBase.date + " 的节奏。"
                  : "本次以计划日期为准，完成后只生成下一期，不补欠。"}
              </small>
            </>
          ) : (
            <small>请补全重复方式和计划日期。</small>
          )}
          {original?.cadence && next && skip && (
            <details className="cycle-skip">
              <summary>跳过本次</summary>
              <p>保留本期附件和投入记录，不计入完成，下期安排在 {next}。</p>
              <button type="button" className="soft" onClick={skip}>
                确认跳过本次
              </button>
            </details>
          )}
        </div>
      )}
      {task.remind && (
        <small>
          {window.TimeIsleAlerts
            ? "按本机时间提醒，可在设置中开启系统通知。"
            : "按本机时间提醒，应用关闭时会在下次打开后显示。"}
        </small>
      )}
      <Checklist task={task} update={update} editing />
    </>
  );
}

export function Reminder({
  items,
  edit,
  clear,
  later,
}: {
  items: Item[];
  edit: (t: Item) => void;
  clear: (t: Item) => void;
  later: (t: Item, minutes: number) => void;
}) {
  const first = items[0];
  const [choosing, pick] = useState("");
  return first ? (
    <div className="notice task-reminder" role="status">
      <Bell />
      <button className="title" onClick={() => edit(first)}>
        <small>
          {items.length} 条提醒 · {reminderLabel(first)}
        </small>
        {first.title}
      </button>
      <button
        aria-expanded={choosing === first.id}
        onClick={() => pick(choosing === first.id ? "" : first.id)}
      >
        稍后提醒
      </button>
      <button onClick={() => clear(first)}>知道了</button>
      {choosing === first.id && (
        <div className="inline reminder-options">
          {[10, 30, 60].map((n) => (
            <button
              key={n}
              onClick={() => {
                pick("");
                later(first, n);
              }}
            >
              {n === 60 ? "1 小时后" : n + " 分钟后"}
            </button>
          ))}
          <button onClick={() => pick("")}>取消</button>
        </div>
      )}
    </div>
  ) : null;
}
