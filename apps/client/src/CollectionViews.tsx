import { useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ChevronRight,
  CircleCheck,
  Clock3,
  Link2,
  Play,
  Plus,
} from "lucide-react";
import { type Data, type Item, type Log, date, duration } from "./model";
import { noteText, originalUrl, readingState } from "./library";
import { collectLinks, inspectLinks, type Connection } from "./collection";
import { parseTags, validTags } from "./tags";
import "./collection.css";

export function QuickCollect({
  initial,
  items,
  save,
  close,
}: {
  initial: string;
  items: Item[];
  save: (rows: Item[]) => void;
  close: () => void;
}) {
  const [text, write] = useState(initial);
  const [category, categorize] = useState("");
  const [tags, tag] = useState("");
  const [choice, select] = useState(new Map<number, boolean>());
  const { suggestions, invalid } = useMemo(
    () => inspectLinks(text, items),
    [text, items],
  );
  const selected = suggestions.filter(
    (r) => choice.get(r.line) ?? (!r.existing && !r.repeat),
  );
  const picked = new Set(selected.map((r) => r.line));
  const repeated = suggestions.filter((r) => r.existing || r.repeat).length;
  const badTags = !validTags(parseTags(tags));
  const blocked = badTags || invalid.length > 0 || selected.length === 0;
  return (
    <form
      className="quick-collect"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) save(collectLinks(selected, category, tags));
      }}
    >
      <label>
        粘贴链接
        <textarea
          data-focus
          rows={4}
          placeholder={
            "每行一个链接，可在前面写标题\n钢琴练习 https://example.org/piano"
          }
          value={text}
          onChange={(e) => {
            write(e.target.value);
            select(new Map());
          }}
        />
      </label>
      <small>仅在本机识别，不会访问链接。收藏后存入资料库，不创建待办。</small>
      <div className="grid">
        <label>
          统一分类
          <input
            placeholder="可选"
            value={category}
            onChange={(e) => categorize(e.target.value)}
          />
        </label>
        <label>
          统一标签
          <input
            placeholder="空格或逗号分隔"
            value={tags}
            onChange={(e) => tag(e.target.value)}
          />
        </label>
      </div>
      {badTags && <p role="alert">最多 12 个标签，每个不超过 24 个字符。</p>}
      {invalid.length > 0 && (
        <p role="alert">
          第 {invalid.join("、")}{" "}
          行无法识别。请修改或移除，每行末尾只放一个不含登录信息的 HTTP 或 HTTPS
          链接。
        </p>
      )}
      {suggestions.length > 0 && (
        <>
          <div className="collect-summary">
            <b>
              已选 {selected.length} / {suggestions.length}
            </b>
            <button
              type="button"
              className="soft"
              onClick={() => select(new Map())}
            >
              只选新链接
            </button>
          </div>
          {repeated > 0 && (
            <small>
              有 {repeated}{" "}
              条可能重复，比较时忽略常见推广参数。勾选可另存一份，原链接会完整保留。
            </small>
          )}
          <div className="collect-list">
            {suggestions.map((row) => (
              <label key={row.line}>
                <input
                  type="checkbox"
                  aria-label={"收藏第 " + row.line + " 行"}
                  checked={picked.has(row.line)}
                  onChange={(e) =>
                    select(new Map(choice).set(row.line, e.target.checked))
                  }
                />
                <span>
                  <b>{row.title}</b>
                  {row.title !== row.url && <small>{row.url}</small>}
                  {row.existing ? (
                    <strong>已收藏 · {row.existing.title}</strong>
                  ) : row.repeat ? (
                    <strong>与第 {row.repeat} 行重复</strong>
                  ) : null}
                </span>
              </label>
            ))}
          </div>
        </>
      )}
      <footer>
        <button type="button" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={blocked}>
          <BookOpen />
          收藏所选{selected.length ? " · " + selected.length : ""}
        </button>
      </footer>
    </form>
  );
}

