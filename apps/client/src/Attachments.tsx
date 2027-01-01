import { useMemo, useState } from "react";
import { Images, Download, ChevronDown } from "lucide-react";
import type { Data, Item, Snapshot } from "./model";
import { inventory } from "./imageParts";
import { fitsAttachments, snapshot, LIMIT } from "./backup";
import {
  bytesOf,
  bytes,
  fileInventory,
  separateFiles,
  originalSize,
  workspaceLimit,
} from "./files";
import { androidSaveAvailable, saveDocument } from "./downloadFile";
import { SpaceOverview } from "./SpaceOverview";
import { CacheSettings } from "./FileCache";
import { FileCenter, type ReadSizes } from "./FileCenter";

export function Attachments({
  data,
  open,
  saved,
  automatic,
  readSizes,
  save,
  migrate,
}: {
  data: Data;
  readSizes: ReadSizes;
  save: (item: Item) => boolean | undefined;
  saved: boolean;
  automatic: boolean;
  migrate: (items: Item[]) => void;
  open: (item: Item) => void;
}) {
  const [imageMessage, reportImage] = useState("");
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
            originals: originalSize(data.items),
            bytes: new Blob([JSON.stringify(snapshot(data))]).size,
          }
        : null,
    [expanded, data],
  );
  const legacy =
    stats?.files.rows.filter(({ file }) => "body" in file).length ?? 0;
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
        附件、图片与存储
        <ChevronDown size={17} />
      </summary>
      {stats && (
        <>
          <div className="media-total">
            {(stats.images.length > 0 || !stats.files.count) && (
              <>
                <b>
                  {stats.images.length} 张图片 · 引用 {stats.count} 次
                </b>
                <span>去重后约 {bytes(stats.size)}</span>
              </>
            )}
            {stats.files.count > 0 && (
              <>
                <b>
                  {stats.files.count} 个附件 · 引用 {stats.files.rows.length} 次
                </b>
                <span>去重后约 {bytes(stats.files.size)}</span>
              </>
            )}
            {stats.originals > 0 && (
              <>
                <div>
                  <span>当前条目的独立原件</span>
                  <strong>{bytes(stats.originals)} / 128 MiB</strong>
                </div>
                <progress
                  aria-label="独立原件大小"
                  value={stats.originals}
                  max={workspaceLimit}
                />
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
              同一原件只计一次，释放本机副本不会降低工作区用量。旧附件和内嵌图片计入快照。
              {stats.bytes > LIMIT * 0.9
                ? "接近或超出传输上限，请先下载原图和附件，再从来源条目中整理。"
                : ""}
            </small>
          </div>
          <SpaceOverview data={data} saved={saved} />
          <CacheSettings />
          {legacy > 0 && (
            <Migrate
              data={data}
              count={legacy}
              saved={saved}
              automatic={automatic}
              apply={migrate}
            />
          )}
          {stats.files.count > 0 && (
            <FileCenter
              rows={stats.files.rows}
              data={data}
              open={open}
              save={save}
              saved={saved}
              readSizes={readSizes}
            />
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
              {imageMessage && <p role="status">{imageMessage}</p>}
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
                      onClick={async (e) => {
                        if (!androidSaveAvailable()) return;
                        e.preventDefault();
                        reportImage("");
                        try {
                          const file = new Blob([
                            bytesOf(atob(i.src.slice(i.src.indexOf(",") + 1))),
                          ]);
                          if (
                            (await saveDocument(
                              e.currentTarget.download,
                              file,
                            )) === "saved"
                          )
                            reportImage("已另存原图");
                        } catch (e) {
                          reportImage(
                            e instanceof Error
                              ? e.message
                              : "原图未能保存，请重试",
                          );
                        }
                      }}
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

function Migrate({
  data,
  count,
  saved,
  automatic,
  apply,
}: {
  data: Snapshot;
  count: number;
  saved: boolean;
  automatic: boolean;
  apply: (items: Item[]) => void;
}) {
  const [preview, stage] = useState<{
    current: Snapshot;
    items: Item[];
    size: number;
  } | null>(null);
  const [busy, working] = useState(false);
  const [error, fail] = useState("");
  async function prepare() {
    working(true);
    fail("");
    try {
      const items = await separateFiles(data.items);
      const next = { ...snapshot(data), items };
      if (!fitsAttachments(data, next))
        throw Error("迁移后的工作区快照超出限制，请先整理条目。");
      stage({
        current: data,
        items,
        size: new Blob([JSON.stringify(next)]).size,
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : "旧附件读取失败，未更改工作区");
    } finally {
      working(false);
    }
  }
  return (
    <div className="media-total">
      <b>{count} 个旧附件仍保存在快照中</b>
      {automatic ? (
        <small>暂停自动同步后可迁移旧附件。请先升级同步服务和其他设备。</small>
      ) : preview?.current === data ? (
        <>
          <small>
            迁移后快照约 {bytes(preview.size)}，独立原件共{" "}
            {bytes(originalSize(preview.items))}
            。保留文件名和来源，回收站保持原样。
          </small>
          <small>
            将替换上一次的本机回退点。请先导出备份并升级同步服务和其他设备。
          </small>
          <div className="actions">
            <button type="button" className="soft" onClick={() => stage(null)}>
              取消迁移
            </button>
            <button
              type="button"
              className="primary"
              disabled={!saved}
              onClick={() => apply(preview.items)}
            >
              确认迁移旧附件
            </button>
          </div>
        </>
      ) : (
        <>
          {preview && <small>工作区已变化，请重新预览。</small>}
          <button
            type="button"
            className="soft"
            disabled={busy || !saved}
            onClick={prepare}
          >
            {busy ? "正在核对原件…" : "预览迁移旧附件"}
          </button>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
