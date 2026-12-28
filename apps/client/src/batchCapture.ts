import { parseLink } from "./collection";
import { bookmarkKey, originalUrl } from "./library";
import { make, type Item } from "./model";
import { fold, parseTags, validTags } from "./tags";

export function newCapture(text = "", tags = "") {
  return {
    text,
    tags,
    split: true,
    preview: false,
    choices: new Map<number, boolean>(),
  };
}
export type CaptureDraft = ReturnType<typeof newCapture>;

const textKey = (s: string) => "text:" + fold(s).trim().replace(/\s+/gu, " ");
function parts(raw: string) {
  const text = raw.trim();
  const link = parseLink(text);
  if (link)
    return {
      title: link.title,
      note: link.title === link.url ? "" : link.url,
      url: link.url,
    };
  const [title, ...tail] = text.split("\n");
  return { title: title.trim(), note: tail.join("\n"), url: "" };
}
function keyOf(title: string, note: string, url: string) {
  return url ? "url:" + bookmarkKey(url) : textKey(title + "\n" + note);
}
export function inspectCapture(draft: CaptureDraft, items: Item[]) {
  const known = new Map<string, Item>();
  for (const item of items) {
    if (!["灵感", "资料库", "收件箱"].includes(item.kind)) continue;
    const key = keyOf(item.title, item.note, originalUrl(item));
    if (!known.has(key)) known.set(key, item);
  }
  const text = draft.text.replace(/\r\n?/g, "\n");
  const lines = draft.split ? text.split("\n") : [text];
  const seen = new Map<string, number>();
  return lines.flatMap((raw, index) => {
    if (!raw.trim()) return [];
    const { title, note, url } = parts(raw);
    const key = keyOf(title, note, url);
    const existing = known.get(key),
      repeat = seen.get(key);
    if (!repeat) seen.set(key, index + 1);
    const review = !url && /https?:\/\//i.test(raw) && draft.split;
    const selected =
      draft.choices.get(index) ?? !(existing || repeat || review);
    return [
      { raw, index, title, note, url, existing, repeat, selected, review },
    ];
  });
}

export function captureItems(draft: CaptureDraft, items: Item[]) {
  const tags = parseTags(draft.tags);
  if (!validTags(tags)) throw Error("最多 12 个标签，每个不超过 24 个字符");
  return inspectCapture(draft, items)
    .filter((row) => row.selected)
    .map(({ title, note }) =>
      make("收件箱", title, { note, ...(tags.length ? { tags } : {}) }),
    );
}
