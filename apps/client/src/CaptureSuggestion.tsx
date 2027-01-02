import { useEffect, useState } from "react";
import type { Item } from "./model";
import { quickIntent, undoIntent, type Applied } from "./quickIntent";

export function CaptureSuggestion({
  draft,
  update,
  now,
  busy,
}: {
  draft: Item;
  update: (patch: Partial<Item>) => void;
  now: number;
  busy: boolean;
}) {
  const [applied, setApplied] = useState<Applied>();
  const [changed, mark] = useState(false);
  useEffect(() => {
    if (draft.kind !== "待办") setApplied(undefined);
  }, [draft.kind]);
  useEffect(() => mark(false), [draft.title, now]);
  if (applied && draft.kind === "待办") {
    return (
      <div
        className="capture-hint"
        data-new="true"
        role="group"
        aria-label="待办草稿"
      >
        <b>已带入草稿，可继续修改</b>
        <small>原文已保留在备注中。保存后才生效。</small>
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            const step = e.currentTarget.form?.querySelector<HTMLInputElement>(
              'input[name="newStep"]',
            );
            update(undoIntent(draft, applied, !!step?.value.trim()));
            setApplied(undefined);
          }}
        >
          撤销带入
        </button>
      </div>
    );
  }
  const suggestion = quickIntent(draft, now);
  if (!suggestion) return null;
  if (suggestion.conflict)
    return (
      <small role="status">识别的日期和已填日期不同，已保留手填内容。</small>
    );
  const { patch } = suggestion;
  return (
    <div
      className="capture-hint"
      data-new="true"
      role="group"
      aria-label="待办建议"
    >
      <b>待办建议 · {patch.title}</b>
      <small>
        {patch.date}
        {patch.remind
          ? " · " + patch.remind.slice(11) + " 提醒"
          : " · 未设提醒"}
        {patch.min ? " · " + patch.min + " 分钟" : ""}
      </small>
      <small>本机时间，保留已填内容和原文。保存后才生效。</small>
      <button
        type="button"
        disabled={busy || changed}
        onClick={() => {
          // A modal may remain open while the date changes or the suggested time passes.
          const current = quickIntent(draft, Date.now());
          if (
            !current ||
            current.conflict ||
            current.patch.date !== patch.date
          ) {
            mark(true);
            return;
          }
          setApplied(suggestion);
          update(patch);
        }}
      >
        带入待办草稿
      </button>
      {changed && <small role="status">时间已变化，请重新核对建议。</small>}
    </div>
  );
}
