import { useMemo, useState } from "react";
import { fitsAttachments } from "./backup";
import { FileList } from "./FileFields";
import { ArchiveRestore, Trash2, ListChecks, Search } from "lucide-react";
import { noteText } from "./library";
import { fold } from "./tags";
import {
  kinds,
  duration,
  type Item,
  type Data,
  type Deleted,
  type Log,
} from "./model";
import { discard, protectedIds, recycle, restore, retention } from "./trash";
import "./trash.css";

type Row = {
  key: string;
  content: Item | Log;
  entry?: Deleted;
  locked?: boolean;
};
type Action = "移入回收站" | "恢复所选" | "彻底删除";
export type BatchPlan = { base: Data; rows: Row[]; action: Action };
const kind = (i: Item | Log) => ("kind" in i ? i.kind : "时间记录");
const stamp = (n: number) =>
  new Date(n).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const detail = (i: Item | Log) =>
  "kind" in i
    ? [
        i.kind,
        i.dir,
        i.files?.length ? i.files.length + " 个附件" : null,
        i.skipped ? "已跳过" : i.done ? "已完成" : null,
        i.archived ? "已归档" : null,
        i.demo ? "示例" : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "时间记录 · " + stamp(i.time) + " · " + duration(i.sec);

export function TrashView({
  data,
  now,
  preview,
}: {
  data: Data;
  now: number;
  preview: (plan: BatchPlan) => void;
}) {
  const [manage, mode] = useState(false);
  const [query, search] = useState("");
  const [filter, choose] = useState("");
  const [older, age] = useState(false);
  const [selection, select] = useState<Set<Item | Log>>(new Set());
  const [limit, more] = useState(50);
  const trash = data.trash ?? [];
  const protectedItems = protectedIds(data);
  const rows: Row[] = manage
    ? [
        ...data.items.map((content) => ({
          key: "item/" + content.id,
          content,
          locked: protectedItems.has(content.id),
        })),
        ...data.logs.map((content) => ({ key: "log/" + content.id, content })),
      ]
    : trash.map((entry) => ({
        key: entry.key,
        content: "item" in entry ? entry.item : entry.log,
        entry,
      }));
  const needle = fold(query.trim());
  const result = rows.filter(
    ({ content: i, entry }) =>
      (!filter || kind(i) === filter) &&
      (!older || (entry && now - entry.at >= retention)) &&
      (!needle ||
        fold(i.title).includes(needle) ||
        ("kind" in i &&
          i.files?.some((file) => fold(file.name).includes(needle))) ||
        fold(noteText(i.note)).includes(needle)),
  );
  const eligible = result.filter((r) => !r.locked);
  const picked = eligible.filter((r) => selection.has(r.content));
  const all = picked.length > 0 && eligible.length === picked.length;
  function reset() {
    select(new Set());
    more(50);
  }
  function change(active: boolean) {
    mode(active);
    search("");
    choose("");
    age(false);
    reset();
  }
  function request(action: Action) {
    preview({ base: data, rows: picked, action });
  }
  return (
    <section className="trash-view">
      <div className="trash-tabs">
        <button aria-pressed={!manage} onClick={() => change(false)}>
          <ArchiveRestore />
          已删除 · {trash.length}
        </button>
        <button aria-pressed={manage} onClick={() => change(true)}>
          <ListChecks />
          批量管理
        </button>
      </div>
      <p>
        {manage
          ? "选择工作区内的条目或时间记录。移除任务会保留它的时间记录，正在计时的任务和所属项目受保护。"
          : "本机删除和同步移除的个人内容保存在这里。回收站仅在本机保留，不随工作区导出。满 30 天可筛选清理，不会自动删除。"}
      </p>
      <div className="trash-filters">
        <div>
          <Search />
          <input
            type="search"
            aria-label="搜索标题、备注或文件名"
            placeholder="搜索标题、备注或文件名"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              reset();
            }}
          />
        </div>
        <select
          aria-label="筛选类型"
          value={filter}
          onChange={(e) => {
            choose(e.target.value);
            reset();
          }}
        >
          <option value="">全部类型</option>
          {[...kinds, "时间记录"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        {!manage && (
          <label>
            <input
              type="checkbox"
              checked={older}
              onChange={(e) => {
                age(e.target.checked);
                reset();
              }}
            />
            已满 30 天
          </label>
        )}
      </div>
      {result.length > 0 ? (
        <>
          <div className="trash-actions">
            <label>
              <input
                type="checkbox"
                checked={all}
                disabled={!eligible.length}
                onChange={() =>
                  select(new Set(all ? [] : eligible.map((r) => r.content)))
                }
              />
              全选筛选结果
            </label>
            <small>
              已选 {picked.length} / {eligible.length}
            </small>
            <div>
              {!manage && (
                <button
                  disabled={!picked.length}
                  className="trash-danger"
                  onClick={() => request("彻底删除")}
                >
                  <Trash2 />
                  彻底删除
                </button>
              )}
              <button
                disabled={!picked.length}
                className="primary"
                onClick={() => request(manage ? "移入回收站" : "恢复所选")}
              >
                {manage ? "移入回收站" : "恢复所选"}
              </button>
            </div>
          </div>
          {result.slice(0, limit).map(({ content: i, key, entry, locked }) => (
            <div className="trash-entry" key={key}>
              <label className="trash-row">
                <input
                  type="checkbox"
                  aria-label={"选择 " + i.title}
                  disabled={locked}
                  checked={!locked && selection.has(i)}
                  onChange={() => {
                    const next = new Set(selection);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    select(next);
                  }}
                />
                <span>
                  <b>{i.title}</b>
                  <small>
                    {detail(i)}
                    {locked && " · 专注中，暂不可移除"}
                  </small>
                  {i.note && (
                    <small className="trash-note">
                      {i.note.slice(0, 140).replace(/data:image.*/, "[图片]")}
                    </small>
                  )}
                </span>
                {entry && (
                  <small>
                    {entry.remote ? "同步移除" : "本机删除"} · {stamp(entry.at)}
                  </small>
                )}
              </label>
              {"kind" in i && i.files && <FileList files={i.files} />}
            </div>
          ))}
          {result.length > limit && (
            <button className="soft" onClick={() => more(limit + 50)}>
              显示更多（余 {result.length - limit} 项）
            </button>
          )}
        </>
      ) : (
        <div className="trash-empty">
          <ArchiveRestore size={30} />
          <b>{!rows.length && !manage ? "回收站是空的" : "没有匹配的内容"}</b>
          {!rows.length && !manage && (
            <small>需要一次整理多项内容时，可以切换到「批量管理」。</small>
          )}
        </div>
      )}
    </section>
  );
}

function operation(plan: BatchPlan) {
  const { base, rows, action } = plan;
  const entries = rows.flatMap((r) => (r.entry ? [r.entry] : []));
  if (action === "恢复所选") {
    const restored = restore(base, entries);
    if (!fitsAttachments(base, restored.data))
      throw Error(
        "恢复后将超出原件或快照的容量限制，可先在回收站下载附件，再减少所选条目或整理工作区",
      );
    return restored;
  }
  if (action === "彻底删除")
    return { data: discard(base, entries), warnings: [] };
  const items = rows.flatMap((r) => ("kind" in r.content ? [r.content] : []));
  const logs = rows.flatMap((r) => ("sec" in r.content ? [r.content] : []));
  const data = recycle(base, items, logs);
  const saved = new Set(base.items);
  const count = data.items.filter((i) => !saved.has(i)).length;
  return {
    data,
    warnings: count ? ["另有 " + count + " 个条目将解除项目或内容关联。"] : [],
  };
}

export function TrashPreview({
  plan,
  current,
  apply,
  close,
}: {
  plan: BatchPlan;
  current: Data;
  apply: (data: Data) => void;
  close: () => void;
}) {
  const { rows, action } = plan;
  const logs = rows.flatMap((r) => ("sec" in r.content ? [r.content] : []));
  const files = rows.reduce(
    (count, { content }) =>
      count + ("kind" in content ? (content.files?.length ?? 0) : 0),
    0,
  );
  const [reviewed, review] = useState(false);
  const purge = action === "彻底删除";
  const [failure, fail] = useState("");
  const { warnings, error } = useMemo(() => {
    try {
      if (current !== plan.base) throw Error("工作区已变化，请重新选择");
      return { warnings: operation(plan).warnings, error: "" };
    } catch (e) {
      return { warnings: [], error: (e as Error).message };
    }
  }, [current, plan]);
  const problem = failure || error;
  return (
    <div className="trash-preview">
      <b>
        {rows.length - logs.length} 个条目 · {logs.length} 条时间记录
        {files > 0 && " · " + files + " 个附件"}
        {logs.length > 0 &&
          " · " + duration(logs.reduce((n, l) => n + l.sec, 0))}
      </b>
      <ul>
        {rows.map((r) => (
          <li key={r.key}>
            {r.content.title}
            <small>{detail(r.content)}</small>
          </li>
        ))}
      </ul>
      <p>
        {purge &&
          files > 0 &&
          "所选条目的附件也将被彻底删除。如需保留，请先取消并下载原件。"}
        {purge
          ? "仅清除本机回收站副本，已有的备份和历史版本不受影响。"
          : "工作区变更会在下次同步时传到其他设备。时间记录独立于任务，增减记录会更新统计。"}
      </p>
      {warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      {problem && <p role="alert">{problem}。本批次未执行。</p>}
      {purge && (
        <label>
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) => review(e.target.checked)}
          />
          我知道删除后无法从本机回收站恢复
        </label>
      )}
      <footer>
        <button onClick={close}>取消</button>
        <button
          className={purge ? "trash-danger" : "primary"}
          disabled={!!problem || (purge && !reviewed)}
          onClick={() => {
            try {
              if (current !== plan.base)
                throw Error("工作区已变化，请重新选择");
              // An active timer may now overlap a record that was safe at preview time.
              apply(operation(plan).data);
            } catch (e) {
              fail((e as Error).message);
            }
          }}
        >
          确认{action}
        </button>
      </footer>
    </div>
  );
}
