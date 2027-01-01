import { PdfSearch } from "./PdfSearch";
import { useTextSearch } from "./ReadingControls";
import { useMemo, useState, useRef, useEffect, useLayoutEffect } from "react";
import { QuickActions } from "./QuickActions";
import type { Command } from "./commands";
import {
  ArrowUpRight,
  Search,
  SlidersHorizontal,
  X,
  Terminal,
} from "lucide-react";
import { kinds, type Data, type Item, type Log } from "./model";
import {
  searchIndex,
  lookup,
  initialFilters,
  excerpt,
  shortcuts,
  type Filters,
  type Hit,
} from "./search";
import { parseTags, fold, tagList, validTags, termsOf } from "./tags";
import { locationTag, placeOptions } from "./moment";
import "./search.css";

export function TagField({
  item,
  items,
  change,
}: {
  item: Item;
  items: Item[];
  change: (tags?: string[]) => void;
}) {
  const [input, edit] = useState((item.tags ?? []).join(" "));
  const tags = item.tags ?? [];
  const catalog = useMemo(() => tagList(items), [items]);
  function update(text: string) {
    edit(text);
    const next = parseTags(text);
    change(next.length ? next : undefined);
  }
  const suggestions = catalog
    .filter((t) => !tags.some((name) => fold(name) === fold(t.name)))
    .slice(0, 5);
  return (
    <div className="tag-field">
      <label>
        标签
        <input
          aria-label="标签"
          placeholder="用空格或逗号分隔"
          value={input}
          onChange={(e) => update(e.target.value)}
        />
      </label>
      {(item.kind === "待办" || item.kind === "资料库") && (
        <details>
          <summary>适用地点 · 可多选</summary>
          <small>
            留空表示地点不限，也可以输入「地点-图书馆」这样的自定义标签。
          </small>
          <div className="tag-options">
            {placeOptions(items).map((place) => {
              const tag = locationTag(place);
              const active = tags.some((t) => fold(tag) === fold(t));
              return (
                <button
                  type="button"
                  key={place}
                  aria-pressed={active}
                  disabled={!active && tags.length >= 12}
                  onClick={() =>
                    update(
                      (active
                        ? tags.filter((t) => fold(t) !== fold(tag))
                        : [...tags, tag]
                      ).join(" "),
                    )
                  }
                >
                  {place}
                </button>
              );
            })}
          </div>
        </details>
      )}
      {!validTags(tags) && (
        <small role="alert">最多 12 个标签，每个不超过 24 个字符。</small>
      )}
      {!!tags.length && (
        <div className="tag-options">
          {tags.map((t) => (
            <button
              key={t}
              type="button"
              aria-label={"移除标签 " + t}
              onClick={() => update(tags.filter((tag) => tag !== t).join(" "))}
            >
              #{t}
              <X size={14} />
            </button>
          ))}
        </div>
      )}
      {!!suggestions.length && tags.length < 12 && (
        <details>
          <summary>常用标签</summary>
          <div className="tag-options">
            {suggestions.map((t) => (
              <button
                key={t.name}
                type="button"
                onClick={() => update([...tags, t.name].join(" "))}
              >
                #{t.name}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
export function SearchView({
  data,
  today,
  recent,
  open,
  command,
  actions,
  quick,
  showQuick,
  initialQuery,
}: {
  initialQuery: string;
  data: Data;
  today: string;
  recent: string[];
  open: (entry: Item | Log) => void;
  command: (cmd: Command) => void;
  actions: Command[];
  quick: boolean;
  showQuick: (value: boolean) => void;
}) {
  const [filter, set] = useState({ ...initialFilters, query: initialQuery });
  const [expanded, expand] = useState(false);
  const [pdfScope, setPdfScope] = useState<Pick<
    Data,
    "items" | "cache"
  > | null>(null);
  const hasPdfs = useMemo(
    () =>
      data.items.some((item) =>
        item.files?.some((file) => /\.pdf$/i.test(file.name)),
      ),
    [data.items],
  );
  const input = useRef<HTMLInputElement>(null);
  const [cursor, point] = useState(-1);
  const [limit, extend] = useState(40);
  const results = useRef<HTMLDivElement>(null);
  const resume = useRef(false);
  useLayoutEffect(() => {
    if (!quick && resume.current) {
      resume.current = false;
      input.current?.focus();
      if (cursor >= 0)
        results.current
          ?.querySelectorAll("button")
          [cursor]?.scrollIntoView({ block: "nearest" });
    }
  }, [quick, cursor, pdfScope]);
  const { control, bodies, sources } = useTextSearch(data);
  useEffect(() => {
    point(-1);
    extend(40);
  }, [bodies]);
  const index = useMemo(
    () => searchIndex(data.items, data.logs, bodies),
    [data.items, data.logs, bodies],
  );
  const catalog = useMemo(() => tagList(data.items), [data.items]);
  const directions = useMemo(
    () => [...new Set(index.map((h) => h.record.dir).filter(Boolean))],
    [index],
  );
  const states = useMemo(
    () => [...new Set(index.map((h) => h.state).filter(Boolean))],
    [index],
  );
  const hits = useMemo(
    () => lookup(index, filter, recent, today),
    [index, filter, recent, today],
  );
  const visible = hits.slice(0, limit);
  const matchedFiles = useMemo(() => {
    const matched = new Map<string, string>();
    const { terms } = termsOf(filter.query);
    if (!sources || !terms.length) return matched;
    for (const h of hits.slice(0, limit)) {
      if (!("kind" in h.record)) continue;
      const files = sources.get(h.record.id);
      if (!files) continue;
      const names = files
        .filter((file) => terms.some((t) => file.text.includes(t)))
        .map((f) => f.name);
      if (names.length) matched.set(h.key, names.join("、"));
    }
    return matched;
  }, [filter.query, hits, limit, sources]);
  const { query, kind, state, dir, tags, period, shortcut } = filter;
  const count = [kind, state, dir, period, ...tags].filter(Boolean).length;
  const empty = !count && !query && !shortcut;
  function update(patch: Partial<Filters>) {
    set({ ...filter, ...patch });
    point(-1);
    extend(40);
    if (results.current) results.current.scrollTop = 0;
  }
  function toggle(tag: string) {
    update({
      tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag],
    });
  }
  function reveal(next: number) {
    point(next);
    results.current
      ?.querySelectorAll("button")
      [next]?.scrollIntoView({ block: "nearest" });
  }
  const select = (hit: Hit) => open(hit.record);
  if (
    pdfScope &&
    pdfScope.items === data.items &&
    pdfScope.cache?.remote === data.cache?.remote &&
    !quick
  )
    return (
      <PdfSearch
        items={pdfScope.items}
        remote={pdfScope.cache?.remote}
        initialQuery={query}
        back={() => {
          resume.current = true;
          setPdfScope(null);
        }}
      />
    );
  if (quick)
    return (
      <QuickActions
        nested
        actions={actions}
        run={command}
        back={() => {
          resume.current = true;
          showQuick(false);
        }}
      />
    );
  return (
    <div
      className="global-find"
      onKeyDown={(e) => {
        if (
          !e.nativeEvent.isComposing &&
          e.keyCode !== 229 &&
          !e.altKey &&
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === "k"
        ) {
          e.preventDefault();
          if (!e.repeat) showQuick(true);
        }
      }}
    >
      <div className="find-bar">
        <div>
          <Search />
          <input
            data-focus
            ref={input}
            aria-label="全局搜索"
            type="search"
            value={query}
            placeholder="标题、正文、文件或 #标签"
            onChange={(e) => update({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (
                (e.key === ">" || e.key === "＞") &&
                !query &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey
              ) {
                e.preventDefault();
                showQuick(true);
                return;
              }
              if (!visible.length) return;
              if (
                e.key === "ArrowDown" &&
                cursor === visible.length - 1 &&
                hits.length > limit
              ) {
                e.preventDefault();
                extend(limit + 40);
                requestAnimationFrame(() => reveal(cursor + 1));
                return;
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                reveal(
                  e.key === "ArrowDown"
                    ? Math.min(cursor + 1, visible.length - 1)
                    : cursor < 0
                      ? visible.length - 1
                      : Math.max(0, cursor - 1),
                );
              }
              if (e.key === "Enter" && (cursor >= 0 || !empty)) {
                e.preventDefault();
                select(visible[Math.max(cursor, 0)]);
              }
            }}
          />
        </div>
        <button
          className="soft"
          aria-label="组合筛选"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <SlidersHorizontal />
          筛选{count ? " · " + count : ""}
        </button>
        <button
          className="find-action"
          aria-label="快捷操作"
          title="快捷操作（在空搜索框按 >）"
          onClick={() => showQuick(true)}
        >
          <Terminal />
          <span>快捷操作</span>
        </button>
      </div>
      <div className="find-shortcuts">
        {shortcuts.map((s) => (
          <button
            key={s}
            aria-pressed={s === shortcut}
            onClick={() => update({ shortcut: s === shortcut ? "" : s })}
          >
            {s}
          </button>
        ))}
      </div>
      {control}
      {hasPdfs && (
        <div className="file-search">
          <button
            type="button"
            onClick={() =>
              setPdfScope({ items: data.items, cache: data.cache })
            }
          >
            搜索本机 PDF 正文
          </button>
          <small>跨文档查找，按页打开</small>
        </div>
      )}
      {expanded && (
        <div className="find-filters">
          <div>
            <select
              aria-label="搜索类型"
              value={kind}
              onChange={(e) => update({ kind: e.target.value })}
            >
              <option value="">全部类型</option>
              {[...kinds, "时间记录"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select
              aria-label="搜索状态"
              value={state}
              onChange={(e) => update({ state: e.target.value })}
            >
              <option value="">全部状态</option>
              {states.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select
              aria-label="搜索方向"
              value={dir}
              onChange={(e) => update({ dir: e.target.value })}
            >
              <option value="">全部方向</option>
              {directions.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <select
              aria-label="创建或记录时间"
              value={period}
              onChange={(e) => update({ period: Number(e.target.value) })}
            >
              <option value="0">全部时间</option>
              <option value="1">今天</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
            </select>
          </div>
          <small>按创建日或实践日筛选。时间记录使用关联任务当前的标签。</small>
          {!!catalog.length && (
            <div className="tag-options">
              <span>同时包含</span>
              {catalog.map(({ name, count }) => (
                <button
                  key={name}
                  aria-pressed={tags.includes(name)}
                  onClick={() => toggle(name)}
                >
                  #{name} · {count}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {!expanded && count > 0 && (
        <div className="tag-options">
          {[
            kind,
            state,
            dir,
            period ? (period === 1 ? "今天" : "近 " + period + " 天") : "",
            ...tags.map((t) => "#" + t),
          ]
            .filter(Boolean)
            .map((name, i) => (
              <span key={i}>{name}</span>
            ))}
        </div>
      )}
      {empty && (
        <div className="find-commands">
          {actions
            .filter(
              (c) =>
                c.type === "action" &&
                ["快速记录", "快速收藏", "新增待办", "补记"].includes(c.name),
            )
            .map((c) => (
              <button key={c.name} onClick={() => command(c)}>
                <ArrowUpRight size={14} />
                {c.name}
              </button>
            ))}
        </div>
      )}
      <div className="find-total">
        <small aria-live="polite">
          {hits.length} 条结果
          {empty && recent.length > 0 ? " · 最近访问优先" : ""}
        </small>
        {!empty && (
          <button onClick={() => update(initialFilters)}>清空条件</button>
        )}
      </div>
      <div className="find-results" ref={results}>
        {visible.map((h, i) => (
          <button
            key={h.key}
            data-current={i === cursor}
            onClick={() => select(h)}
          >
            <span>{h.kind}</span>
            <div>
              <b>{h.record.title}</b>
              {matchedFiles.has(h.key) && (
                <small className="find-meta">
                  正文命中 · {matchedFiles.get(h.key)}
                </small>
              )}
              {h.body && <small>{excerpt(h.body, query)}</small>}
              <small className="find-meta">
                {[
                  h.state,
                  h.details,
                  h.labels.length &&
                    (h.kind === "时间记录" ? "任务标签 " : "") +
                      h.labels.map((t) => "#" + t).join(" "),
                  h.record.demo && "示例",
                  empty && recent.includes(h.key) && "最近访问",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
          </button>
        ))}
        {!hits.length && <p>没有匹配的内容。试试减少关键词或清空条件。</p>}
        {hits.length > limit && (
          <button className="soft" onClick={() => extend(limit + 40)}>
            显示更多（余 {hits.length - limit} 条）
          </button>
        )}
      </div>
    </div>
  );
}
