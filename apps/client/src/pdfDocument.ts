/// <reference types="vite/client" />
import type { PDFDocumentProxy } from "pdfjs-dist";
import { pdfBytes, pdfLimits, pageBuffer } from "./pdfText";
import type { ItemFile } from "./files";

export type Book = { document: PDFDocumentProxy; pages: string[] };

export async function readPdf(
  file: ItemFile,
  remote: Record<string, number>,
  signal: AbortSignal,
  progress: (status: string) => void,
): Promise<Book> {
  const data = await pdfBytes(file, remote);
  signal.throwIfAborted();
  progress("正在加载 PDF 阅读器…");
  const { getDocument, PDFWorker, InlineWorker } =
    await import("./pdfEngine").catch(() => {
      throw Error(
        "无法加载 PDF 阅读器。请检查网络后刷新页面，或使用离线单文件版。",
      );
    });
  signal.throwIfAborted();
  // An explicit worker port also works from file:// without loading a second file.
  const port = new InlineWorker();
  const worker = PDFWorker.create({ port, verbosity: 0 });
  const task = getDocument({
    data,
    worker,
    verbosity: 0,
    disableWorkerRendering: true,
    enableXfa: false,
    useWorkerFetch: false,
    useWasm: false,
    maxImageSize: 8_000_000,
    disableAutoFetch: true,
    disableRange: true,
    disableStream: true,
  });
  function stop() {
    const terminate = () => {
      worker.destroy();
      port.terminate();
    };
    const deadline = setTimeout(terminate, 1000);
    void task
      .destroy()
      .catch(() => {})
      .finally(() => {
        clearTimeout(deadline);
        terminate();
      });
  }
  signal.addEventListener("abort", stop, { once: true });
  const failed = new Promise<never>((_, reject) =>
    port.addEventListener(
      "error",
      () => reject(Error("PDF 阅读器启动失败，请使用外部阅读器。")),
      { once: true },
    ),
  );
  const doc = await Promise.race([task.promise, failed]);
  signal.throwIfAborted();
  if (doc.numPages > pdfLimits.pages)
    throw Error("超过 500 页，请使用外部阅读器。");
  const pages: string[] = [];
  let size = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    signal.throwIfAborted();
    progress("正在读取第 " + n + " / " + doc.numPages + " 页");
    const page = await doc.getPage(n);
    try {
      const reader = page.streamTextContent().getReader();
      const buffer = pageBuffer();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          signal.throwIfAborted();
          if (done) break;
          buffer.append(value.items);
        }
      } catch (e) {
        void reader.cancel().catch(() => {});
        throw e;
      } finally {
        reader.releaseLock();
      }
      const text = buffer.finish();
      size += text.length;
      if (size > pdfLimits.characters)
        throw Error("全文超过本机阅读上限，请使用外部阅读器。");
      pages.push(text);
    } finally {
      page.cleanup();
    }
  }
  return { document: doc, pages };
}
