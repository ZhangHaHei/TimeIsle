import { deflateRawSync, crc32 } from "node:zlib";

// Generate tiny ZIP32 fixtures with both stored and deflated parts.
export function archive(entries) {
  const files = [],
    index = [];
  let offset = 0;
  for (const [path, text, opts = {}] of entries) {
    const { stored = false, flags = 0 } = opts;
    const name = Buffer.from(path),
      raw = Buffer.from(text);
    const compressed = stored ? raw : deflateRawSync(raw);
    const head = Buffer.alloc(30),
      toc = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(flags, 6);
    head.writeUInt16LE(stored ? 0 : 8, 8);
    head.writeUInt32LE(opts.crc ?? crc32(raw), 14);
    head.writeUInt32LE(compressed.length, 18);
    head.writeUInt32LE(opts.size ?? raw.length, 22);
    head.writeUInt16LE(name.length, 26);
    toc.writeUInt32LE(0x02014b50);
    toc.writeUInt16LE(20, 4);
    head.copy(toc, 6, 4, 30);
    toc.writeUInt32LE(offset, 42);
    index.push(toc, name);
    files.push(head, name, compressed);
    offset += head.length + name.length + compressed.length;
    if (flags & 8) {
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50);
      head.copy(descriptor, 4, 14, 26);
      head.fill(0, 14, 26);
      files.push(descriptor);
      offset += descriptor.length;
    }
  }
  const end = Buffer.alloc(22),
    directory = Buffer.concat(index);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, directory, end]);
}

export const w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
const p = "http://schemas.openxmlformats.org/presentationml/2006/main";
export const s = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const doc = "word/document.xml";
export const xml =
  '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="' +
  w +
  '"><w:body><w:p><w:r><w:t>极</w:t></w:r><w:r><w:t>光 &amp; 轨迹</w:t></w:r></w:p><w:p><w:r><w:t>观测计划</w:t></w:r></w:p></w:body></w:document>';
const slide = (text) =>
  '<p:sld xmlns:p="' +
  p +
  '" xmlns:a="' +
  a +
  '"><p:cSld><a:p><a:r><a:t>' +
  text +
  "</a:t></a:r></a:p></p:cSld></p:sld>";
export const docx = archive([
  [doc, xml, { flags: 8 }],
  [
    "word/_rels/document.xml.rels",
    '<Relationship Target="https://example.invalid/private" />',
  ],
  ["word/media/image.jpg", "图片文字"],
]);
export const pptx = archive([
  ["ppt/slides/slide11.xml", slide("下弦月")],
  ["ppt/slides/slide2.xml", slide("上弦月"), { stored: true }],
  ["ppt/notesSlides/notesSlide2.xml", slide("备注页")],
]);
export const shared =
  '<sst xmlns="' +
  s +
  '"><si><t>已删除值</t></si><si><r><t>日</t></r><r><t>食</t></r></si></sst>';
export const sheet =
  '<worksheet xmlns="' +
  s +
  '"><sheetData><row><c t="s"><v>1</v></c><c t="inlineStr"><is><t>可见时长</t></is></c><c><f>SUM(A3:A5)</f><v>155</v></c></row></sheetData></worksheet>';
export const xlsx = archive([
  ["xl/worksheets/sheet2.xml", sheet],
  ["xl/sharedStrings.xml", shared],
]);
