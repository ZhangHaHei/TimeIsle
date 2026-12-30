import { SaxesParser, type SaxesTagNS } from "saxes";
import { officeParts, OfficeError, type officeBudget } from "./officeArchive";

// Read conventional OOXML paths only. Relationships, macros and embedded media
// are never followed. Shared strings are included only if used by a cell.
const paths = {
  docx: /^word\/document\.xml$/,
  pptx: /^ppt\/slides\/slide[1-9]\d*\.xml$/,
  xlsx: /^xl\/(sharedStrings|worksheets\/sheet[1-9]\d*)\.xml$/,
};
export function isOffice(name: string) {
  return /\.(docx|pptx|xlsx)$/i.test(name);
}
const namespaces = (family: string) =>
  new Set([
    "http://schemas.openxmlformats.org/" + family + "/2006/main",
    "http://purl.oclc.org/ooxml/" + family + "/main",
  ]);
const word = namespaces("wordprocessingml"),
  drawing = namespaces("drawingml"),
  presentation = namespaces("presentationml"),
  sheet = namespaces("spreadsheetml");
const maxText = 512 * 1024;
export async function officeText(
  fileName: string,
  bytes: Uint8Array<ArrayBuffer>,
  budget: ReturnType<typeof officeBudget>,
  signal: AbortSignal,
) {
  if (!isOffice(fileName)) throw new OfficeError("不支持");
  const ext = fileName.slice(-4).toLowerCase() as keyof typeof paths;
  const strings: string[] = [],
    result: string[] = [];
  let chars = 0,
    main = false;
  function add(text: string) {
    if (!text) return;
    chars += text.length + 1;
    if (chars > maxText) throw new OfficeError("超出上限");
    result.push(text);
  }
  let lastYield = performance.now();
  try {
    for await (const { name, xml } of officeParts(
      bytes,
      paths[ext],
      budget,
      signal,
    )) {
      const shared = name === "xl/sharedStrings.xml",
        excel = ext === "xlsx";
      if (!shared) main = true;
      const ns = excel ? sheet : ext === "docx" ? word : drawing;
      const root = excel
        ? shared
          ? "sst"
          : "worksheet"
        : ext === "docx"
          ? "document"
          : "sld";
      const parser = new SaxesParser({ xmlns: true });
      let depth = 0,
        elements = 0,
        cellType = "",
        value = "",
        capturing = false;
      const text = (chunk: string) => {
        if (capturing) value += chunk;
      };
      parser.on("doctype", () => {
        throw new OfficeError();
      });
      parser.on("processinginstruction", () => {
        throw new OfficeError();
      });
      parser.on("opentag", (tag: SaxesTagNS) => {
        if (++depth > 128 || ++elements > 75000)
          throw new OfficeError("超出上限");
        if (
          depth === 1 &&
          (tag.local !== root ||
            !(ext === "pptx" ? presentation : ns).has(tag.uri))
        )
          throw new OfficeError();
        if (capturing) throw new OfficeError();
        if (!ns.has(tag.uri)) return;
        if (excel && tag.local === "c") {
          value = "";
          cellType = tag.attributes.t?.value ?? "n";
        }
        if (tag.local === "t" && (!excel || shared || cellType === "inlineStr"))
          capturing = true;
        if (excel && tag.local === "v" && !shared) capturing = true;
        if (!excel && ["tab", "br", "cr"].includes(tag.local)) value += " ";
      });
      parser.on("text", text);
      parser.on("cdata", text);
      parser.on("closetag", (tag) => {
        depth--;
        if (!ns.has(tag.uri)) return;
        capturing = false;
        if (!excel && tag.local === "p") {
          add(value);
          value = "";
        }
        if (shared && tag.local === "si") {
          strings.push(value);
          value = "";
        }
        if (excel && !shared && tag.local === "c") {
          if (cellType === "s" && value.trim()) {
            const index = value.trim();
            if (!/^\d+$/.test(index) || strings[Number(index)] === undefined)
              throw new OfficeError();
            add(strings[Number(index)]);
          } else if (cellType !== "e") add(value);
          value = "";
          cellType = "";
        }
      });
      for (let pos = 0; pos < xml.length; pos += 32768) {
        if (performance.now() - lastYield > 24) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          lastYield = performance.now();
        }
        signal.throwIfAborted();
        parser.write(xml.slice(pos, pos + 32768));
      }
      parser.close();
    }
    if (!main) throw new OfficeError();
    const body = result.join("\n").trim();
    if (!body) throw new OfficeError("没有可检索文字");
    return body;
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof OfficeError) throw e;
    throw new OfficeError();
  }
}
