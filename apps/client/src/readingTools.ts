import { officeText, isOffice } from "./officeText";
import { officeBudget, OfficeError, type OfficeReason } from "./officeArchive";
import { fold } from "./tags";
import type { Item, ReadingPosition } from "./model";
import { originalBlob, bytesOf } from "./files";
import { webUrl } from "./library";
import { validPosition } from "./study";

export const textLimit = 1024 * 1024;
export const sessionLimit = 8 * textLimit;
export function positionedUrl(href: string, pos?: ReadingPosition) {
  const original = webUrl(href);
  if (!original || !pos || !validPosition(pos)) return "";
  const url = new URL(original);
  if (url.protocol !== "https:") return "";
  if (
    pos.unit === "page" &&
    /\.pdf$/i.test(url.pathname) &&
    (!url.hash || /^#page=\d+$/i.test(url.hash))
  )
    url.hash = "page=" + pos.value;
  else if (
    pos.unit === "time" &&
    /\.(mp4|m4v|webm|mp3|wav|ogg|oga|ogv|m4a)$/i.test(url.pathname) &&
    (!url.hash || /^#t=\d+(?:\.\d+)?$/i.test(url.hash))
  )
    url.hash = "t=" + pos.value;
  else return "";
  return url.href;
}
export function previewUrl(href: string) {
  const original = webUrl(href);
  if (!original) return "";
  const u = new URL(original);
  if (u.protocol !== "https:") return "";
  u.hash = "";
  return u.href;
}

// Template contents have an inert owner document. Never adopt the parsed nodes.
export function articleText(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const doc = template.content;
  doc
    .querySelectorAll(
      "script,style,template,iframe,object,embed,form,noscript,nav,header,footer,aside,svg,canvas,video,audio,picture,title,head,[hidden],[aria-hidden=true]",
    )
    .forEach((n) => n.remove());
  const root = doc.querySelector("article") ?? doc.querySelector("main") ?? doc;
  root
    .querySelectorAll("br,p,div,h1,h2,h3,h4,h5,h6,li,pre,blockquote,tr,section")
    .forEach((n) => n.after("\n"));
  return (root.textContent ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/[\t ]+/g, " "))
    .filter(Boolean)
    .join("\n");
}
export async function fetchPreview(href: string, signal: AbortSignal) {
  const url = previewUrl(href);
  if (!url) throw Error("只支持没有登录信息的 HTTPS 原文。");
  const response = await fetch(url, {
    method: "GET",
    mode: "cors",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal,
  }).catch(() => {
    throw Error(
      "无法读取，可能是网络限制、跳转或原站未允许跨站读取。可手动粘贴有权保存的内容。",
    );
  });
  const type = (response.headers.get("content-type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const reader = response.body?.getReader();
  const limit = "原文超过 1 MiB，请手动粘贴所需段落。";
  try {
    if (response.status !== 200 || !reader)
      throw Error("没有收到完整正文，请检查原始链接。");
    if (!["text/html", "text/plain", "text/markdown"].includes(type))
      throw Error("只读取 HTML、纯文本和 Markdown 原文。");
    if (Number(response.headers.get("content-length")) > textLimit)
      throw Error(limit);
    let size = 0;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const chunks: string[] = [];
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > textLimit) throw Error(limit);
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    const raw = chunks.join("");
    if (raw.includes("\0")) throw Error("原文包含非文本内容。");
    const text = (type === "text/html" ? articleText(raw) : raw).trim();
    if (!text) throw Error("没有提取到静态正文，可打开原文后手动粘贴。");
    return text;
  } catch (e) {
    await reader?.cancel().catch(() => {});
    if (e instanceof TypeError)
      throw Error("无法读取 UTF-8 文字，可手动粘贴正文。");
    throw e;
  } finally {
    reader?.releaseLock();
  }
}

type SkipReason = "仅云端" | OfficeReason | "读取失败";
export type TextScan = {
  items: Item[];
  bodies: Map<string, string>;
  sources: Map<string, { name: string; text: string }[]>;
  count: number;
  skipped: { name: string; reason: SkipReason }[];
};
export async function scanTextFiles(
  items: Item[],
  remote: Record<string, number>,
  signal: AbortSignal,
) {
  const result: TextScan = {
    items,
    bodies: new Map(),
    sources: new Map(),
    count: 0,
    skipped: [],
  };
  let remaining = sessionLimit,
    output = sessionLimit;
  const budget = officeBudget();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let lastYield = performance.now();
  for (const item of items) {
    const content: string[] = [];
    for (const file of item.files ?? []) {
      if (performance.now() - lastYield > 24) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
      signal.throwIfAborted();
      const { name } = file;
      const skip = (reason: SkipReason) =>
        result.skipped.push({ name, reason });
      const office = isOffice(name);
      if (!office && !/\.(md|txt)$/i.test(name)) {
        skip("不支持");
        continue;
      }
      if ("sha256" in file && remote[file.sha256]) {
        skip("仅云端");
        continue;
      }
      const size =
        "size" in file
          ? file.size
          : Math.floor((file.body.length * 3) / 4) -
            (file.body.endsWith("==") ? 2 : file.body.endsWith("=") ? 1 : 0);
      if (size > textLimit || size > remaining) {
        skip("超出上限");
        continue;
      }
      remaining -= size;
      try {
        const bytes =
          "body" in file
            ? bytesOf(atob(file.body))
            : new Uint8Array(await (await originalBlob([file])).arrayBuffer());
        const text = office
          ? await officeText(name, bytes, budget, signal)
          : decoder.decode(bytes);
        if (text.length > output) throw new OfficeError("超出上限");
        output -= text.length;
        if (text.includes("\0")) throw Error();
        content.push(name + " · " + text);
        const files = result.sources.get(item.id) ?? [];
        files.push({ name, text: fold(text) });
        result.sources.set(item.id, files);
        result.count++;
      } catch (e) {
        skip(e instanceof OfficeError ? e.reason : "读取失败");
      }
      signal.throwIfAborted();
    }
    if (content.length) result.bodies.set(item.id, content.join("\n"));
  }
  return result;
}
