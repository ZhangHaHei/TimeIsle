import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Inbox,
  Link2,
  List,
  AlignLeft,
  Pencil,
  Type,
} from "lucide-react";
import { type Item } from "./model";
import {
  captureItems,
  inspectCapture,
  type CaptureDraft,
} from "./batchCapture";
import { parseTags, validTags } from "./tags";
import "./batchCapture.css";

export function BatchCapture({
  draft,
  change,
  items,
  save,
  close,
}: {
  draft: CaptureDraft;
  change: (d: CaptureDraft) => void;
  items: Item[];
  save: (rows: Item[]) => void;
  close: () => void;
}) {
  const [limit, more] = useState(30);
  const [editing, edit] = useState<{ index: number; value: string } | null>(
    null,
  );
  const rows = useMemo(() => inspectCapture(draft, items), [draft, items]);
  const count = rows.filter((r) => r.selected).length;
  const duplicates = rows.filter((r) => r.existing || r.repeat).length;
  const tags = parseTags(draft.tags);
  const invalid = !validTags(tags);
  function update(patch: Partial<CaptureDraft>) {
    change({ ...draft, ...patch });
  }
  function replace(text: string) {
    update({ text, choices: new Map() });
    more(30);
  }
  function commit() {
    if (editing) {
      if (!editing.value.trim()) return;
      const lines = draft.split
        ? draft.text.replace(/\r\n?/g, "\n").split("\n")
        : [draft.text];
      lines[editing.index] = editing.value.trim();
      const choices = new Map(draft.choices);
      choices.delete(editing.index);
      update({ text: lines.join("\n"), choices });
      edit(null);
      return;
    }
    if (!draft.preview) {
      if (rows.length && !invalid) update({ preview: true });
      return;
    }
    if (!invalid && count) save(captureItems(draft, items));
  }
  return (
    <form
      className="batch-capture"
      onSubmit={(e) => {
        e.preventDefault();
        commit();
      }}
    >
      {!draft.preview ? (
        <>
          <label>
            文字和链接
            <textarea
              data-focus
              rows={6}
              placeholder={
                "每行写一个想法或粘贴网址\n给阳台做个小书架\n木工教程 https://example.org/wood"
              }
              value={draft.text}
              onChange={(e) => replace(e.target.value)}
            />
          </label>
          <div className="capture-mode" role="group" aria-label="收件方式">
            {([true, false] as const).map((split) => (
              <button
                key={String(split)}
                type="button"
                aria-pressed={draft.split === split}
                onClick={() => {
                  if (split !== draft.split)
                    update({ split, choices: new Map() });
                }}
              >
                {split ? <List /> : <AlignLeft />}
                {split ? "按行拆分" : "保留整段"}
              </button>
            ))}
          </div>
          <small>
            {draft.split
              ? "跳过空行，可逐条修改、勾选。"
              : "首行作标题，其余文字保存在备注里。"}{" "}
            网址仅在本机识别。
          </small>
          <label>
            统一标签
            <input
              value={draft.tags}
              placeholder="可选，用空格或逗号分隔"
              onChange={(e) => update({ tags: e.target.value })}
            />
          </label>
          {invalid && (
            <p role="alert">最多 12 个标签，每个不超过 24 个字符。</p>
          )}
          <footer>
            <button type="button" onClick={close}>
              取消
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!rows.length || invalid}
            >
              预览{rows.length ? " · " + rows.length + " 条" : ""}
              <ArrowRight />
            </button>
          </footer>
        </>
      ) : (
        <>
          <div className="capture-summary">
            <b role="status">
              已选 {count} / {rows.length} 条
            </b>
            <button
              type="button"
              className="soft"
              disabled={!!editing}
              onClick={() => update({ choices: new Map() })}
            >
              只选新内容
            </button>
          </div>
          <small>
            {duplicates > 0
              ? "有 " + duplicates + " 条可能重复，勾选可另存一份。"
              : "保存后进入收件箱，可稍后整理。"}
            不会自动创建待办。
          </small>
          {tags.length > 0 && (
            <p className="capture-tags">
              {tags.map((t) => (
                <span key={t}>#{t}</span>
              ))}
            </p>
          )}
          <div className="capture-preview">
            {rows.slice(0, limit).map((row) => {
              const line = row.index + 1;
              return (
                <div
                  className="capture-row"
                  key={line}
                  data-selected={row.selected}
                >
                  {editing?.index === row.index ? (
                    <div className="capture-edit">
                      <label>
                        修改第 {line} 行
                        {draft.split ? (
                          <input
                            autoFocus
                            value={editing.value}
                            onChange={(e) =>
                              edit({ ...editing, value: e.target.value })
                            }
                          />
                        ) : (
                          <textarea
                            autoFocus
                            rows={4}
                            value={editing.value}
                            onChange={(e) =>
                              edit({ ...editing, value: e.target.value })
                            }
                          />
                        )}
                      </label>
                      <div>
                        <button type="button" onClick={() => edit(null)}>
                          取消修改
                        </button>
                        <button
                          type="submit"
                          className="soft"
                          disabled={!editing.value.trim()}
                        >
                          确定修改
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <label>
                        <input
                          type="checkbox"
                          checked={row.selected}
                          aria-label={"收取第 " + line + " 行"}
                          onChange={(e) =>
                            update({
                              choices: new Map(draft.choices).set(
                                row.index,
                                e.target.checked,
                              ),
                            })
                          }
                        />
                        <span>
                          <span className="capture-kind">
                            {row.url ? <Link2 /> : <Type />}第 {line} 行 ·{" "}
                            {row.url ? "链接" : "文字"}
                          </span>
                          <b>{row.title}</b>
                          {row.note && <small>{row.note}</small>}
                          {row.existing ? (
                            <strong>
                              已在{row.existing.kind} · {row.existing.title}
                            </strong>
                          ) : row.repeat ? (
                            <strong>与第 {row.repeat} 行重复</strong>
                          ) : null}
                          {row.review && (
                            <strong>未识别为单个链接，勾选按文字保存</strong>
                          )}
                        </span>
                      </label>
                      <button
                        type="button"
                        aria-label={"修改第 " + line + " 行"}
                        disabled={!!editing}
                        onClick={() =>
                          edit({ index: row.index, value: row.raw })
                        }
                      >
                        <Pencil />
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            {limit < rows.length && (
              <button
                type="button"
                className="soft"
                onClick={() => more(limit + 30)}
              >
                查看更多 · 还有 {rows.length - limit} 条
              </button>
            )}
          </div>
          <footer>
            <button
              type="button"
              disabled={!!editing}
              onClick={() => update({ preview: false })}
            >
              <ArrowLeft />
              返回编辑
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!!editing || !count || invalid}
            >
              <Inbox />
              存入收件箱 · {count}
            </button>
          </footer>
        </>
      )}
    </form>
  );
}
