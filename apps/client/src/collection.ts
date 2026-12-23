import { bookmarkKey, originalUrl, webUrl } from "./library";
import { make, type Item } from "./model";
import { fold, parseTags, validTags } from "./tags";

export function parseLink(line: string) {
  const text = line.trim();
  if (!text || /[\r\n]/u.test(text) || !/https?:\/\//i.test(text)) return;
  const markdown = /^\[([^\]]*)\]\((https?:\/\/\S+)\)$/i.exec(text);
  const parts = markdown ?? /^(?:(.*?)\s+)?(https?:\/\/\S+)$/i.exec(text);
  if (
    !parts ||
    /https?:\/\//i.test(parts[1] ?? "") ||
    /[<>"\\\u0000-\u001f]/u.test(parts[2])
  )
    return;
  const url = webUrl(parts[2]);
  if (!url) return;
  return { url, title: parts[1]?.trim() || url };
}

export function pastedCapture(text: string) {
  const lines = text.trim().split(/\r\n?|\n/);
  if (lines.length < 2) return;
  if (lines.filter((line) => /https?:\/\//i.test(line)).length > 1)
    return { batch: lines.join("\n") } as const;
  return { title: lines[0], note: lines.slice(1).join("\n") } as const;
}

export type Suggestion = {
  line: number;
  title: string;
  url: string;
  existing?: Item;
  repeat?: number;
};
export function inspectLinks(text: string, items: Item[]) {
  const known = new Map<string, Item>();
  for (const item of items) {
    if (item.kind !== "资料库") continue;
    const key = bookmarkKey(originalUrl(item));
    if (key && !known.has(key)) known.set(key, item);
  }
  const seen = new Map<string, number>();
  const suggestions: Suggestion[] = [],
    invalid: number[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const value = parseLink(line);
    if (!value) {
      invalid.push(index + 1);
      continue;
    }
    const key = bookmarkKey(value.url);
    suggestions.push({
      ...value,
      line: index + 1,
      existing: known.get(key),
      repeat: seen.get(key),
    });
    if (!seen.has(key)) seen.set(key, index + 1);
  }
  return { suggestions, invalid };
}

export function collectLinks(
  rows: Suggestion[],
  category: string,
  rawTags: string,
) {
  const tags = parseTags(rawTags);
  if (!validTags(tags)) throw Error("最多 12 个标签，每个不超过 24 个字符");
  if (!rows.length || rows.some((r) => !webUrl(r.url)))
    throw Error("请选择有效链接");
  return rows.map(({ title, url }) =>
    make("资料库", title, {
      url,
      ...(category.trim() ? { category: category.trim() } : {}),
      ...(tags.length ? { tags } : {}),
    }),
  );
}

export function quickLink(draft: Item) {
  if (draft.kind !== "收件箱") return;
  const link = parseLink(draft.title);
  if (link) return { ...draft, kind: "资料库" as const, ...link };
  const url = webUrl(draft.note);
  if (url)
    return {
      ...draft,
      kind: "资料库" as const,
      url,
      title: draft.title.trim() || url,
      note: "",
    };
}

const comparable = (title: string) => fold(title).trim().replace(/\s+/gu, " ");
export function similarIdea(draft: Item, items: Item[]) {
  if (!["灵感", "收件箱"].includes(draft.kind)) return;
  const title = comparable(draft.title);
  if (!title) return;
  return items.find(
    (i) =>
      i.id !== draft.id &&
      !i.archived &&
      (i.kind === "灵感" || i.kind === "收件箱") &&
      comparable(i.title) === title,
  );
}

export type Connection = { item: Item; reason: string };
export function connections(items: Item[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const graph = new Map<string, Map<string, Connection>>();
  function add(a: Item, b: Item, reason: string) {
    const rows = graph.get(a.id) ?? new Map<string, Connection>();
    if (!rows.has(b.id)) rows.set(b.id, { item: b, reason });
    graph.set(a.id, rows);
  }
  function connect(
    i: Item,
    id: string | undefined,
    forward: string,
    back: string,
  ) {
    const other = id && byId.get(id);
    if (!other || i.id === other.id) return;
    add(i, other, forward);
    add(other, i, back);
  }
  for (const i of items) {
    connect(i, i.source, "原始来源", "由此创建");
    connect(i, i.project, "所属项目", "项目内容");
  }
  for (const i of items)
    for (const id of i.links ?? []) connect(i, id, "主动关联", "关联到这里");
  return graph;
}
