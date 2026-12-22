import { useMemo, useState } from "react";
import { Images, Download, ChevronDown } from "lucide-react";
import type { Item, Snapshot } from "./model";
import { inventory } from "./imageParts";
import { snapshot, LIMIT } from "./backup";

function bytes(size: number) {
  return size < 1024
    ? size + " B"
    : size < 1048576
      ? (size / 1024).toFixed(1) + " KiB"
      : (size / 1048576).toFixed(2) + " MiB";
}

export function Attachments({
  data,
  open,
}: {
  data: Snapshot;
  open: (item: Item) => void;
}) {
  const [expanded, expand] = useState(false);
  const [q, search] = useState("");
  const [multiple, filter] = useState(false);
  const [limit, show] = useState(8);
  const stats = useMemo(
    () =>
      expanded
        ? {
            ...inventory(data.items),
            bytes: new Blob([JSON.stringify(snapshot(data))]).size,
          }
        : null,
    [expanded, data],
  );
  const query = q.trim().toLowerCase();
  const visible =
    stats?.images.filter(
      (i) =>
        (!multiple || i.count > 1) &&
        (!query || i.owners.some((o) => o.title.toLowerCase().includes(query))),
    ) ?? [];
  return (
    <details
      className="attachments"
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary>
        <Images size={18} />
        图片与存储
        <ChevronDown size={17} />
      </summary>
      {stats && (
        <>
          <div className="media-total">
            <b>
              {stats.images.length} 张图片 · 引用 {stats.count} 次
            </b>
            <span>去重后约 {bytes(stats.size)}</span>
            <div>
              <span>工作区快照</span>
              <strong>{bytes(stats.bytes)} / 32 MiB</strong>
            </div>
            <progress
              aria-label="工作区快照大小"
              value={stats.bytes}
              max={LIMIT}
            />
            <small>
              备份保留所有原图和重复引用，文件会略大于快照。
              {stats.bytes > LIMIT * 0.9
                ? "接近或超出传输上限，请先下载原图，再从来源条目中整理。"
                : ""}
            </small>
          </div>
          {stats.images.length > 0 ? (
            <>
              <div className="media-filter">
                <input
                  type="search"
                  aria-label="按来源标题查找图片"
                  placeholder="搜索来源标题"
                  value={q}
                  onChange={(e) => {
                    search(e.target.value);
                    show(8);
                  }}
                />
                <button
                  aria-pressed={multiple}
                  className={multiple ? "primary" : "soft"}
                  onClick={() => {
                    filter(!multiple);
                    show(8);
                  }}
                >
                  多次引用
                </button>
              </div>
              <small>按原图大小排列 · 点击标题查看来源</small>
              {!visible.length && <p>没有匹配的图片。</p>}
              {visible.slice(0, limit).map((i, n) => {
                const ext = i.src.slice(11, i.src.indexOf(";"));
                return (
                  <div className="media-entry" key={n}>
                    <img loading="lazy" alt={"图片 " + (n + 1)} src={i.src} />
                    <div>
                      <b>
                        {ext.toUpperCase()} · {bytes(i.size)}
                      </b>
                      <small>引用 {i.count} 次</small>
                      {i.owners.map((o) => (
                        <button
                          className="title"
                          key={o.id}
                          onClick={() => open(o)}
                        >
                          {o.kind} · {o.title}
                        </button>
                      ))}
                    </div>
                    <a
                      href={i.src}
                      download={"TimeIsle-" + (n + 1) + "." + ext}
                      title="下载原图"
                      aria-label={"下载原图 " + (n + 1)}
                    >
                      <Download size={17} />
                    </a>
                  </div>
                );
              })}
              {limit < visible.length && (
                <button className="soft" onClick={() => show(limit + 8)}>
                  查看更多图片
                </button>
              )}
            </>
          ) : (
            <p>这里会列出收件箱、资料和笔记中保存的图片。</p>
          )}
        </>
      )}
    </details>
  );
}
