// Read only the XML parts explicitly requested by the Office text extractor.
// No extraction to disk, recursive archives, relationship resolution or active content.
const MiB = 1024 * 1024;
export const officeBudget = () => ({ remaining: 16 * MiB });
type Budget = ReturnType<typeof officeBudget>;
export type OfficeReason =
  "超出上限" | "不支持" | "文档异常" | "没有可检索文字";
export class OfficeError extends Error {
  constructor(readonly reason: OfficeReason = "文档异常") {
    super(reason);
  }
}
function check(
  condition: boolean,
  reason: OfficeReason = "文档异常",
): asserts condition {
  if (!condition) throw new OfficeError(reason);
}

type Part = {
  name: string;
  data: Uint8Array<ArrayBuffer>;
  size: number;
  crc: number;
  method: number;
};
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? (i >>> 1) ^ 0xedb88320 : i >>> 1;
  return i;
});
async function unpack(part: Part, signal: AbortSignal) {
  const { data, size, method } = part;
  let bytes = data;
  if (method === 8) {
    // Feed small chunks for backpressure. Never size the output from unchecked ZIP metadata.
    let stream: DecompressionStream;
    try {
      stream = new DecompressionStream("deflate-raw");
    } catch {
      throw new OfficeError("不支持");
    }
    let pos = 0;
    const reader = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        if (pos >= data.length) return controller.close();
        controller.enqueue(data.subarray(pos, pos + 1024));
        pos += 1024;
      },
    })
      .pipeThrough(stream, { signal })
      .getReader();
    bytes = new Uint8Array(size);
    let count = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        check(count + value.length <= size, "超出上限");
        bytes.set(value, count);
        count += value.length;
      }
      check(count === size);
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  check(bytes.length === size);
  let crc = -1;
  for (const x of bytes) crc = crcTable[(crc ^ x) & 255] ^ (crc >>> 8);
  check(~crc >>> 0 === part.crc);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

// Narrow ZIP32 reader. Allow stored/deflated parts and data descriptors, reject
// split archives, encrypted entries, duplicated paths and mismatched local headers.
function parts(bytes: Uint8Array<ArrayBuffer>, select: RegExp) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (pos: number) => view.getUint16(pos, true);
  const u32 = (pos: number) => view.getUint32(pos, true);
  const decode = new TextDecoder("utf-8", { fatal: true });
  let end = bytes.length - 22;
  const lower = Math.max(0, end - 65535);
  while (
    end >= lower &&
    !(u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length)
  )
    end--;
  check(end >= lower && u32(0) === 0x04034b50);
  const total = u16(end + 10),
    start = u32(end + 16);
  check(total <= 2048, "超出上限");
  check(
    !u32(end + 4) && total === u16(end + 8) && start + u32(end + 12) === end,
  );
  const selected: Part[] = [];
  const ranges: { begin: number; end: number }[] = [];
  const names = new Set<string>();
  let expanded = 0,
    offset = start;
  for (let i = 0; i < total; i++) {
    check(offset + 46 <= end && u32(offset) === 0x02014b50);
    const flag = u16(offset + 8),
      method = u16(offset + 10);
    const crc = u32(offset + 16),
      compressed = u32(offset + 20),
      size = u32(offset + 24);
    const local = u32(offset + 42),
      length = u16(offset + 28);
    const next = offset + 46 + length + u16(offset + 30) + u16(offset + 32);
    check(next <= end && !u16(offset + 34));
    const name = decode.decode(
      bytes.subarray(offset + 46, offset + 46 + length),
    );
    offset = next;
    if (!select.test(name)) continue;
    check(!names.has(name));
    names.add(name);
    expanded += size;
    check(
      names.size <= 128 && size <= 2 * MiB && expanded <= 4 * MiB,
      "超出上限",
    );
    check(!(flag & ~0x80e) && (method === 0 || method === 8), "不支持");
    check(
      local + 30 <= start &&
        u32(local) === 0x04034b50 &&
        u16(local + 6) === flag &&
        u16(local + 8) === method &&
        u16(local + 26) === length,
    );
    if (!(flag & 8))
      check(
        u32(local + 14) === crc &&
          u32(local + 18) === compressed &&
          u32(local + 22) === size,
      );
    const begin = local + 30 + length + u16(local + 28);
    check(
      begin + compressed <= start &&
        decode.decode(bytes.subarray(local + 30, local + 30 + length)) === name,
    );
    let finish = begin + compressed;
    if (flag & 8) {
      // ZIP32 data descriptors may use a signature or start with the CRC.
      const valid = (at: number) =>
        at + 12 <= start &&
        u32(at) === crc &&
        u32(at + 4) === compressed &&
        u32(at + 8) === size;
      if (valid(finish)) finish += 12;
      else {
        check(
          finish + 16 <= start &&
            u32(finish) === 0x08074b50 &&
            valid(finish + 4),
        );
        finish += 16;
      }
    }
    ranges.push({ begin: local, end: finish });
    selected.push({
      name,
      data: bytes.subarray(begin, begin + compressed),
      size,
      method,
      crc,
    });
  }
  check(offset === end && selected.length > 0);
  ranges.sort((a, b) => a.begin - b.begin);
  for (let i = 1; i < ranges.length; i++)
    check(ranges[i - 1].end <= ranges[i].begin);
  return selected;
}

export async function* officeParts(
  bytes: Uint8Array<ArrayBuffer>,
  select: RegExp,
  budget: Budget,
  signal: AbortSignal,
) {
  const entries = parts(bytes, select);
  entries.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  for (const part of entries) {
    signal.throwIfAborted();
    check(part.size <= budget.remaining, "超出上限");
    budget.remaining -= part.size;
    const xml = await unpack(part, signal);
    signal.throwIfAborted();
    yield { name: part.name, xml };
  }
}
