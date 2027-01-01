import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import type { ItemFile } from "./files";
import type { ReadingPosition } from "./model";
import { useFileCache } from "./FileCache";
import { readPdf, type Book } from "./pdfDocument";
import { highlight, findPages, pdfLimits } from "./pdfText";
import license from "pdfjs-dist/LICENSE?raw";
import "./pdfReader.css";

function PagePreview({ pdf, page }: { pdf: PDFDocumentProxy; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true,
      job: RenderTask | undefined;
    const surface = canvas.current!;
    void pdf
      .getPage(page)
      .then(async (p) => {
        const { AnnotationMode } = await import("./pdfEngine");
        if (!active) return;
        const original = p.getViewport({ scale: 1 });
        const scale = Math.min(1440 / original.width, 1920 / original.height);
        if (!Number.isFinite(scale) || scale <= 0) throw Error();
        const viewport = p.getViewport({ scale });
        surface.width = Math.ceil(viewport.width);
        surface.height = Math.ceil(viewport.height);
        job = p.render({
          canvas: surface,
          viewport,
          annotationMode: AnnotationMode.DISABLE,
        });
        await job.promise;
        p.cleanup();
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
      job?.cancel();
      surface.width = surface.height = 0;
    };
  }, [pdf, page]);
  return failed ? (
    <small>本页无法预览，可下载原件查看。</small>
  ) : (
    <canvas ref={canvas} aria-label={"原文第 " + page + " 页"} />
  );
}

function ImageView({
  pdf,
  page,
  initial,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  initial: boolean;
}) {
  const [visible, show] = useState(initial);
  return (
    <details open={visible} onToggle={(e) => show(e.currentTarget.open)}>
      <summary>查看第 {page} 页原图</summary>
      {visible && <PagePreview pdf={pdf} page={page} />}
    </details>
  );
}

export function Marked({ text, query }: { text: string; query: string }) {
  const ranges = highlight(text, query);
  return (
    <>
      {ranges.map(({ start, end }, i) => (
        <Fragment key={start}>
          {text.slice(i ? ranges[i - 1].end : 0, start)}
          <mark>{text.slice(start, end)}</mark>
        </Fragment>
      ))}
      {text.slice(ranges.at(-1)?.end ?? 0)}
    </>
  );
}
export type PdfSource = {
  query?: string;
  file: ItemFile;
  initial: number;
  remote: Record<string, number>;
};
export function PdfPageReader({
  source,
  remember,
}: {
  source: PdfSource;
  remember?: (p: ReadingPosition) => void;
}) {
  const [book, set] = useState<Book | null>(null);
  const [status, say] = useState("正在校验本机原件…");
  const [error, fail] = useState("");
  const [query, edit] = useState(source.query ?? "");
  const [page, go] = useState(1);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => {
      controller.abort();
      fail("读取超时，请使用外部阅读器。");
    }, 45000);
    void readPdf(source.file, source.remote, signal, (s) => {
      if (!signal.aborted) say(s);
    })
      .then((result) => {
        if (signal.aborted) return;
        go(source.initial <= result.pages.length ? source.initial : 1);
        set(result);
      })
      .catch((e) => {
        if (signal.aborted) return;
        controller.abort();
        fail(
          e.name === "PasswordException"
            ? "此文件需要密码，请使用外部阅读器。"
            : /^[\u4e00-\u9fff]/.test(e.message)
              ? e.message
              : "无法打开 PDF，请检查原件或使用外部阅读器。",
        );
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [source]);
  const hits = useMemo(
    () => (book ? findPages(book.pages, query) : []),
    [book, query],
  );
  const article = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = article.current;
    if (!area) return;
    const mark = area.querySelector("mark");
    area.scrollTop = mark ? Math.max(0, mark.offsetTop - 20) : 0;
  }, [book, page, query]);
  if (error) return <p role="alert">{error}</p>;
  if (!book) return <p role="status">{status}</p>;
  const total = book.pages.length;
  const text = book.pages[page - 1];
  return (
    <>
      <input
        type="search"
        aria-label="在这份 PDF 中查找"
        placeholder="在这份 PDF 中查找…"
        maxLength={pdfLimits.query}
        value={query}
        onChange={(e) => {
          edit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (hits.length) go(hits[0].page);
          }
        }}
      />
      {query.trim() && (
        <>
          <small role="status">
            {hits.length} 页匹配 · 仅匹配可提取文字，每页最多标出 200 处
          </small>
          <div className="pdf-results">
            {hits.map((hit) => (
              <button
                key={hit.page}
                type="button"
                aria-current={hit.page === page ? "page" : undefined}
                onClick={() => go(hit.page)}
              >
                <b>第 {hit.page} 页</b>
                <span>
                  <Marked text={hit.excerpt} query={query} />
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="pdf-pager">
        <button
          type="button"
          disabled={page === 1}
          onClick={() => go(page - 1)}
        >
          上一页
        </button>
        <select
          aria-label="PDF 页码"
          value={page}
          onChange={(e) => go(Number(e.target.value))}
        >
          {book.pages.map((_, i) => (
            <option value={i + 1} key={i}>
              {i + 1} / {total}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={page === total}
          onClick={() => go(page + 1)}
        >
          下一页
        </button>
      </div>
      {text ? (
        <div ref={article} className="pdf-text" tabIndex={0}>
          <Marked text={text} query={query} />
        </div>
      ) : (
        <p>本页没有可提取文字，可能是扫描件。暂不支持 OCR。</p>
      )}
      <ImageView key={page} pdf={book.document} page={page} initial={!text} />
      {remember && (
        <>
          <button
            type="button"
            className="soft"
            onClick={() => remember({ unit: "page", value: page, total })}
          >
            填入第 {page} 页进度
          </button>
          <small>每条资料共用一个进度，填入后需保存学习记录。</small>
        </>
      )}
    </>
  );
}

export function PdfReader({
  files,
  position,
  remember,
}: {
  files: ItemFile[];
  position?: ReadingPosition;
  remember: (p: ReadingPosition) => void;
}) {
  const [source, select] = useState<PdfSource | null>(null);
  const cache = useFileCache();
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name));
  if (!pdfs.length) return null;
  return (
    <div className="pdf-reader" onChange={(e) => e.stopPropagation()}>
      {source ? (
        <>
          <div className="pdf-head">
            <bdi>{source.file.name}</bdi>
            <button type="button" onClick={() => select(null)}>
              关闭阅读
            </button>
          </div>
          <PdfPageReader
            source={source}
            remember={(p) => {
              remember(p);
              select(null);
            }}
          />
        </>
      ) : (
        <>
          <b>PDF 阅读与查找</b>
          <small>
            点选后仅在本机读取，关闭后清除检索内容。限 16 MiB、500 页。
          </small>
          {pdfs.map((file, i) => (
            <button
              type="button"
              key={i}
              onClick={() =>
                select({
                  file,
                  remote: cache?.data.cache?.remote ?? {},
                  initial: position?.unit === "page" ? position.value : 1,
                })
              }
            >
              阅读 <bdi>{file.name}</bdi>
            </button>
          ))}
          <details>
            <summary>PDF.js · Apache 2.0</summary>
            <pre>{license}</pre>
          </details>
        </>
      )}
    </div>
  );
}
