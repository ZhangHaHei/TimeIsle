import { useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  History,
} from "lucide-react";
import type { Item } from "./model";
import {
  findReviews,
  historyCalendar,
  historyEntries,
  historyExcerpt,
  historyPageSize,
  reviewTypes,
} from "./reviewArchive";
import "./reviewHistory.css";

export function ReviewHistory({
  items,
  open,
  back,
}: {
  items: Item[];
  open: (item: Item) => void;
  back: () => void;
}) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [month, setMonth] = useState("");
  const [day, setDay] = useState("");
  const [page, setPage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const entries = useMemo(() => historyEntries(items), [items]);
  const months = useMemo(
    () => [...new Set(entries.map((row) => row.day.slice(0, 7)))],
    [entries],
  );
  const matches = useMemo(
    () => findReviews(entries, type, query),
    [entries, type, query],
  );
  const chosen = months.includes(month) ? month : "";
  const current = chosen || matches[0]?.day.slice(0, 7) || months[0] || "";
  const activeDay = chosen ? day : "";
  const index = months.indexOf(current);
  const grid = historyCalendar(current, matches);
  const rows = matches.filter((row) =>
    activeDay ? row.day === activeDay : row.day.startsWith(chosen),
  );
  const pages = Math.ceil(rows.length / historyPageSize);
  const position = Math.min(page, Math.max(pages - 1, 0));
  const visible = rows.slice(
    position * historyPageSize,
    (position + 1) * historyPageSize,
  );

  function select(month: string, day = "") {
    setMonth(month);
    setDay(day);
    setPage(0);
  }
  function reset() {
    setType("");
    setQuery("");
    select("");
  }
  function turn(next: number) {
    setPage(next);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }

  return (
    <div className="review-history stack">
      <section>
        <div className="rh-heading">
          <h2>
            <History />
            历史复盘
          </h2>
          <button onClick={back}>
            <ArrowLeft />
            返回回顾
          </button>
        </div>
        <small>
          仅收录标有「复盘」的普通笔记。标准标题按周期起点排列，周报归入周一，月报归入每月
          1 日。其他标题按创建日排列。
        </small>
        {!!entries.length && (
          <div className="rh-filters">
            <input
              type="search"
              aria-label="搜索复盘标题和正文"
              placeholder="搜索标题或正文"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                select(chosen);
              }}
            />
            <select
              aria-label="复盘类型"
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                select(chosen);
              }}
            >
              <option value="">全部类型</option>
              {reviewTypes.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select
              aria-label="复盘月份"
              value={chosen}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">全部月份</option>
              {months.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
        )}
      </section>
      {!entries.length ? (
        <section className="rh-blank">
          <BookOpen />
          <h2>还没有复盘笔记</h2>
          <p>
            在「回顾」中写一份复盘并存为普通笔记，或给已有笔记加上「复盘」标签。
          </p>
          <button className="soft" onClick={back}>
            去写复盘
          </button>
        </section>
      ) : (
        <div className="rh-body">
          <section className="rh-calendar" aria-label="复盘日历">
            <div className="rh-heading">
              <button
                disabled={index + 1 >= months.length}
                aria-label="上一个有复盘的月份"
                onClick={() => select(months[index + 1])}
              >
                <ChevronLeft />
              </button>
              <h2>
                <CalendarDays />
                {current}
              </h2>
              <button
                disabled={index <= 0}
                aria-label="下一个有复盘的月份"
                onClick={() => select(months[index - 1])}
              >
                <ChevronRight />
              </button>
            </div>
            <div className="rh-grid">
              {Array.from("一二三四五六日", (v) => (
                <small key={v}>{v}</small>
              ))}
              {grid.map(({ day: d, count, column }, i) => (
                <button
                  key={d}
                  style={{ gridColumnStart: column }}
                  disabled={!count}
                  aria-label={d + " · " + count + " 篇复盘"}
                  aria-pressed={d === activeDay}
                  onClick={() => select(current, d === activeDay ? "" : d)}
                >
                  {i + 1}
                  {count > 0 && <small>{count > 99 ? "99+" : count}</small>}
                </button>
              ))}
            </div>
            <small>数字下方是符合条件的篇数。选择日期查看当天的复盘。</small>
            {activeDay && (
              <button className="soft" onClick={() => select(current)}>
                显示整月
              </button>
            )}
          </section>
          <section aria-label="复盘时间轴">
            <div className="rh-heading">
              <h2 ref={heading} tabIndex={-1} aria-live="polite">
                {activeDay || chosen || "全部月份"} · {rows.length} 篇
              </h2>
              {!!(chosen || type || query) && (
                <button className="soft" onClick={reset}>
                  清除筛选
                </button>
              )}
            </div>
            {!visible.length && <p>没有匹配的复盘。试试其他关键词或月份。</p>}
            {visible.map(({ item, day: stamp, type: kind }, i) => (
              <div key={item.id} className="rh-event">
                {stamp !== visible[i - 1]?.day && (
                  <time dateTime={stamp}>{stamp}</time>
                )}
                <button className="rh-note" onClick={() => open(item)}>
                  <span>
                    <b>{kind}</b>
                    <small>创建于 {item.created}</small>
                  </span>
                  <strong>{item.title}</strong>
                  <small>{historyExcerpt(item, query)}</small>
                </button>
              </div>
            ))}
            {pages > 1 && (
              <div className="rh-heading rh-pages">
                <button disabled={!position} onClick={() => turn(position - 1)}>
                  <ChevronLeft />
                  上一页
                </button>
                <small aria-live="polite">
                  {position + 1} / {pages}
                </small>
                <button
                  disabled={position + 1 >= pages}
                  onClick={() => turn(position + 1)}
                >
                  下一页
                  <ChevronRight />
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
