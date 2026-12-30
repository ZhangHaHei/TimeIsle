import { useEffect, useRef, useState } from "react";
import type { Data } from "./model";
import { maxCopyLength } from "./study";
import {
  fetchPreview,
  previewUrl,
  scanTextFiles,
  type TextScan,
} from "./readingTools";
import "./readingTools.css";

export function WebPreview({
  href,
  occupied,
  accept,
}: {
  href: string;
  occupied: boolean;
  accept: (text: string) => void;
}) {
  const url = previewUrl(href);
  const [preview, set] = useState(""),
    [busy, work] = useState(false),
    [error, fail] = useState("");
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function read() {
    const controller = new AbortController();
    current.current = controller;
    const timeout = setTimeout(() => controller.abort("timeout"), 12000);
    work(true);
    set("");
    fail("");
    try {
      const text = await fetchPreview(url, controller.signal);
      if (!controller.signal.aborted) set(text);
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e.message : "读取失败，请手动粘贴正文。");
      else if (controller.signal.reason === "timeout")
        fail("读取超时，请稍后再试。");
    } finally {
      clearTimeout(timeout);
      current.current = null;
      work(false);
    }
  }
  if (!url) return null;
  const length = Array.from(preview).length;
  return (
    <details className="web-preview">
      <summary>从原文读取纯文字</summary>
      <p>{url}</p>
      <small>
        仅在你允许后，本机会直接访问上方地址一次，原站会收到访问请求。只读取可公开访问的
        UTF-8 静态文字（最多 1
        MiB），不携带登录信息，不跟随跳转。请确认你有权保存原文。
      </small>
      <div className="inline">
        {busy ? (
          <button type="button" onClick={() => current.current?.abort()}>
            取消读取
          </button>
        ) : (
          <button type="button" className="soft" onClick={read}>
            允许本次读取
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <small>
            预览 · {length} 字。请核对提取结果，采用后再点保存。
            {occupied && "请先保存或清空已有草稿。"}
          </small>
          <pre>{preview}</pre>
          <div className="inline">
            <button
              type="button"
              className="soft"
              disabled={occupied}
              onClick={() => {
                accept(
                  length > maxCopyLength
                    ? Array.from(preview).slice(0, maxCopyLength).join("")
                    : preview,
                );
                set("");
              }}
            >
              {length > maxCopyLength ? "采用前 10 万字" : "采用预览文字"}
            </button>
            <button type="button" onClick={() => set("")}>
              丢弃预览
            </button>
          </div>
        </>
      )}
    </details>
  );
}

export function useTextSearch(data: Data) {
  const [result, set] = useState<TextScan | null>(null);
  const [busy, work] = useState(false);
  const [failed, fail] = useState(false);
  const active = useRef<AbortController | null>(null);
  const items = data.items;
  const remote = data.cache?.remote;
  useEffect(() => {
    set(null);
    fail(false);
    work(false);
    return () => active.current?.abort();
  }, [items, remote]);
  async function scan() {
    const controller = new AbortController();
    active.current = controller;
    fail(false);
    work(true);
    try {
      const value = await scanTextFiles(items, remote ?? {}, controller.signal);
      if (!controller.signal.aborted) set(value);
    } catch {
      if (!controller.signal.aborted) fail(true);
    } finally {
      if (active.current === controller) {
        active.current = null;
        work(false);
      }
    }
  }
  const ready = result?.items === items ? result : null;
  const control = items.some((i) => i.files?.length) ? (
    <div className="file-search">
      {failed && <small role="alert">无法完成附件搜索，请重试。</small>}
      {busy ? (
        <button onClick={() => active.current?.abort()}>
          停止读取本机附件
        </button>
      ) : ready ? (
        <>
          <button onClick={() => set(null)}>关闭附件正文搜索</button>
          <small role="status">已读 {ready.count} 个</small>
          {!!ready.skipped.length && (
            <details>
              <summary>跳过 {ready.skipped.length} 个</summary>
              <div>
                {ready.skipped.map(({ name, reason }, i) => (
                  <small key={i}>
                    {name} · {reason}
                  </small>
                ))}
              </div>
            </details>
          )}
        </>
      ) : (
        <>
          <button onClick={scan}>搜索本机附件正文</button>
          <small>
            仅本次 · TXT / MD / DOCX / PPTX / XLSX · 单件 1 MiB，合计 8
            MiB。Office 文档中的隐藏页和单元格也可能被检索。
          </small>
        </>
      )}
    </div>
  ) : null;
  return { control, bodies: ready?.bodies, sources: ready?.sources };
}
