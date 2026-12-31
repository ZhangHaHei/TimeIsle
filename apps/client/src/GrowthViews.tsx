import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  Flag,
  NotebookPen,
  BookLock,
  CalendarRange,
} from "lucide-react";
import {
  date,
  add,
  duration,
  uid,
  type Growth,
  type Item,
  type Log,
  type Snapshot,
  type Outcome,
} from "./model";
import {
  dailyBreakdown,
  distribution,
  monthProgress,
  periodWindow,
  WEEK,
  MONTH,
} from "./growth";
import { report } from "./practice";
import { PracticeDetails } from "./PracticeViews";
import { achievements, type ReviewScope } from "./reviewFacts";
import "./growth.css";

type Rows = ReturnType<typeof report>;
const sum = (rows: Rows) => rows.reduce((s, r) => s + r.seconds, 0);
const swatches = [
  "#428571",
  "#cc8a48",
  "#6d89bd",
  "#9678ac",
  "#7d9959",
  "#ba6e68",
];
const exact = (sec: number) =>
  duration(sec) + (sec >= 60 && sec % 60 ? " " + (sec % 60) + "秒" : "");

function Distribution({
  rows,
  selected,
  pick,
  compact = false,
}: {
  rows: Rows;
  selected: string;
  pick: (s: string) => void;
  compact?: boolean;
}) {
  const groups = distribution(rows),
    total = sum(rows);
  if (!total) return <p className="empty">这段时间还没有投入记录</p>;
  return (
    <>
      <div className="distribution" aria-hidden="true">
        {groups.map(({ dir, seconds }, i) => (
          <span
            key={dir}
            style={{
              width: (seconds * 100) / total + "%",
              background: swatches[i % swatches.length],
              opacity: selected && dir !== selected ? 0.35 : 1,
            }}
          />
        ))}
      </div>
      <div className="direction-key">
        {groups
          .slice(0, compact ? 3 : undefined)
          .map(({ dir, seconds, count }, i) => (
            <button
              key={dir}
              aria-pressed={dir === selected}
              onClick={() => pick(selected === dir ? "" : dir)}
            >
              <i style={{ background: swatches[i % swatches.length] }} />
              <b>{dir}</b>
              {!compact && <small>{count} 次</small>}
              <span>{exact(seconds)}</span>
              <small>{Number(((seconds / total) * 100).toFixed(1))}%</small>
            </button>
          ))}
      </div>
      {rows.some((r) => r.log.demo) && (
        <small>含示例记录，可在设置中清除。</small>
      )}
    </>
  );
}

export function HomeTime({
  logs,
  now,
  open,
}: {
  logs: Log[];
  now: number;
  open: (dir: string, period: number) => void;
}) {
  const [days, set] = useState(7);
  const { from, to } = periodWindow(now, days);
  const rows = report(logs, from, to);
  return (
    <section className="home-time">
      <header>
        <h2>时间分配</h2>
        <select
          aria-label="首页时间范围"
          value={days}
          onChange={(e) => set(+e.target.value)}
        >
          <option value="1">今天</option>
          <option value="7">近 7 天</option>
          <option value="30">近 30 天</option>
        </select>
      </header>
      <button className="time-total" onClick={() => open("", days)}>
        {exact(sum(rows))}
        <ArrowRight size={16} />
      </button>
      <Distribution
        compact
        rows={rows}
        selected=""
        pick={(dir) => open(dir, days)}
      />
    </section>
  );
}

