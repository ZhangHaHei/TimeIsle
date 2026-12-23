export const fold = (text: string) => text.normalize("NFKC").toLowerCase();
export const tagKey = (tag: string) => fold(tag);
export function parseTags(text: string) {
  const names = new Map<string, string>();
  for (const word of text.normalize("NFKC").split(/[\s,、#]+/u)) {
    if (word && !names.has(tagKey(word))) names.set(tagKey(word), word);
  }
  return [...names.values()];
}
export function validTags(tags: unknown): tags is string[] {
  return (
    Array.isArray(tags) &&
    tags.length <= 12 &&
    tags.every(
      (tag) =>
        typeof tag === "string" &&
        tag.length > 0 &&
        [...tag].length <= 24 &&
        !/[\s,、#\p{Cc}]/u.test(tag.normalize("NFKC")),
    ) &&
    new Set(tags.map(tagKey)).size === tags.length
  );
}
export function tagList(items: { tags?: string[] }[]) {
  const counts = new Map<string, { name: string; count: number }>();
  for (const item of items)
    for (const name of item.tags ?? []) {
      const key = tagKey(name);
      const row = counts.get(key);
      if (row) row.count++;
      else counts.set(key, { name, count: 1 });
    }
  return [...counts.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"),
  );
}
export function termsOf(query: string) {
  const terms: string[] = [],
    tags: string[] = [];
  for (const word of fold(query).trim().split(/\s+/u)) {
    if (word.startsWith("#")) tags.push(...parseTags(word));
    else if (word) terms.push(word);
  }
  return { terms, tags };
}
export function matches(
  text: string,
  tags: string[],
  query: ReturnType<typeof termsOf>,
) {
  return (
    query.tags.every((t) => tags.includes(t)) &&
    query.terms.every((t) => text.includes(t))
  );
}
