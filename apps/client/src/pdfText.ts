import { bytesOf, fileSize, originalBlob, type ItemFile } from "./files";

export const pdfLimits = {
  bytes: 16 * 1024 * 1024,
  pages: 500,
  characters: 2_000_000,
  pageCharacters: 50_000,
  highlights: 200,
  query: 80,
};

export async function pdfBytes(file: ItemFile, remote: Record<string, number>) {
  if (!/\.pdf$/i.test(file.name)) throw Error("请选择 PDF 文件。");
  if (fileSize(file) > pdfLimits.bytes)
    throw Error("本机阅读限 16 MiB，请下载后用外部阅读器打开。");
  if ("sha256" in file && remote[file.sha256])
    throw Error("这份 PDF 仅在云端，请先展开「原件」并取回文件。");
  const data =
    "body" in file
      ? bytesOf(atob(file.body))
      : new Uint8Array(await (await originalBlob([file])).arrayBuffer());
  if (String.fromCharCode(...data.subarray(0, 5)) !== "%PDF-")
    throw Error("无法识别 PDF 文件。");
  return data;
}

// Bound each PDF.js stream chunk before appending to the page buffer.
type Piece = { str: string; hasEOL: boolean } | { type: string };
export function pageBuffer() {
  const rows: string[] = [];
  let length = 0;
  const check = (n: number) => {
    if (n > pdfLimits.pageCharacters)
      throw Error("单页文字过多，请使用外部阅读器。");
  };
  return {
    append(items: Piece[]) {
      for (const item of items) {
        if (!("str" in item)) continue;
        length += item.str.length + Number(item.hasEOL);
        check(length);
        if (item.str) rows.push(item.str);
        if (item.hasEOL) rows.push("\n");
      }
    },
    finish() {
      const text = rows.join("").normalize("NFKC").trim();
      check(text.length);
      return text;
    },
  };
}

function literal(query: string, flags: string) {
  const word = query.trim().normalize("NFKC");
  if (!word || query.length > pdfLimits.query) return null;
  return new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
}
export function findPages(pages: string[], query: string) {
  const pattern = literal(query, "iu");
  if (!pattern) return [];
  return pages.flatMap((text, index) => {
    const match = pattern.exec(text);
    if (!match) return [];
    const start = match.index;
    const end = start + match[0].length + 36;
    const excerpt =
      (start > 24 ? "…" : "") +
      text.slice(Math.max(0, start - 24), end) +
      (end < text.length ? "…" : "");
    return [{ page: index + 1, excerpt }];
  });
}

export function highlight(text: string, query: string) {
  const pattern = literal(query, "giu");
  const ranges: { start: number; end: number }[] = [];
  if (pattern) {
    for (const m of text.matchAll(pattern)) {
      ranges.push({ start: m.index, end: m.index + m[0].length });
      if (ranges.length === pdfLimits.highlights) break;
    }
  }
  return ranges;
}
