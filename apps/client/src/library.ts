import { androidSaveAvailable, saveDocument } from "./downloadFile";
import { studyText } from "./study";
import { fold, matches, termsOf } from "./tags";
import type { Item } from "./model";

export function webUrl(value?: string) {
  if (!value || !/^https?:\/\/[^\s]+$/i.test(value.trim())) return "";
  try {
    const url = new URL(value.trim());
    return url.username || url.password ? "" : url.href;
  } catch {
    return "";
  }
}
export function originalUrl(i: Item) {
  return webUrl(i.url) || webUrl(i.title) || webUrl(i.note);
}
// Only normalize for comparison. Preserve the complete original URL for navigation.
// Keep all non-tracking parameters in their original order, including signed values.
export function bookmarkKey(url: string) {
  const link = webUrl(url);
  if (!link) return "";
  const parsed = new URL(link);
  const query = parsed.search
    .slice(1)
    .split("&")
    .filter(
      (part) =>
        !/^(?:utm_(?:source|medium|campaign|term|content|id)|fbclid|gclid)=/i.test(
          part,
        ),
    );
  parsed.search = query.join("&");
  return parsed.href;
}
export function duplicateOf(item: Item, items: Item[]) {
  const link = bookmarkKey(originalUrl(item));
  return link
    ? items.find(
        (i) =>
          i.kind === "资料库" &&
          i.id !== item.id &&
          bookmarkKey(originalUrl(i)) === link,
      )
    : undefined;
}
export const readingState = (i: Item) =>
  i.done ? "已读" : i.reading ? "在读" : "未读";
export const inlineImage =
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const embedded =
  /data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}/g;
export function noteText(s: string) {
  return s.replace(embedded, "[图片]");
}
export function imageOf(i: Item) {
  return i.image || i.note.match(embedded)?.[0];
}
export function compactSource(markdown: string) {
  const images = new Map<string, string>();
  let prefix = "timeisle-image-";
  while (markdown.includes(prefix)) prefix = "_" + prefix;
  const text = markdown.replace(embedded, (value) => {
    const key = prefix + (images.size + 1);
    images.set(key, value);
    return key;
  });
  return {
    text,
    restore: (next: string) =>
      next.replace(
        new RegExp(prefix + "[0-9]+", "g"),
        (key) => images.get(key) ?? key,
      ),
  };
}
export function markdownFile(item: Item) {
  return item.image && !item.note.includes(item.image)
    ? item.note + "\n\n![分享的图片](" + item.image + ")\n"
    : item.note;
}
export function relatedItems(item: Item, items: Item[]) {
  return items.filter(
    (i) =>
      i.id !== item.id &&
      (item.links?.includes(i.id) ||
        i.links?.includes(item.id) ||
        i.source === item.id ||
        i.project === item.id),
  );
}
export function itemText(
  i: Item,
  names: Map<string, string>,
  body = noteText(i.note),
) {
  return fold(
    [
      i.title,
      body,
      studyText(i),
      ...(i.tags ?? []),
      ...(i.files ?? []).map((f) => f.name),
      i.date,
      i.due,
      i.created,
      i.url,
      i.category,
      i.kind,
      i.dir,
      i.pool,
      i.goal,
      i.resumeWhen,
      names.get(i.project),
      names.get(i.source || ""),
      ...(i.links || []).map((id) => names.get(id)),
      ...(i.steps || []).map((s) => s.text),
    ].join(" "),
  );
}
export function findItems(items: Item[], query: string, all = items) {
  const terms = termsOf(query);
  if (!terms.terms.length && !terms.tags.length) return items;
  const names = new Map(all.map((i) => [i.id, i.title]));
  return items.filter((i) =>
    matches(itemText(i, names), (i.tags ?? []).map(fold), terms),
  );
}
export function validLinks(i: Item) {
  return (
    (i.url === undefined ||
      (typeof i.url === "string" && (!i.url || !!webUrl(i.url)))) &&
    (i.category === undefined || typeof i.category === "string") &&
    (i.reading === undefined || typeof i.reading === "boolean") &&
    (i.links === undefined ||
      (Array.isArray(i.links) &&
        new Set(i.links).size === i.links.length &&
        i.links.every(
          (id) => typeof id === "string" && id.length > 0 && id !== i.id,
        )))
  );
}
export async function imageData(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("请选择 PNG、JPEG 或 WebP 图片");
  if (file.size > 4 * 1024 * 1024) throw Error("单张图片请控制在 4 MiB 以内");
  const value = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(Error("图片读取失败"));
    reader.readAsDataURL(file);
  });
  if (!inlineImage.test(value)) throw Error("图片内容无效");
  return value;
}
export async function exportNote(item: Item) {
  const file = new File(
    [markdownFile(item)],
    (item.title.trim() || "笔记").replace(/[\\/:*?"<>|]/g, "-").slice(0, 100) +
      ".md",
    { type: "text/markdown;charset=utf-8" },
  );
  if (androidSaveAvailable())
    return saveDocument(file.name.replace(/[\p{Cc}]/gu, "-"), file);
  if (
    /Android|iPhone|iPad/.test(navigator.userAgent) &&
    navigator.canShare?.({ files: [file] })
  ) {
    await navigator.share({ files: [file] });
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function editableItem(item: Item) {
  if (item.kind !== "资料库" || item.url) return item;
  const url = originalUrl(item);
  return url
    ? { ...item, url, note: webUrl(item.note) === url ? "" : item.note }
    : item;
}
