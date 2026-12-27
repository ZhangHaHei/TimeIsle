import { useRef, useState, type ReactNode } from "react";
import { Download, Paperclip, X } from "lucide-react";
import {
  addFiles,
  bytes,
  downloadFile,
  fileAccept,
  fileCount,
  fileSize,
  type ItemFile,
} from "./files";
import type { Item } from "./model";
import "./files.css";

export function FileRow({
  file,
  children,
  remove,
  busy,
}: {
  file: ItemFile;
  children?: ReactNode;
  remove?: () => void;
  busy?: boolean;
}) {
  const [failed, fail] = useState(false);
  return (
    <li>
      <div>
        <bdi>{file.name}</bdi>
        <small>{bytes(fileSize(file))}</small>
        {children}
        {failed && (
          <small role="alert">无法取回原件，请检查本机存储或从备份恢复。</small>
        )}
      </div>
      <button
        type="button"
        aria-label={"下载附件 " + file.name}
        title="下载附件"
        onClick={async () => {
          try {
            await downloadFile(file);
            fail(false);
          } catch {
            fail(true);
          }
        }}
      >
        <Download />
      </button>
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
  busy,
}: {
  files: ItemFile[];
  remove?: (index: number) => void;
  busy?: boolean;
}) {
  return (
    <ul className="file-list">
      {files.map((file, index) => (
        <FileRow
          key={index + file.name}
          file={file}
          busy={busy}
          remove={remove && (() => remove(index))}
        />
      ))}
    </ul>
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
          <FileList
            files={files}
            busy={busy}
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
