import { useEffect, useRef, useState, type ReactNode } from "react";
import { DraftSpace } from "./SpaceOverview";
import { useFileCache } from "./FileCache";
import {
  Cloud,
  CloudDownload,
  ArrowUp,
  ArrowDown,
  Download,
  Paperclip,
  X,
} from "lucide-react";
import {
  addFiles,
  bytes,
  fileAccept,
  fileCount,
  fileSize,
  type ItemFile,
} from "./files";
import type { Item } from "./model";
import { downloadFile, SaveError } from "./downloadFile";
import { moveFile } from "./attachmentCenter";
import "./files.css";

export function FileRow({
  file,
  children,
  metadata,
  releasable,
  leading,
  controls,
  remove,
  busy,
}: {
  file: ItemFile;
  children?: ReactNode;
  metadata?: ReactNode;
  releasable?: boolean;
  leading?: ReactNode;
  controls?: ReactNode;
  remove?: () => void;
  busy?: boolean;
}) {
  const cache = useFileCache();
  const key = "sha256" in file ? file.sha256 : "";
  const remote = !!cache?.data.cache?.remote[key];
  const working = cache?.doing === key && !!key;
  async function transfer(action: "release" | "retrieve") {
    fail("");
    report("");
    try {
      await cache?.run(action, key);
    } catch (error) {
      fail((error as Error).message);
    }
  }
  const [failed, fail] = useState("");
  const [status, report] = useState("");
  const downloading = status === "正在保存…";
  useEffect(() => {
    fail("");
    report("");
  }, [key, remote]);
  return (
    <li className={controls ? "file-position" : undefined}>
      {leading}
      <div className="file-details">
        <bdi>{file.name}</bdi>
        {metadata ?? <small>{bytes(fileSize(file))}</small>}
        {children}
        {working && <small role="status">{cache?.message}</small>}
        {failed && <small role="alert">{failed}</small>}
        {status && <small role="status">{status}</small>}
      </div>
      {controls}
      {working ? (
        <button
          type="button"
          onClick={cache?.cancel}
          aria-label={"取消传输 " + file.name}
        >
          <X />
        </button>
      ) : remote ? (
        <button
          type="button"
          disabled={!cache?.ready}
          aria-label={"取回原件 " + file.name}
          title="取回并保留在本机"
          onClick={() => transfer("retrieve")}
        >
          <CloudDownload />
        </button>
      ) : (
        <>
          {releasable && (
            <button
              type="button"
              disabled={!cache?.ready}
              aria-label={"释放本机副本 " + file.name}
              title="释放本机副本"
              onClick={() => transfer("release")}
            >
              <Cloud />
            </button>
          )}
          <button
            type="button"
            aria-label={"下载附件 " + file.name}
            title="下载附件"
            disabled={downloading}
            onClick={async () => {
              fail("");
              report("正在保存…");
              try {
                const result = await downloadFile(file);
                report(result === "saved" ? "已另存附件" : "");
              } catch (e) {
                report("");
                fail(
                  e instanceof SaveError
                    ? e.message
                    : "无法取回原件，请检查本机存储或从备份恢复。",
                );
              }
            }}
          >
            <Download />
          </button>
        </>
      )}
      {remove && (
        <button
          type="button"
          disabled={busy}
          aria-label={"移除附件 " + file.name}
          title="移除附件"
          onClick={remove}
        >
          <X />
        </button>
      )}
    </li>
  );
}

