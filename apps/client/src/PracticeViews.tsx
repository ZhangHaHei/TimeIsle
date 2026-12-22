import { useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import {
  date,
  duration,
  uid,
  devices,
  type Data,
  type Device,
  type Item,
  type Log,
} from "./model";
import {
  conflicts,
  intervals,
  localClock,
  report,
  reportWindow,
  timestamp,
} from "./practice";
import { projectStamp } from "./dayPlan";

function overlapDuration(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return (
    duration(seconds) +
    (seconds >= 60 && seconds % 60 ? (seconds % 60) + "秒" : "")
  );
}
export function DeviceChoices({
  value,
  change,
  available = false,
}: {
  value: Device[];
  change: (devices: Device[]) => void;
  available?: boolean;
}) {
  return (
    <fieldset className="device-list">
      <legend>
        {available ? "手边设备" : "必需设备"}{" "}
        <small>
          {available ? "须满足任务的全部要求" : "可多选，留空表示无需设备"}
        </small>
      </legend>
      <div className="inline">
        {devices.map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={value.includes(name)}
            onClick={() =>
              change(
                value.includes(name)
                  ? value.filter((n) => n !== name)
                  : [...value, name],
              )
            }
          >
            {name}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

type EditorProps = {
  data: Data;
  tasks: Item[];
  original?: Log;
  save: (record: Log) => void;
  remove: (record: Log) => void;
  close: () => void;
};
export function PracticeEditor({
  data,
  tasks,
  original,
  save,
  remove,
  close,
}: EditorProps) {
  const [basis] = useState(
    () =>
      original?.time ?? Math.floor((Date.now() - 15 * 60000) / 60000) * 60000,
  );
  const [tid, task] = useState(original?.tid || "");
  const [day, pick] = useState(date(basis));
  const [time, clock] = useState(localClock(basis));
  const [minutes, setMinutes] = useState(
    String(Math.floor((original?.sec ?? 900) / 60)),
  );
  const [seconds, setSeconds] = useState(String((original?.sec ?? 900) % 60));
  const [note, write] = useState(original?.note || "");
  const [next, step] = useState(original?.next || "");
  const [deleting, confirm] = useState(false);
  const [replace, ack] = useState(false);
  const selected = tasks.find((t) => t.id === tid);
  const sec = Number(minutes) * 60 + Number(seconds);
  const local = time.length === 5 ? time + ":00" : time;
  const from =
    day === date(basis) && local === localClock(basis)
      ? basis
      : +new Date(day + "T" + local);
  const to = from + sec * 1000;
  const changed = !original || from !== basis || sec !== original.sec;
  const replacesGaps =
    changed && !!original?.spans && original.spans.length > 1;
  const now = Date.now();
  const problem =
    !Number.isFinite(from) || from < 0 || timestamp(from) !== day + " " + local
      ? "请填写有效的本地日期和时间"
      : !Number.isSafeInteger(sec) || sec <= 0
        ? "投入时间需大于零"
        : changed && to > now
          ? "结束时间不能晚于现在"
          : "";
  const clashes =
    changed && !problem
      ? conflicts(data.logs, data.timer, from, to, now, original?.id)
      : [];
  const blocked =
    !!problem ||
    !!clashes.length ||
    (!original && !selected) ||
    (replacesGaps && !replace);
  if (deleting && original)
    return (
      <>
        <p>
          删除「{original.title}」的 {duration(original.sec)}{" "}
          记录？统计和续做入口会更新，任务完成状态保持不变。
        </p>
        <footer>
          <button onClick={() => confirm(false)}>取消</button>
          <button className="primary" onClick={() => remove(original)}>
            确认删除
          </button>
        </footer>
      </>
    );
  return (
    <form
      className="practice-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (blocked) return;
        const timing = { time: from, sec, spans: [{ start: from, end: to }] };
        if (original)
          save({
            ...original,
            ...(changed ? timing : {}),
            note: note.trim(),
            next: next.trim(),
          });
        else if (selected)
          save({
            id: uid(),
            tid: selected.id,
            title: selected.title,
            dir: selected.dir || "未分类",
            ...projectStamp(selected, data.items),
            ...timing,
            more: false,
            manual: true,
            note: note.trim(),
            next: "",
          });
      }}
    >
      {original ? (
        <>
          <h2>{original.title}</h2>
          <small>
            {original.dir} · {original.projectTitle || "独立记录"} ·{" "}
            {duration(original.sec)}
          </small>
          {original.spans && original.spans.length > 1 && (
            <details>
              <summary>实际投入 · {original.spans.length} 段</summary>
              {original.spans.map((s) => (
                <p key={s.start}>
                  {timestamp(s.start)} — {timestamp(s.end)}
                </p>
              ))}
            </details>
          )}
        </>
      ) : (
        <label>
          关联待办
          <select required value={tid} onChange={(e) => task(e.target.value)}>
            <option value="">选择一项待办</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
                {t.dir ? " · " + t.dir : ""}
                {t.done ? "（已完成）" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="grid">
        <label>
          日期
          <input
            required
            type="date"
            value={day}
            onChange={(e) => pick(e.target.value)}
          />
        </label>
        <label>
          开始时间
          <input
            required
            type="time"
            step="1"
            value={time}
            onChange={(e) => clock(e.target.value)}
          />
        </label>
        <label>
          投入分钟
          <input
            required
            type="number"
            min="0"
            step="1"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </label>
        <label>
          另加秒数
          <input
            required
            type="number"
            min="0"
            max="59"
            step="1"
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
          />
        </label>
      </div>
      {problem ? (
        <p className="practice-warn" role="alert">
          {problem}
        </p>
      ) : (
        changed && (
          <small>
            结束于 {timestamp(to)} · {duration(sec)}
          </small>
        )
      )}
      {clashes.length > 0 && (
        <div role="alert" className="practice-warn">
          <b>时间重叠，请调整后再保存</b>
          {clashes.map((r, i) => (
            <div key={i}>
              {r.title} · {timestamp(r.time)}
              <br />
              <strong>重叠 {overlapDuration(r.ms)}</strong>
              {r.estimated ? "（旧记录估算）" : ""}
            </div>
          ))}
        </div>
      )}
      {replacesGaps && (
        <label className="inline">
          <input
            type="checkbox"
            checked={replace}
            onChange={(e) => ack(e.target.checked)}
          />
          将原本的多段计时替换为一段连续记录
        </label>
      )}
      <label>
        进展备注
        <textarea
          value={note}
          onChange={(e) => write(e.target.value)}
          placeholder="这次做到了哪里？"
        />
      </label>
      {original?.more && (
        <label>
          下次行动
          <input value={next} onChange={(e) => step(e.target.value)} />
        </label>
      )}
      {!original && <small>补记只计入投入，不会完成任务或改变续做入口。</small>}
      <footer>
        {original && (
          <button type="button" onClick={() => confirm(true)}>
            <Trash2 size={16} />
            删除记录
          </button>
        )}
        <button type="button" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={blocked}>
          {original ? "保存修改" : "保存补记"}
        </button>
      </footer>
    </form>
  );
}

export function PracticeReport({
  logs,
  period,
  range,
  now,
  edit,
}: {
  logs: Log[];
  period: number;
  range: (n: number) => void;
  now: number;
  edit: (log?: Log) => void;
}) {
  const [hour, setHour] = useState(0);
  const { from, to } = reportWindow(now, period, hour);
  const rows = report(logs, from, to);
  const sums = new Map<string, number>();
  for (const { log, seconds } of rows)
    if (seconds) sums.set(log.dir, (sums.get(log.dir) || 0) + seconds);
  const sum = rows.reduce((n, r) => n + r.seconds, 0);
  return (
    <div className="stack practice-report">
      <section>
        <header>
          <h2>
            {duration(sum)} · {rows.filter((r) => r.started).length} 次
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
              onChange={(e) => range(+e.target.value)}
            >
              <option value="1">今天</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
              <option value="0">全部</option>
            </select>
          </label>
          <label>
            <select
              aria-label="日界线"
              value={hour}
              onChange={(e) => setHour(+e.target.value)}
            >
              <option value="0">零点换日</option>
              <option value="4">凌晨 4 点换日</option>
            </select>
          </label>
        </div>
        <small>按本地时间统计，跨日投入分段计算，次数只计在开始日。</small>
        {[...sums]
          .sort((a, b) => b[1] - a[1])
          .map(([key, n]) => (
            <div className="row" key={key}>
              <span>{key}</span>
              <progress value={n} max={sum} />
              <small>
                {duration(n)} · {Math.round((n * 100) / sum)}%
              </small>
            </div>
          ))}
      </section>
      <section>
        <h2>实践明细</h2>
        {!rows.length && <p>这个区间还没有记录</p>}
        {rows.map(({ log: l, seconds }) => (
          <div className="log" key={l.id}>
            <header>
              <b>{l.title}</b>
              <button aria-label={"修正 " + l.title} onClick={() => edit(l)}>
                <small>{duration(seconds)}</small>
                <Pencil size={15} />
              </button>
            </header>
            <small>
              {[
                timestamp(l.time),
                l.dir,
                l.projectTitle,
                l.manual ? "补记" : "",
                seconds !== l.sec ? "整次 " + duration(l.sec) : "",
                intervals(l).length > 1 ? "含暂停" : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
            {l.note && <p>{l.note}</p>}
            {l.next && <p>下一步 · {l.next}</p>}
          </div>
        ))}
      </section>
    </div>
  );
}