type Graph = Map<string, Map<string, Connection>>;
export function ConnectionBrowser({
  data,
  graph,
  root,
  edit,
  practice,
  convert,
  start,
  blocked,
}: {
  data: Data;
  graph: Graph;
  root: Item;
  edit: (i: Item) => void;
  practice: (l: Log) => void;
  convert: (i: Item) => void;
  start: (i: Item) => void;
  blocked: Set<string>;
}) {
  const [path, move] = useState([root.id]);
  const current = data.items.find((i) => i.id === path.at(-1)) ?? root;
  const rows = [...(graph.get(current.id)?.values() ?? [])];
  const logs = data.logs
    .filter((l) => l.tid === current.id)
    .sort((a, b) => b.time - a.time);
  const url = originalUrl(current);
  const openTask = current.kind === "待办" && !current.done && !current.skipped;
  const canStart =
    openTask &&
    !blocked.has(current.project) &&
    (!data.timer || data.timer.id === current.id);

  return (
    <div className="connections">
      {path.length > 1 && (
        <button
          className="connection-back"
          onClick={() => move(path.slice(0, -1))}
        >
          <ArrowLeft size={16} />
          返回上一项
        </button>
      )}
      <div className="connection-current">
        <small>
          {[current.kind, current.dir, current.created]
            .filter(Boolean)
            .join(" · ")}
        </small>
        <h3>{current.title}</h3>
        {current.note && current.note !== url && (
          <p>{noteText(current.note).slice(0, 260)}</p>
        )}
        <div className="inline">
          <button className="soft" onClick={() => edit(current)}>
            打开编辑
          </button>
          {url && (
            <a href={url} target="_blank" rel="noreferrer">
              打开原文 ↗
            </a>
          )}
          {openTask && !canStart && (
            <small>
              {data.timer ? "已有其他任务在计时" : "所属项目已暂停或结束"}
            </small>
          )}
          {canStart && (
            <button className="primary" onClick={() => start(current)}>
              <Play />
              {data.timer ? "返回计时" : "开始专注"}
            </button>
          )}
          {!["待办", "习惯", "项目"].includes(current.kind) && (
            <button className="primary" onClick={() => convert(current)}>
              <Plus />
              转为待办
            </button>
          )}
        </div>
      </div>
      <h3>
        <Link2 />
        直接关联 · {rows.length}
      </h3>
      {!rows.length && (
        <small>暂时没有关联。转为待办或关联笔记后可在这里查看。</small>
      )}
      <div className="connection-list" key={current.id}>
        {rows.map(({ item, reason }) => (
          <button
            key={item.id}
            onClick={() => {
              const at = path.indexOf(item.id);
              move(at < 0 ? [...path, item.id] : path.slice(0, at + 1));
            }}
          >
            <span>{item.kind}</span>
            <div>
              <b>{item.title}</b>
              <small>
                {[
                  reason,
                  item.kind === "待办"
                    ? item.skipped
                      ? "已跳过"
                      : item.done
                        ? "已完成"
                        : "待做"
                    : item.kind === "资料库"
                      ? readingState(item)
                      : "",
                  item.kind === "待办" && item.min ? item.min + " 分钟" : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            {item.kind === "待办" && item.done ? (
              <CircleCheck />
            ) : (
              <ChevronRight />
            )}
          </button>
        ))}
      </div>
      {!!logs.length && (
        <>
          <h3>
            <Clock3 />
            实践记录 · {logs.length}
          </h3>
          <div className="connection-list">
            {logs.map((l) => (
              <button key={l.id} onClick={() => practice(l)}>
                <div>
                  <b>
                    {date(l.time)} · {duration(l.sec)}
                  </b>
                  <small>
                    {[l.note, l.next && "下一步 " + l.next]
                      .filter(Boolean)
                      .join(" · ") || l.title}
                  </small>
                </div>
                <ChevronRight />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