export function FileList({
  files,
  remove,
  reorder,
  busy,
}: {
  files: ItemFile[];
  reorder?: (files: ItemFile[]) => void;
  remove?: (index: number) => void;
  busy?: boolean;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [position, announce] = useState("");
  function move(index: number, offset: number) {
    const to = index + offset;
    const next = moveFile(files, index, to);
    if (!reorder || next === files || busy) return;
    reorder(next);
    announce(
      next[to].name +
        " 已移到第 " +
        (to + 1) +
        " 位，共 " +
        files.length +
        " 个附件",
    );
    requestAnimationFrame(() => {
      const row = list.current?.children[to];
      const direction =
        to + offset < 0 || to + offset >= files.length ? -offset : offset;
      row
        ?.querySelector<HTMLButtonElement>('[data-offset="' + direction + '"]')
        ?.focus();
    });
  }
  return (
    <>
      <ul className="file-list" ref={list}>
        {files.map((file, index) => (
          <FileRow
            key={"sha256" in file ? file.sha256 : index + file.name}
            file={file}
            controls={
              reorder && files.length > 1 ? (
                <>
                  <button
                    type="button"
                    data-offset="-1"
                    aria-label={"上移附件 " + file.name}
                    title="上移附件"
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    data-offset="1"
                    aria-label={"下移附件 " + file.name}
                    title="下移附件"
                    disabled={busy || index === files.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown />
                  </button>
                </>
              ) : undefined
            }
            busy={busy}
            remove={remove && (() => remove(index))}
          />
        ))}
      </ul>
      {reorder && (
        <span role="status" className="file-sr">
          {position}
        </span>
      )}
    </>
  );
}

export function FileFields({
  item,
  update,
  onBusy,
}: {
  item: Item;
  update: (patch: Partial<Item>) => void;
  onBusy: (busy: boolean) => void;
}) {
  const cache = useFileCache();
  const picker = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [drag, highlight] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [message, report] = useState("");
  const files = item.files ?? [];

  async function choose(selected: File[]) {
    const input = picker.current;
    if (!selected.length || !input || busy) return;
    setBusy(true);
    onBusy(true);
    fail("");
    report("");
    try {
      const result = await addFiles(files, selected);
      if (picker.current !== input) return;
      if (result.files.length > files.length) update({ files: result.files });
      if (result.skipped)
        report("已跳过 " + result.skipped + " 个内容相同的附件。");
    } catch (e) {
      if (picker.current === input)
        fail((e as Error).message + "本次所选文件均未添加。");
    } finally {
      if (picker.current === input) {
        setBusy(false);
        onBusy(false);
      }
    }
  }

  return (
    <div
      className="file-fields"
      data-drag={drag}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = busy ? "none" : "copy";
        highlight(!busy);
      }}
      onDragLeave={(e) => {
        if (!(
          e.relatedTarget instanceof Node &&
          e.currentTarget.contains(e.relatedTarget)
        ))
          highlight(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        highlight(false);
        void choose(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        hidden
        ref={picker}
        type="file"
        multiple
        accept={fileAccept}
        aria-label="选择附件"
        disabled={busy}
        onChange={(e) => {
          const selected = Array.from(e.target.files ?? []);
          e.target.value = "";
          void choose(selected);
        }}
      />
      <div className="file-choose">
        <button
          ref={trigger}
          type="button"
          className="soft"
          disabled={busy || files.length >= fileCount}
          onClick={() => picker.current?.click()}
        >
          <Paperclip />
          添加附件
        </button>
        <small>
          {drag ? "松开添加 · " : <span>可拖入文件 · </span>}
          {files.length} / {fileCount} · 单个最多 64 MiB
        </small>
      </div>
      <small>PDF、DOCX、XLSX、PPTX、TXT、MD、PNG、JPEG、WebP</small>
      {files.length > 0 && (
        <>
          {cache && (
            <DraftSpace data={cache.data} ownerId={item.id} files={files} />
          )}
          <FileList
            files={files}
            busy={busy}
            reorder={(next) => {
              update({ files: next });
              report("");
            }}
            remove={(index) => {
              const remaining = files.filter((_, i) => i !== index);
              update({ files: remaining.length ? remaining : undefined });
              report("");
              fail("");
              requestAnimationFrame(() => trigger.current?.focus());
            }}
          />
          <small>
            同步附件需先升级服务和其他设备，旧版无法同步含附件的工作区。
          </small>
        </>
      )}
      <small role="status">{busy ? "正在读取附件…" : message}</small>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
