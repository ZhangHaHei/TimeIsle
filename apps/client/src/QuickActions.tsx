import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  History,
  Lock,
  CornerDownLeft,
  Plus,
  Search,
  Terminal,
} from "lucide-react";
import { commandMatches, type Command } from "./commands";
import "./quickActions.css";

function actionIcon(cmd: Command) {
  if (cmd.type === "page") return <ArrowUpRight />;
  if (cmd.name === "私人日记") return <Lock />;
  if (cmd.name === "历史复盘") return <History />;
  if (cmd.name === "使用指南") return <BookOpen />;
  return <Plus />;
}

export function QuickActions({
  actions,
  run,
  back,
  nested = false,
}: {
  actions: Command[];
  run: (cmd: Command) => void;
  back: () => void;
  nested?: boolean;
}) {
  const id = useId();
  const [query, write] = useState("");
  const [cursor, highlight] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const matches = commandMatches(actions, query);
  const selected = Math.min(cursor, matches.length - 1);
  useLayoutEffect(() => {
    input.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (selected === 0 && list.current) list.current.scrollTop = 0;
    else list.current?.children[selected]?.scrollIntoView({ block: "nearest" });
  }, [selected, query]);

  return (
    <div
      className="quick-actions"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey) return;
        if (
          (nested && e.key === "Escape") ||
          ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")
        ) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) back();
        }
      }}
    >
      <div className="quick-head">
        <label>
          <Terminal aria-hidden="true" />
          <input
            data-focus
            ref={input}
            value={query}
            autoComplete="off"
            placeholder="输入操作或页面名称"
            role="combobox"
            aria-label="查找快捷操作"
            aria-expanded="true"
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={
              selected >= 0 ? id + "-" + selected : undefined
            }
            onChange={(e) => {
              write(e.target.value);
              highlight(0);
            }}
            onKeyDown={(e) => {
              if (
                e.nativeEvent.isComposing ||
                e.keyCode === 229 ||
                e.altKey ||
                e.ctrlKey ||
                e.metaKey
              )
                return;
              if (e.key === "Backspace" && !query && nested) {
                e.preventDefault();
                back();
                return;
              }
              if (!matches.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                highlight(
                  (selected +
                    (e.key === "ArrowDown" ? 1 : -1) +
                    matches.length) %
                    matches.length,
                );
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (!e.repeat) run(matches[selected]);
              }
            }}
          />
        </label>
        <button className="soft" aria-label="返回内容搜索" onClick={back}>
          <Search aria-hidden="true" />
          <span>搜内容</span>
        </button>
      </div>
      <div className="quick-info">
        <small aria-live="polite">{matches.length} 个操作</small>
        <small>↑ ↓ 选择　Enter 打开</small>
      </div>
      <div
        className="quick-list"
        id={id}
        ref={list}
        role="listbox"
        aria-label="快捷操作列表"
      >
        {matches.map((cmd, i) => (
          <button
            type="button"
            key={cmd.type + cmd.name}
            id={id + "-" + i}
            role="option"
            aria-label={cmd.name}
            aria-selected={selected === i}
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(cmd)}
          >
            {actionIcon(cmd)}
            <div>
              <strong>{cmd.name}</strong>
              <small>{cmd.hint}</small>
            </div>
            {selected === i && <CornerDownLeft aria-hidden="true" />}
          </button>
        ))}
      </div>
      {!matches.length && (
        <p className="empty">
          没有符合的操作。可以试试「笔记」「周报」或「同步」。
        </p>
      )}
      <small className="quick-tip">打开页面或草稿，草稿需手动保存。</small>
    </div>
  );
}
