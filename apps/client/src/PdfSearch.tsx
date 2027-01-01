import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Item } from "./model";
import { Marked, PdfPageReader, type PdfSource } from "./PdfReader";
import { scanPdfs, type PdfScan } from "./pdfLibrary";
import { pdfLimits } from "./pdfText";
import "./pdfSearch.css";

export function PdfSearch({
  items,
  remote,
  initialQuery,
  back,
}: {
  items: Item[];
  remote?: Record<string, number>;
  initialQuery: string;
  back: () => void;
}) {
  const [query, edit] = useState(initialQuery);
  const [status, report] = useState("");
  const [busy, work] = useState(false);
  const [scan, setScan] = useState<PdfScan | null>(null);
  const [source, select] = useState<PdfSource | null>(null);
  const [limit, show] = useState(20);
  const active = useRef<AbortController | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const picked = useRef<HTMLButtonElement | null>(null);
  const valid = query.trim().length > 0 && query.length <= pdfLimits.query;
  useLayoutEffect(() => {
    if (source) close.current?.focus();
    else (picked.current ?? field.current)?.focus();
  }, [source]);
  useEffect(() => () => active.current?.abort(), []);

  async function search(previous?: PdfScan) {
    if (!valid || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    work(true);
    if (!previous) {
      setScan(null);
      show(20);
    }
    report("正在查找本机 PDF…");
    try {
      const result = await scanPdfs(
        items,
        remote ?? {},
        query,
        controller.signal,
        report,
        undefined,
        previous,
      );
      if (!controller.signal.aborted) {
        setScan(result);
        report("");
      }
    } catch {
      if (!controller.signal.aborted)
        report("检索未完成，请重试或单独打开文件。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        work(false);
      }
    }
  }
  const matches = scan?.matches ?? [];
  const total = matches.reduce((n, row) => n + row.hits.length, 0);
  return (
    <div className="global-find pdf-library">
      <div hidden={!!source}>
        <div className="pdf-head">
          <b>本机 PDF 正文</b>
          <button type="button" className="soft" onClick={back}>
            返回全局搜索
          </button>
        </div>
        <small>
          按整句查找全部条目中的
          PDF，不沿用组合筛选。只读本机文件，退出后清除检索内容。
        </small>
        <div className="pdf-head">
          <input
            type="search"
            aria-label="跨 PDF 查找"
            placeholder="输入要查找的文字"
            maxLength={pdfLimits.query}
            value={query}
            disabled={busy}
            ref={field}
            onChange={(e) => {
              edit(e.target.value);
              setScan(null);
              report("");
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void search();
              }
            }}
          />
          {busy ? (
            <button
              type="button"
              className="soft"
              onClick={() => {
                active.current?.abort();
                report("已停止检索。");
              }}
            >
              停止检索
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={!valid}
              onClick={() => void search()}
            >
              开始检索
            </button>
          )}
        </div>
        {query.length > pdfLimits.query && (
          <small role="alert">请缩短到 80 个字符以内。</small>
        )}
        <small>
          每轮最多 20 份、合计 32 MiB、45 秒。单份限 16 MiB、500 页、15
          秒。暂不支持 OCR。
        </small>
        {status && <p role="status">{status}</p>}
        {scan && (
          <>
            <p role="status">
              已检索 {scan.checked} 份 · {matches.length} 份命中，共 {total} 页
            </p>
            {!!scan.remaining.length && !busy && (
              <button
                type="button"
                className="soft"
                onClick={() => void search(scan)}
              >
                继续检索 · 剩余 {scan.remaining.length} 份
              </button>
            )}
            {!!scan.emptyPages && (
              <small>其中 {scan.emptyPages} 页没有可提取文字。</small>
            )}
            {!!scan.skipped.length && (
              <details>
                <summary>另有 {scan.skipped.length} 份未检索，查看原因</summary>
                <div>
                  {scan.skipped
                    .slice(0, limit)
                    .map(({ title, name, reason }, index) => (
                      <small key={index}>
                        {title} · <bdi>{name}</bdi> · {reason}
                      </small>
                    ))}
                  {scan.skipped.length > limit && (
                    <button
                      type="button"
                      className="soft"
                      onClick={() => show(limit + 20)}
                    >
                      显示更多未检索文档
                    </button>
                  )}
                </div>
              </details>
            )}
            <div className="pdf-library-results">
              {matches.slice(0, limit).map(({ file, title, hits }, index) => (
                <section key={index}>
                  <b>{title}</b>
                  <small>
                    <bdi>{file.name}</bdi> · {hits.length} 页命中
                  </small>
                  {hits.slice(0, limit).map(({ page, excerpt }) => (
                    <button
                      type="button"
                      key={page}
                      disabled={busy}
                      onClick={(e) => {
                        picked.current = e.currentTarget;
                        select({
                          file,
                          initial: page,
                          remote: remote ?? {},
                          query,
                        });
                      }}
                    >
                      <b>第 {page} 页</b>
                      <span>
                        <Marked text={excerpt} query={query} />
                      </span>
                    </button>
                  ))}
                </section>
              ))}
              {(matches.length > limit ||
                matches.some((m) => m.hits.length > limit)) && (
                <button
                  type="button"
                  className="soft"
                  onClick={() => show(limit + 20)}
                >
                  显示更多检索结果
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {source && (
        <div className="pdf-reader">
          <div className="pdf-head">
            <bdi>{source.file.name}</bdi>
            <button type="button" ref={close} onClick={() => select(null)}>
              返回检索结果
            </button>
          </div>
          <PdfPageReader source={source} />
        </div>
      )}
    </div>
  );
}
