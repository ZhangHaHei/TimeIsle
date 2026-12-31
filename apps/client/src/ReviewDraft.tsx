import { useEffect, useImperativeHandle, useState, type Ref } from "react";
import { Download, NotebookPen } from "lucide-react";
import { exportNote } from "./library";
import type { Snapshot, Item } from "./model";
import { reviewFacts, type ReviewScope } from "./reviewFacts";
import {
  prepareReview,
  reviewNote,
  reviewAction,
  reviewText,
  type ReviewSection,
} from "./reviewWriting";
import "./reviewDraft.css";

export type DraftGuard = { canClose: () => boolean };

function DetailChoice({
  section,
  picked,
  change,
}: {
  section: ReviewSection;
  picked: ReadonlySet<number>;
  change: (ids: Set<number>) => void;
}) {
  const { label, lines } = section;
  const [expanded, expand] = useState(false);
  const some = picked.size > 0;
  return (
    <div className="review-option">
      <div>
        <label>
          <input
            type="checkbox"
            checked={some}
            disabled={!lines.length}
            ref={(node) => {
              if (node) node.indeterminate = some && picked.size < lines.length;
            }}
            onChange={() => change(some ? new Set() : new Set(lines.keys()))}
          />
          {label}{" "}
          <small>
            {some ? picked.size + "/" : ""}
            {lines.length}
          </small>
        </label>
        {lines.length > 0 && (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={"逐条选择" + label}
            onClick={() => expand(!expanded)}
          >
            {expanded ? "收起" : "逐条选"}
          </button>
        )}
      </div>
      {expanded && (
        <div className="review-lines">
          {lines.map((line, i) => (
            <label key={i}>
              <input
                type="checkbox"
                checked={picked.has(i)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(i);
                  else next.delete(i);
                  change(next);
                }}
              />
              <span>{line}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReviewDraft({
  data,
  scope,
  save,
  close,
  guard,
}: {
  data: Snapshot;
  scope: ReviewScope;
  save: (note: Item, action?: Item) => void;
  close: () => void;
  guard: Ref<DraftGuard>;
}) {
  // Keep the same facts even if the clock crosses the day boundary while writing.
  const [paper] = useState(() =>
    prepareReview(reviewFacts(data, scope), scope),
  );
  const [selected, select] = useState(() =>
    paper.sections.map(() => new Set<number>()),
  );
  const [reflection, write] = useState({
    thoughts: "",
    interruption: "",
    next: "",
  });
  const [plan, planAfterSave] = useState(false);
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const text = reviewText(paper, selected, reflection);
  const dirty =
    Object.values(reflection).some(Boolean) || selected.some((s) => s.size > 0);

  useImperativeHandle(
    guard,
    () => ({
      canClose: () =>
        !busy &&
        (!dirty || window.confirm("放弃当前复盘草稿？已导出的文件会保留。")),
    }),
    [busy, dirty],
  );
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, dirty]);

  async function download() {
    if (busy) return;
    wait(true);
    say("");
    try {
      const state = await exportNote(reviewNote(paper, text));
      say(
        state === "saved"
          ? "已另存 Markdown 文件"
          : state === "cancel"
            ? "已取消导出，草稿保留"
            : "已请求导出，请检查文件是否保存成功",
      );
    } catch (e) {
      say(
        e instanceof Error && e.name === "AbortError"
          ? "已取消导出，草稿保留"
          : "导出未完成，草稿保留。请检查保存位置和可用空间后重试。",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <div className="review-draft">
      <div className="review-caption">
        <strong>{paper.title}</strong>
        <span>{paper.comparisonLine}</span>
        <small>
          {scope.selected || "全部方向"} · {scope.hour} 点换日
        </small>
      </div>
      <fieldset disabled={busy} onChange={() => say("")}>
        <legend>带入哪些明细</legend>
        <small>
          默认只写汇总数字。可以逐条选，记录备注和笔记正文不会带入。
        </small>
        {paper.sections.map((section, idx) => (
          <DetailChoice
            key={section.label}
            section={section}
            picked={selected[idx]}
            change={(set) =>
              select((current) =>
                current.map((prior, i) => (i === idx ? set : prior)),
              )
            }
          />
        ))}
        <label>
          我的回顾
          <textarea
            rows={3}
            placeholder="哪些事有进展？有什么想留给自己？"
            value={reflection.thoughts}
            onChange={(e) => write({ ...reflection, thoughts: e.target.value })}
          />
        </label>
        <label>
          中断原因
          <textarea
            rows={2}
            placeholder="有需要再写"
            value={reflection.interruption}
            onChange={(e) =>
              write({ ...reflection, interruption: e.target.value })
            }
          />
        </label>
        <label>
          下一步
          <textarea
            rows={2}
            placeholder="写一个想做的小动作，不会自动创建待办"
            value={reflection.next}
            onChange={(e) => {
              write({ ...reflection, next: e.target.value });
              if (!e.target.value.trim()) planAfterSave(false);
            }}
          />
        </label>
      </fieldset>
      <strong>核对草稿</strong>
      <pre className="review-preview" tabIndex={0} aria-label="Markdown 原文">
        {text}
      </pre>
      <small>
        草稿仅在当前窗口保留。导出的文件未加密。存为普通笔记后，可被搜索、备份和同步。
      </small>
      {reflection.next.trim() && (
        <div className="review-option">
          <label>
            <input
              type="checkbox"
              checked={plan}
              disabled={busy}
              onChange={(e) => planAfterSave(e.target.checked)}
            />
            保存笔记后打开待办草稿
          </label>
          {plan && (
            <small>
              取「下一步」首行作为标题，关联这篇笔记。在待办里核对日期并保存后才加入计划。
            </small>
          )}
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          取消
        </button>
        <button
          type="button"
          className="soft"
          disabled={busy}
          onClick={download}
        >
          <Download />
          导出 Markdown
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => {
            const note = reviewNote(paper, text);
            save(
              note,
              plan ? reviewAction(note.id, paper, reflection.next) : undefined,
            );
          }}
        >
          <NotebookPen />
          存为普通笔记
        </button>
      </footer>
    </div>
  );
}
