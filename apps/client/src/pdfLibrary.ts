import type { Item } from "./model";
import { fileSize, type ItemFile } from "./files";
import { findPages, pdfLimits } from "./pdfText";
import { readPdf } from "./pdfDocument";

export const libraryLimits = {
  files: 20,
  bytes: 32 * 1024 * 1024,
  time: 45_000,
  fileTime: 15_000,
};

export type PdfMatch = {
  title: string;
  file: ItemFile;
  hits: ReturnType<typeof findPages>;
};
export type PdfScan = {
  remaining: { title: string; files: ItemFile[] }[];
  matches: PdfMatch[];
  skipped: { title: string; name: string; reason: string }[];
  checked: number;
  emptyPages: number;
};

type Extract = (
  file: ItemFile,
  remote: Record<string, number>,
  signal: AbortSignal,
  progress: (status: string) => void,
) => Promise<{ pages: string[] }>;

function failure(error: unknown) {
  if (error instanceof Error) {
    if (error.name === "PasswordException") return "需要密码";
    if (/超过 500 页|单页文字过多|全文超过/.test(error.message))
      return "页数或文字超限";
    if (/缺少附件原件|校验失败/.test(error.message))
      return "本机原件缺失或校验失败";
  }
  return "无法读取，请检查原件或单独打开";
}

// Limit workers to one document at a time. A worker may stop responding, so
// cancellation also settles our wait without relying on PDF.js to resolve it.
export async function scanPdfs(
  items: Pick<Item, "title" | "files">[],
  remote: Record<string, number>,
  query: string,
  signal: AbortSignal,
  progress: (status: string) => void,
  extract: Extract = readPdf,
  previous?: PdfScan,
): Promise<PdfScan> {
  signal.throwIfAborted();
  if (!query.trim() || query.length > pdfLimits.query)
    throw Error("请输入 1 至 80 个字符。");
  const scan: PdfScan = {
    matches: previous?.matches.slice() ?? [],
    skipped: previous?.skipped.slice() ?? [],
    checked: previous?.checked ?? 0,
    emptyPages: previous?.emptyPages ?? 0,
    remaining: [],
  };
  let bytes = libraryLimits.bytes;
  let attempts = 0;
  const deadline = performance.now() + libraryLimits.time;
  for (const item of previous?.remaining ?? items) {
    for (const file of item.files ?? []) {
      if (!/\.pdf$/i.test(file.name)) continue;
      signal.throwIfAborted();
      const skip = (reason: string) =>
        scan.skipped.push({ title: item.title, name: file.name, reason });
      const size = fileSize(file);
      const remaining = deadline - performance.now();
      if ("sha256" in file && remote[file.sha256]) skip("仅在云端，请先取回");
      else if (size > pdfLimits.bytes) skip("超过单份 16 MiB");
      else if (
        attempts >= libraryLimits.files ||
        size > bytes ||
        remaining <= 0
      ) {
        scan.remaining.push({ title: item.title, files: [file] });
      } else {
        bytes -= size;
        attempts++;
        const controller = new AbortController();
        const stop = () => controller.abort();
        const stopped = new Promise<never>((_, reject) =>
          controller.signal.addEventListener(
            "abort",
            () => reject(controller.signal.reason),
            { once: true },
          ),
        );
        const timer = setTimeout(
          stop,
          Math.min(libraryLimits.fileTime, remaining),
        );
        signal.addEventListener("abort", stop, { once: true });
        const report = (status: string) => {
          if (!controller.signal.aborted)
            progress("第 " + attempts + " 份 · " + file.name + " · " + status);
        };
        try {
          report("校验本机原件");
          const { pages } = await Promise.race([
            extract(file, remote, controller.signal, report),
            stopped,
          ]);
          signal.throwIfAborted();
          const empty = pages.filter((text) => !text).length;
          if (empty === pages.length) skip("没有可提取文字");
          else {
            const hits = findPages(pages, query);
            if (hits.length)
              scan.matches.push({ title: item.title, file, hits });
            scan.checked++;
            scan.emptyPages += empty;
          }
        } catch (error) {
          signal.throwIfAborted();
          skip(controller.signal.aborted ? "读取超时" : failure(error));
        } finally {
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          // The same signal closes the worker even after a successful extraction.
          stop();
        }
      }
    }
  }
  return scan;
}
