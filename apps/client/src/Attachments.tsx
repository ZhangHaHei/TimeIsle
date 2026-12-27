import { useMemo, useState } from "react";
import { Images, Download, ChevronDown } from "lucide-react";
import type { Item, Snapshot } from "./model";
import { inventory } from "./imageParts";
import { snapshot, LIMIT } from "./backup";
import { bytes, fileInventory } from "./files";
import { FileRow } from "./FileFields";
import { fold } from "./tags";

function FileInventory({
  rows,
  open,
}: {
  rows: ReturnType<typeof fileInventory>["rows"];
  open: (item: Item) => void;
}) {
  const [query, search] = useState("");
  const [limit, show] = useState(8);
  const term = fold(query.trim());
  const visible = rows.filter(
    ({ file, owner }) =>
      !term ||
      fold(file.name).includes(term) ||
      fold(owner.title).includes(term),
  );
  return (
    <div className="file-inventory">
      <b>资料附件</b>
      <small className="file-compatibility">
        同步附件需先升级服务和其他设备，旧版无法同步含附件的工作区。
      </small>
      <input
        type="search"
        aria-label="按文件名或来源查找附件"
        placeholder="搜索文件名或来源标题"
        value={query}
        onChange={(e) => {
          search(e.target.value);
          show(8);
        }}
      />
      <small>按文件大小排列 · 每次引用保留原文件名</small>
      {visible.length === 0 && <p>没有匹配的附件。</p>}
      <ul className="file-list">
        {visible.slice(0, limit).map(({ owner, file }, n) => (
          <FileRow key={n + "/" + owner.id} file={file}>
            <button type="button" className="title" onClick={() => open(owner)}>
              {owner.kind} · {owner.title}
            </button>
          </FileRow>
        ))}
      </ul>
      {limit < visible.length && (
        <button type="button" className="soft" onClick={() => show(limit + 8)}>
          查看更多附件
        </button>
      )}
    </div>
  );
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
            files: fileInventory(data.items),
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
            {stats.files.count > 0 && (
              <>
                <b>
                  {stats.files.count} 个附件 · 引用 {stats.files.rows.length} 次
                </b>
                <span>去重后约 {bytes(stats.files.size)}</span>
              </>
            )}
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
              备份保留原图、附件和重复引用，文件会略大于快照。
              {stats.bytes > LIMIT * 0.9
                ? "接近或超出传输上限，请先下载原图和附件，再从来源条目中整理。"
                : ""}
            </small>
          </div>
          {stats.files.count > 0 && (
            <FileInventory rows={stats.files.rows} open={open} />
          )}
          {stats.images.length > 0 ? (
            <>
              {stats.files.count > 0 && <b>配图与笔记内嵌图片</b>}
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
            !stats.files.count && (
              <p>这里会列出条目中的附件、配图和笔记内嵌图片。</p>
            )
          )}
        </>
      )}
    </details>
  );
}