export function Review({
  data,
  period,
  range,
  now,
  edit,
  initial,
  review,
  compose,
  diary,
  history,
}: {
  data: Snapshot;
  period: number;
  range: (n: number) => void;
  now: number;
  edit: (l?: Log) => void;
  initial: string;
  review: boolean;
  compose: (scope: ReviewScope) => void;
  diary: (day: string, hour: number) => void;
  history: () => void;
}) {
  const [hour, setHour] = useState(0),
    [offset, shift] = useState(0),
    [selected, pick] = useState(initial);
  const window = periodWindow(now, period, hour, offset);
  const all = report(data.logs, window.from, window.to);
  const matches = (dir: string) => !selected || (dir || "未分类") === selected;
  const rows = all.filter((r) => matches(r.log.dir));
  const [chosen, choose] = useState("");
  const calendar =
    review && (period === WEEK || period === MONTH)
      ? dailyBreakdown(
          rows.map((r) => r.log),
          window.start,
          window.end,
          hour,
        )
      : [];
  const day = calendar.find((d) => d.day === chosen);
  const busiest = Math.max(1, ...calendar.map((d) => d.seconds));
  const dayOffset = calendar.length
    ? (new Date(window.start + "T12:00:00").getDay() + 6) % 7
    : 0;
  const { done, outcomes } = achievements(
    data,
    matches,
    day
      ? { from: day.from, to: day.to, start: day.day, end: add(day.day, 1) }
      : period
        ? window
        : undefined,
  );
  const leading = distribution(rows)[0];
  const previous = periodWindow(now, period, hour, offset - 1);
  const prior = report(data.logs, previous.from, previous.to).filter((r) =>
    matches(r.log.dir),
  );
  const difference = sum(rows) - sum(prior);
  const unit =
    period === MONTH
      ? "月"
      : period === WEEK
        ? "周"
        : period === 1
          ? "天"
          : "期";
  return (
    <div className="stack practice-report">
      {review && (
        <div className="review-archive-nav">
          <button
            className="soft"
            onClick={() =>
              diary(
                day?.day ||
                  (period === 1
                    ? window.start
                    : periodWindow(now, 1, hour).start),
                hour,
              )
            }
          >
            <BookLock />
            私人日记
          </button>
          <button className="soft" onClick={history}>
            <CalendarRange />
            历史复盘
          </button>
        </div>
      )}
      <section className="review-head">
        <header>
          <h2>
            {duration(sum(rows))} · {rows.filter((r) => r.started).length} 次
          </h2>
          <button className="primary" onClick={() => edit()}>
            <Plus />
            补记
          </button>
        </header>
        <div className="fields">
          <label>
            <select
              aria-label="统计范围"
              value={period}
              onChange={(e) => {
                range(+e.target.value);
                shift(0);
                choose("");
              }}
            >
              <option value="1">自然日</option>
              <option value={WEEK}>自然周</option>
              <option value={MONTH}>自然月</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
              <option value="0">全部</option>
            </select>
          </label>
          <label>
            <select
              aria-label="日界线"
              value={hour}
              onChange={(e) => {
                setHour(+e.target.value);
                choose("");
              }}
            >
              <option value="0">零点换日</option>
              <option value="4">凌晨 4 点换日</option>
            </select>
          </label>
        </div>
        {period !== 0 && (
          <div className="period-switch">
            <button
              aria-label={"上一" + unit}
              onClick={() => {
                shift(offset - 1);
                choose("");
              }}
            >
              <ChevronLeft />
            </button>
            <button
              title="回到当前周期"
              onClick={() => {
                shift(0);
                choose("");
              }}
            >
              {window.label}
              {offset !== 0 && <small>回到当前</small>}
            </button>
            <button
              aria-label={"下一" + unit}
              disabled={offset === 0}
              onClick={() => {
                shift(offset + 1);
                choose("");
              }}
            >
              <ChevronRight />
            </button>
          </div>
        )}
        {selected && (
          <button className="soft current-dir" onClick={() => pick("")}>
            {selected} · 查看全部方向
          </button>
        )}
        {review && leading && (
          <p className="recap">
            {selected ? "本方向" : leading.dir + " 投入最多"}，共{" "}
            {exact(leading.seconds)}。
            {period !== 0 &&
              (sum(prior) === 0
                ? "上一" + unit + "没有投入记录。"
                : "总投入比上一" +
                  unit +
                  (difference === 0
                    ? "持平"
                    : (difference > 0 ? "多 " : "少 ") +
                      exact(Math.abs(difference))) +
                  "。")}
            {offset === 0 && (period === WEEK || period === MONTH)
              ? "当前周期尚未结束。"
              : ""}
          </p>
        )}
        <small>
          跨日按实际时段分摊，次数计在开始日。点方向可筛选成果和明细。
        </small>
        {selected && <p>全部方向 · {exact(sum(all))}</p>}
        <Distribution rows={all} selected={selected} pick={pick} />
      </section>
      {!!calendar.length && (
        <section className="daily-chart">
          <header>
            <h2>每日投入{selected && " · " + selected}</h2>
            {day && (
              <button className="soft" onClick={() => choose("")}>
                显示整{unit}
              </button>
            )}
          </header>
          <div className="day-legend">
            {Array.from("一二三四五六日", (v) => (
              <small key={v}>周{v}</small>
            ))}
          </div>
          <div className="day-chart-grid">
            {calendar.map((d, i) => (
              <button
                key={d.day}
                title={d.day + " · " + exact(d.seconds)}
                aria-label={d.day + " 投入 " + exact(d.seconds)}
                aria-pressed={d.day === chosen}
                style={i === 0 ? { gridColumnStart: dayOffset + 1 } : undefined}
                onClick={() => choose(chosen === d.day ? "" : d.day)}
              >
                <span>{Number(d.day.slice(-2))}</span>
                <i
                  style={{
                    height: d.seconds
                      ? Math.max(3, Math.round((d.seconds / busiest) * 34)) +
                        "px"
                      : "2px",
                    background: d.seconds ? "var(--accent)" : "var(--line)",
                  }}
                />
                {period === WEEK && (
                  <small>{d.seconds ? duration(d.seconds) : "—"}</small>
                )}
              </button>
            ))}
          </div>
          <small>
            {day
              ? day.day +
                " · " +
                exact(day.seconds) +
                " · 下方仅显示当天的成果和明细"
              : "点日期可查看当天的成果和明细。条形高度表示当天投入时长。"}
          </small>
        </section>
      )}
      {review && (period === 1 || period === WEEK || period === MONTH) && (
        <section className="review-write">
          <div>
            <h2>复盘草稿</h2>
            <small>
              {day?.day || window.label} · {selected || "全部方向"}
            </small>
          </div>
          <button
            className="soft"
            onClick={() =>
              compose({
                now,
                period,
                offset,
                hour,
                selected,
                day: day?.day,
              })
            }
          >
            <NotebookPen />
            {day || period === 1
              ? "写日回顾"
              : period === MONTH
                ? "写月报"
                : "写周报"}
          </button>
        </section>
      )}
      <section className="achievements">
        <h2>
          <Flag />
          阶段成果 · {outcomes.length}
        </h2>
        {outcomes.map((o) => (
          <div className="row" key={o.dir + o.id}>
            <span>{o.text}</span>
            <small>
              {o.dir} · {o.day}
            </small>
          </div>
        ))}
        {!outcomes.length && <p>暂无成果，可在「方向」里记录。</p>}
        <h2>已完成事项 · {done.length}</h2>
        {done.map((t) => (
          <div className="row" key={t.id}>
            <span>{t.title}</span>
            <small>
              {[
                t.demo && "示例",
                t.dir,
                t.completedAt !== undefined ? date(t.completedAt) : "日期未知",
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
        ))}
        <small>
          按当前已完成的一次性待办统计。缺少完成日期的旧任务仅在全部范围展示。
        </small>
      </section>
      <PracticeDetails rows={day?.entries ?? rows} edit={edit} />
    </div>
  );
}

export function DirectionCard({
  dir,
  data,
  now,
  tasks,
  list,
  create,
  open,
  edit,
}: {
  dir: string;
  data: Snapshot;
  now: number;
  tasks: Item[];
  list: (items: Item[]) => ReactNode;
  create: () => void;
  open: () => void;
  edit: () => void;
}) {
  const g = data.growth?.find((g) => g.dir === dir);
  const logs = data.logs
    .filter((l) => l.dir === dir)
    .sort((a, b) => b.time - a.time);
  const latest = logs.find((l) => l.note || l.next);
  const { seconds, percent } = monthProgress(logs, now, g?.target);
  const once = tasks.filter((t) => !t.repeat);
  const repeated = new Set(tasks.filter((t) => t.repeat).map((t) => t.id));
  const outcomes = [...(g?.outcomes || [])].sort((a, b) =>
    b.day.localeCompare(a.day),
  );
  return (
    <section className="direction-card">
      <header>
        <h2>{dir}</h2>
        <button aria-label={"编辑成长 " + dir} onClick={edit}>
          <Pencil size={16} />
          目标与成果
        </button>
      </header>
      <div className="metrics">
        <div>
          <small>本月投入</small>
          <b>{exact(seconds)}</b>
        </div>
        <div>
          <small>累计投入</small>
          <b>{exact(logs.reduce((s, l) => s + l.sec, 0))}</b>
        </div>
        <div>
          <small>重复实践</small>
          <b>{logs.filter((l) => repeated.has(l.tid)).length} 次</b>
        </div>
      </div>
      {percent !== undefined && (
        <div className="goal">
          <header>
            <small>月目标 · {g?.target} 分钟</small>
            <b>{Number(percent.toFixed(1))}%</b>
          </header>
          <progress
            aria-label={dir + "月目标"}
            value={Math.min(100, percent)}
            max={100}
          />
        </div>
      )}
      {g?.next && (
        <p className="next-growth">
          <b>下一步</b> · {g.next}
        </p>
      )}
      {latest && <p>最近进展 · {latest.note || latest.next}</p>}
      {outcomes.length > 0 && (
        <details>
          <summary>
            阶段成果 · {outcomes.length} · {outcomes[0].text}
          </summary>
          {outcomes.map((o) => (
            <p key={o.id}>
              <small>{o.day}</small> {o.text}
            </p>
          ))}
        </details>
      )}
      <header>
        <button onClick={open} className="soft" aria-label={"查看记录 " + dir}>
          查看记录 · {logs.length}
          <ArrowRight size={15} />
        </button>
        <button onClick={create}>
          <Plus size={16} />
          添加任务
        </button>
      </header>
      {tasks.length > 0 && (
        <details>
          <summary>
            任务 {tasks.length} 项 · 一次性完成{" "}
            {once.length
              ? once.filter((t) => t.done).length + " / " + once.length
              : "—"}
          </summary>
          {list(tasks)}
        </details>
      )}
    </section>
  );
}

export function GrowthForm({
  dir,
  initial,
  save,
  close,
}: {
  dir: string;
  initial?: Growth;
  save: (g: Growth) => void;
  close: () => void;
}) {
  const [outcomes, set] = useState<Outcome[]>(initial?.outcomes || []);
  const [day, pick] = useState(date()),
    [text, write] = useState("");
  const append = () => [{ id: uid(), text: text.trim(), day }, ...outcomes];
  return (
    <form
      className="growth-form"
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        const target = Number(values.get("target"));
        save({
          dir,
          ...(target ? { target } : {}),
          next: String(values.get("next") || "").trim(),
          outcomes: text.trim() ? append() : outcomes,
        });
      }}
    >
      <h2>{dir}</h2>
      <label>
        每月目标（分钟）
        <input
          type="number"
          min="1"
          max={Number.MAX_SAFE_INTEGER}
          step="1"
          name="target"
          placeholder="选填，留空隐藏目标条"
          defaultValue={initial?.target}
        />
      </label>
      <label>
        下一步
        <input
          name="next"
          defaultValue={initial?.next}
          placeholder="下次有空可以从哪里开始？"
        />
      </label>
      <label>
        阶段成果
        <textarea
          placeholder="记下一件已经做到的事"
          value={text}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <div className="inline">
        <input
          aria-label="成果日期"
          type="date"
          max={date()}
          required={!!text.trim()}
          value={day}
          onChange={(e) => pick(e.target.value)}
        />
        <button
          type="button"
          className="soft"
          disabled={!text.trim() || !day || day > date()}
          onClick={() => {
            set(append());
            write("");
          }}
        >
          再记一项
        </button>
      </div>
      {outcomes.map((o, i) => (
        <div className="row" key={o.id}>
          <div>
            <small>{o.day}</small>
            <p>{o.text}</p>
          </div>
          <button
            type="button"
            aria-label={"移除成果 " + o.text}
            onClick={() => set(outcomes.filter((_, j) => i !== j))}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <small>成果由你记录。点击保存后，新增和移除才会生效。</small>
      <footer>
        <button type="button" onClick={close}>
          取消
        </button>
        <button
          className="primary"
          disabled={outcomes.some((o) => !o.text.trim())}
        >
          保存
        </button>
      </footer>
    </form>
  );
}
