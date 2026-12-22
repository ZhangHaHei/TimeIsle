import { useState } from "react";
import { Bell, Plus, Trash2 } from "lucide-react";
import { type Item } from "./model";
import { cadenceLabels, priorities } from "./planning";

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
        <div className="row" key={i}>
          <label className="inline">
            <input
              type="checkbox"
              checked={s.done}
              onChange={() =>
                update({
                  steps: steps.map((x, j) =>
                    i === j ? { ...x, done: !x.done } : x,
                  ),
                })
              }
            />
            <span className={s.done ? "strike" : ""}>{s.text}</span>
          </label>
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

export function Planning({ task, update }: Props) {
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
                remind: e.target.value.slice(0, 16),
              })
            }
          />
        </label>
      </div>
      {task.cadence && (
        <small>以计划日期为起点，完成后创建下一期，跳过错过的日期。</small>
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
}: {
  items: Item[];
  edit: (t: Item) => void;
  clear: (t: Item) => void;
}) {
  const first = items[0];
  return first ? (
    <div className="notice" role="status">
      <Bell />
      <button className="title" onClick={() => edit(first)}>
        <small>
          {items.length} 条提醒 · {first.remind?.replace("T", " ")}
        </small>
        {first.title}
      </button>
      <button onClick={() => clear(first)}>知道了</button>
    </div>
  ) : null;
}
