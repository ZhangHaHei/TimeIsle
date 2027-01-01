import { useMemo, useState, useEffect, useRef } from "react";
import {
  ArrowUpDown,
  FileText,
  FileSpreadsheet,
  Image,
  Presentation,
  ShieldCheck,
  Search,
} from "lucide-react";
import type { Data, Item } from "./model";
import { bytes, groupOriginals, type ItemFile } from "./files";
import {
  category,
  types,
  initialFileFilters,
  selectFiles,
  releasableOriginals,
  syncedFiles,
  statusOf,
  verifyStored,
  type FileEntry,
  type Audit,
  type FileFilters,
  type Status,
} from "./attachmentCenter";
import { useFileCache } from "./FileCache";
import { FileList, FileRow } from "./FileFields";

export type ReadSizes = (keys: string[]) => Promise<Map<string, number>>;
function useAudit(
  items: Item[],
  saved: boolean,
  readSizes: ReadSizes,
  remote?: Record<string, number>,
) {
  const groups = useMemo(() => {
    const local = groupOriginals(items);
    for (const key of Object.keys(remote ?? {})) local.delete(key);
    return local;
  }, [items, remote]);
  const [result, record] = useState<{
    groups: typeof groups;
    values: Audit;
    full: boolean;
  } | null>(null);
  const [progress, tick] = useState<number | null>(null);
  const run = useRef<AbortController | null>(null);
  // An unrelated save (for example, switching themes) must not downgrade a full check.
  const checked = result?.groups === groups && result.full;
  useEffect(() => {
    const control = new AbortController();
    run.current = control;
    tick(null);
    if (saved && groups.size && !checked) {
      const keys = [...groups.keys()];
      void readSizes(keys)
        .then((values) => {
          if (!control.signal.aborted) record({ groups, values, full: false });
        })
        .catch(() => {
          if (!control.signal.aborted)
            record({
              groups,
              values: new Map(keys.map((k) => [k, "检查失败"])),
              full: false,
            });
        });
    }
    return () => run.current?.abort();
  }, [groups, saved, readSizes, checked]);
  async function verify() {
    run.current?.abort();
    const control = new AbortController();
    run.current = control;
    tick(0);
    const values = await verifyStored(groups, control.signal, tick);
    if (!control.signal.aborted && values) {
      record({ groups, values, full: true });
      tick(null);
    }
  }
  function cancel() {
    run.current?.abort();
    tick(null);
  }
  const current = result?.groups === groups && saved ? result : null;
  const problems = current
    ? [...groups].filter(
        ([key, refs]) => current.values.get(key) !== refs[0].size,
      ).length
    : 0;
  return {
    values: current?.values ?? null,
    full: current?.full ?? false,
    problems,
    count: groups.size,
    progress,
    verify,
    cancel,
  };
}

const statuses: Status[] = [
  "未下载",
  "仅本机",
  "待上传",
  "已同步",
  "缺件",
  "损坏",
  "检查失败",
];
function fileTone(status: Status) {
  if (status === "损坏" || status === "缺件" || status === "检查失败")
    return "error";
  if (status === "已同步") return "synced";
  return "local";
}

