import { useState } from "react";
import {
  Plus,
  Pause,
  Play,
  Check,
  ChevronLeft,
  ChevronRight,
  Pencil,
} from "lucide-react";
import { type Item, type Log, type HabitPlan, add } from "./model";
import {
  initialHabit,
  periods,
  metrics,
  units,
  habitProgress,
  logHabit,
  vacation,
  toggleVacation,
} from "./habits";
import "./habits.css";

type Props = {
  items: Item[];
  logs: Log[];
  today: string;
  save: (t: Item) => boolean | undefined;
  editor: (t: Item) => void;
  create: () => void;
};
function taskNames(items: Item[]) {
  const names = new Map<string, string>();
  for (const t of items) {
    if (t.kind !== "待办") continue;
    const id = t.series || t.id;
    if (!names.has(id) || (!t.skipped && !t.done)) names.set(id, t.title);
  }
  return names;
}
export function HabitFields({
  task,
  items,
  update,
}: {
  task: Item;
  items: Item[];
  update: (p: Partial<Item>) => void;
}) {
  const plan = task.habit ?? initialHabit;
  const names = taskNames(items);
  function change(patch: Partial<HabitPlan>) {
    const next = { ...plan, ...patch };
    if (next.metric === "days" && (patch.metric || patch.period))
      next.target = Math.min(
        next.target,
        { day: 1, week: 7, month: 31 }[next.period],
      );
    update({ habit: next });
  }
  return (
    <div className="habit-fields">
      <div className="grid">
        <label>
          目标周期
          <select
            value={plan.period}
            onChange={(e) =>
              change({ period: e.target.value as HabitPlan["period"] })
            }
          >
            {Object.entries(periods).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          衡量方式
          <select
            value={plan.metric}
            onChange={(e) => {
              const metric = e.target.value as HabitPlan["metric"];
              change({
                metric,
                unit: units[metric],
                task: metric === "quantity" ? "" : plan.task,
              });
            }}
          >
            {Object.entries(metrics).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          目标值（{plan.unit}）
          <input
            type="number"
            min="1"
            max={
              plan.metric === "days"
                ? { day: 1, week: 7, month: 31 }[plan.period]
                : 1000000
            }
            required
            value={plan.target || ""}
            onChange={(e) => change({ target: e.target.valueAsNumber })}
          />
        </label>
        {plan.metric === "quantity" ? (
          <label>
            计量单位
            <input
              maxLength={10}
              required
              value={plan.unit}
              onChange={(e) => change({ unit: e.target.value })}
            />
          </label>
        ) : (
          <label>
            关联待办
            <select
              value={plan.task}
              onChange={(e) => change({ task: e.target.value })}
            >
              <option value="">只用手记</option>
              {plan.task && !names.has(plan.task) && (
                <option value={plan.task}>已移除的待办</option>
              )}
              {[...names].map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <small>
        {plan.task
          ? "关联后按该待办及后续各期已保存的投入回算。每天取手记和关联记录的较大值。"
          : "按本地自然日、周一至周日或自然月统计，未达目标不结转。"}
      </small>
      {task.habit && (
        <small>切换衡量方式或单位会保留原手记，切回原设置可查看。</small>
      )}
    </div>
  );
}

function HabitCard({
  task,
  items,
  logs,
  today,
  save,
  editor,
}: Omit<Props, "create"> & { task: Item }) {
  const [selected, select] = useState("");
  const day = selected || today;
  const { plan, start, end, total, history, manual, automatic } = habitProgress(
    task,
    day,
    items,
    logs,
  );
  const { unit, metric, target, period } = plan;
  const paused = vacation(task);
  const show = (n: number) =>
    metric === "minutes" && n % 1 !== 0
      ? Math.floor(Math.round(n * 60) / 60) +
        " 分 " +
        (Math.round(n * 60) % 60) +
        " 秒"
      : n + " " + unit;
  const saveAmount = (value: number) => save(logHabit(task, day, value));
  const linked = plan.task && taskNames(items).get(plan.task);
  return (
    <section className="habit-card">
      <header>
        <button className="title" onClick={() => editor(task)}>
          <b>{task.title}</b>
          <small>
            {periods[period]} {target} {unit}
            {plan.task ? " · " + (linked || "关联待办已移除") : ""}
          </small>
        </button>
        <button
          title="编辑习惯"
          aria-label={"编辑 " + task.title}
          onClick={() => editor(task)}
        >
          <Pencil size={16} />
        </button>
        <button
          className="soft"
          onClick={() => save(toggleVacation(task, Date.now()))}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
          {paused ? "结束休假" : "休假"}
        </button>
      </header>
      <div className="habit-meter">
        <span>
          {paused ? "休假中" : total >= target ? "已达目标" : "本期进度"}
        </span>
        <b>
          {show(total)} / {show(target)}
        </b>
      </div>
      <progress
        value={Math.min(target, total)}
        max={target}
        aria-label={"目标进度 " + task.title}
      />
      <div className="habit-period">
        <button
          disabled={start <= "1000-02-01"}
          aria-label="上一期"
          onClick={() => select(add(start, -1))}
        >
          <ChevronLeft size={16} />
        </button>
        <small>
          {start}
          {end !== add(start, 1) ? " 至 " + add(end, -1) : ""}
        </small>
        <button
          disabled={end > today}
          aria-label="下一期"
          onClick={() => select(end)}
        >
          <ChevronRight size={16} />
        </button>
        {day !== today && <button onClick={() => select("")}>回今天</button>}
      </div>
      {paused ? (
        <p>休假期间不累计新实践，已有记录保留。</p>
      ) : (
        <>
          <div className="habit-record">
            <label>
              记录日期
              <input
                type="date"
                value={day}
                max={today}
                onChange={(e) => {
                  const s = e.target.value;
                  if (
                    /^\d{4}-\d\d-\d\d$/.test(s) &&
                    s <= today &&
                    s >= "1000-01-01"
                  )
                    select(s === today ? "" : s);
                }}
              />
            </label>
            {metric === "days" ? (
              <button
                className={manual ? "soft" : "primary"}
                onClick={() => saveAmount(manual ? 0 : 1)}
              >
                <Check size={16} />
                {manual ? "撤销打卡" : "打卡"}
              </button>
            ) : (
              <form
                key={day + metric + unit + manual}
                onSubmit={(e) => {
                  e.preventDefault();
                  saveAmount(
                    Number(new FormData(e.currentTarget).get("amount")),
                  );
                }}
              >
                <label>
                  当天累计（{unit}）
                  <input
                    type="number"
                    required
                    min="0"
                    max="1000000"
                    name="amount"
                    defaultValue={manual}
                  />
                </label>
                <button className="primary">记下</button>
              </form>
            )}
          </div>
          {plan.task && (
            <small>
              当天手记 {show(manual)} · 关联记录 {show(automatic)} · 计入{" "}
              {show(Math.max(manual, automatic))}
            </small>
          )}
          {metric !== "days" && <small>输入当天总量，填 0 可清除手记。</small>}
        </>
      )}
      <details>
        <summary>
          本期明细 · {history.length} 天
          {metric === "days" && task.checks?.length
            ? " · 累计手动打卡 " + new Set(task.checks).size + " 天"
            : ""}
        </summary>
        {!history.length && <small>本期还没有记录。</small>}
        {history.map((h) => (
          <button key={h.day} onClick={() => select(h.day)}>
            <span>{h.day}</span>
            <small>
              {h.auto ? "关联 " + show(h.auto) + " · " : ""}手记{" "}
              {show(h.manual)}
            </small>
            <b>{show(h.total)}</b>
          </button>
        ))}
      </details>
    </section>
  );
}
export function Habits(props: Props) {
  const habits = props.items.filter((t) => t.kind === "习惯");
  return (
    <div className="stack habit-list">
      <header>
        <small>共 {habits.length} 项 · 每个周期重新开始</small>
        <button className="primary" onClick={props.create}>
          <Plus />
          新增习惯
        </button>
      </header>
      {habits.map((t) => (
        <HabitCard {...props} key={t.id} task={t} />
      ))}
      {!habits.length && (
        <section className="empty">从一个想坚持的小动作开始。</section>
      )}
    </div>
  );
}