export function FileCenter({
  rows,
  data,
  open,
  save,
  saved,
  readSizes,
}: {
  rows: FileEntry[];
  data: Data;
  open: (item: Item) => void;
  save: (item: Item) => boolean | undefined;
  saved: boolean;
  readSizes: ReadSizes;
}) {
  const [filters, filter] = useState(initialFileFilters);
  const [limit, show] = useState(8);
  const [draft, edit] = useState<{ owner: Item; files: ItemFile[] } | null>(
    null,
  );
  const top = useRef<HTMLDivElement>(null);
  const [message, say] = useState("");
  const cache = useFileCache();
  const remote = data.cache?.remote;
  const audit = useAudit(data.items, saved, readSizes, remote);
  const synced = useMemo(
    () => syncedFiles(data.local?.sync?.base),
    [data.local?.sync?.base],
  );
  const kinds = useMemo(
    () => [...new Set(rows.map((r) => r.owner.kind))],
    [rows],
  );
  const allowRelease = !!cache?.connected && !!data.cache?.onDemand;
  const statusFor = useMemo(
    () => (file: ItemFile) =>
      statusOf(file, synced, audit.values, saved, remote),
    [synced, audit.values, saved, remote],
  );
  const candidates = useMemo(
    () => releasableOriginals(rows, statusFor, allowRelease),
    [rows, statusFor, allowRelease],
  );
  const showCandidates = filters.status === "可释放";
  const list = useMemo(() => {
    const eligible = showCandidates
      ? rows.filter(
          ({ file }) => "sha256" in file && candidates.keys.has(file.sha256),
        )
      : rows;
    return selectFiles(
      eligible,
      showCandidates ? { ...filters, status: "" } : filters,
      statusFor,
    ).map((row) => ({
      ...row,
      status: statusFor(row.file),
    }));
  }, [rows, filters, statusFor, showCandidates, candidates]);
  function change(patch: Partial<FileFilters>) {
    filter({ ...filters, ...patch });
    show(8);
    say("");
  }
  function adjust(next: typeof draft) {
    edit(next);
    say("");
    requestAnimationFrame(() => top.current?.focus());
  }
  const filtered = !!(
    filters.query ||
    filters.status ||
    filters.kind ||
    filters.category
  );
  const owner = draft && data.items.find((item) => item.id === draft.owner.id);
  const stale = !!draft && owner?.files !== draft.owner.files;
  const dirty =
    !!draft && draft.files.some((file, i) => file !== draft.owner.files?.[i]);
  return (
    <div className="file-inventory" ref={top} tabIndex={-1}>
      {draft ? (
        <div className="file-sorter">
          <h2>调整附件顺序</h2>
          <p>
            {draft.owner.title} · 全部 {draft.files.length} 个附件
          </p>
          <FileList
            files={draft.files}
            reorder={(files) => edit({ ...draft, files })}
            busy={stale}
          />
          {stale && <p role="alert">来源已变化，请取消后重新打开。</p>}
          <div className="actions">
            <button type="button" className="soft" onClick={() => adjust(null)}>
              取消排序
            </button>
            <button
              type="button"
              className="primary"
              disabled={
                !saved ||
                !dirty ||
                stale ||
                audit.problems > 0 ||
                (audit.count > 0 && !audit.values) ||
                audit.progress !== null
              }
              onClick={() => {
                if (owner && !stale && save({ ...owner, files: draft.files })) {
                  adjust(null);
                  change({ order: "source" });
                  say("已调整「" + owner.title + "」的附件顺序");
                }
              }}
            >
              保存顺序
            </button>
          </div>
          {audit.progress !== null && (
            <p role="status">
              正在核验原件 {audit.progress} / {audit.count}，核验后可保存。
            </p>
          )}
          {audit.problems > 0 && (
            <p role="alert">请先处理原件异常，再保存顺序。</p>
          )}
        </div>
      ) : (
        <>
          <div className="file-head">
            <h2>附件中心</h2>
            {audit.count > 0 &&
              (audit.progress === null ? (
                <button
                  type="button"
                  className="soft"
                  disabled={!saved || !audit.values}
                  onClick={audit.verify}
                >
                  <ShieldCheck />
                  {audit.full ? "重新核验" : "核验原件"}
                </button>
              ) : (
                <button type="button" className="soft" onClick={audit.cancel}>
                  取消核验
                </button>
              ))}
          </div>
          <small className="file-audit" role="status">
            {audit.progress !== null
              ? "正在核验原件 " + audit.progress + " / " + audit.count
              : audit.problems
                ? "有 " +
                  audit.problems +
                  " 份本机原件异常。请先核验，缺失或损坏时从完整备份恢复。"
                : audit.full
                  ? "已核验 " + audit.count + " 份独立原件，内容一致。"
                  : audit.count
                    ? "核验会逐个检查本机原件的完整性。"
                    : remote && Object.keys(remote).length
                      ? "未下载的原件不参与本机核验。"
                      : "旧附件随工作区快照保存。"}
          </small>
          {(candidates.size > 0 || showCandidates) && (
            <div className="release-summary">
              <small>
                {candidates.size > 0 ? (
                  <>
                    可释放 {candidates.keys.size} 份本机副本 · 约{" "}
                    {bytes(candidates.size)}
                    。重复引用只算一次，逐份确认并核对服务器后才会释放。
                  </>
                ) : saved && (audit.values || !audit.count || !allowRelease) ? (
                  "当前没有可释放的本机副本。"
                ) : (
                  "正在检查本机副本…"
                )}
              </small>
              <button
                type="button"
                className="soft"
                onClick={() =>
                  change({
                    ...initialFileFilters,
                    status: showCandidates ? "" : "可释放",
                  })
                }
              >
                {showCandidates ? "返回全部附件" : "只看可释放副本"}
              </button>
            </div>
          )}
          <div className="file-tools">
            <label className="file-search">
              <Search />
              <input
                type="search"
                aria-label="按文件名或来源查找附件"
                placeholder="搜索文件名或来源标题"
                value={filters.query}
                onChange={(e) => change({ query: e.target.value })}
              />
            </label>
            <select
              aria-label="附件类型"
              value={filters.category}
              onChange={(e) => change({ category: e.target.value })}
            >
              <option value="">全部类型</option>
              {types.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            <select
              aria-label="附件来源"
              value={filters.kind}
              onChange={(e) => change({ kind: e.target.value })}
            >
              <option value="">全部来源</option>
              {[
                ...new Set([...kinds, ...(filters.kind ? [filters.kind] : [])]),
              ].map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
            <select
              aria-label="原件状态"
              value={filters.status}
              onChange={(e) => change({ status: e.target.value })}
            >
              <option value="">全部状态</option>
              {(allowRelease || showCandidates) && (
                <option value="可释放">可释放副本</option>
              )}
              {statuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
            <select
              aria-label="附件列表排序"
              value={filters.order}
              onChange={(e) => change({ order: e.target.value })}
            >
              <option value="large">从大到小</option>
              <option value="small">从小到大</option>
              <option value="name">按文件名</option>
              <option value="source">来源内顺序</option>
            </select>
          </div>
          <div className="file-results">
            <small role="status">
              {message ||
                (filtered
                  ? "找到 " + list.length + " / " + rows.length + " 项"
                  : "共 " + rows.length + " 项引用")}
            </small>
            {filtered && (
              <button
                type="button"
                onClick={() =>
                  change({ ...initialFileFilters, order: filters.order })
                }
              >
                清除筛选
              </button>
            )}
          </div>
          {!list.length && <p>没有匹配的附件。</p>}
          <ul className="file-list">
            {list
              .slice(0, limit)
              .map(({ owner, file, size, status, index }) => {
                const type = category(file);
                const Icon =
                  type === "图片"
                    ? Image
                    : type === "Excel"
                      ? FileSpreadsheet
                      : type === "PowerPoint"
                        ? Presentation
                        : FileText;
                return (
                  <FileRow
                    key={
                      owner.id +
                      "/" +
                      ("sha256" in file ? file.sha256 : index + "/" + file.name)
                    }
                    file={file}
                    releasable={
                      "sha256" in file && candidates.keys.has(file.sha256)
                    }
                    leading={
                      <span
                        className="file-icon"
                        aria-hidden="true"
                        data-type={type}
                      >
                        <Icon />
                      </span>
                    }
                    metadata={
                      <div className="file-meta">
                        <small>
                          {type} · {bytes(size)}
                          {"body" in file ? " · 内嵌" : ""}
                        </small>
                        <span data-tone={fileTone(status)}>{status}</span>
                      </div>
                    }
                    controls={
                      (owner.files?.length ?? 0) > 1 ? (
                        <button
                          type="button"
                          aria-label={"调整附件顺序 " + owner.title}
                          title="调整来源内的顺序"
                          onClick={() => adjust({ owner, files: owner.files! })}
                        >
                          <ArrowUpDown />
                        </button>
                      ) : undefined
                    }
                  >
                    <button
                      type="button"
                      className="title"
                      onClick={() => open(owner)}
                    >
                      {owner.kind} · {owner.title}
                    </button>
                  </FileRow>
                );
              })}
          </ul>
          {limit < list.length && (
            <button
              type="button"
              className="soft"
              onClick={() => show(limit + 8)}
            >
              查看更多附件
            </button>
          )}
          <small className="file-compatibility">
            {synced
              ? "原件状态以最近一次同步为准，来源和顺序的修改另随条目同步。"
              : "未连接同步空间。同步附件前请先升级服务和其他设备。"}
          </small>
        </>
      )}
    </div>
  );
}
