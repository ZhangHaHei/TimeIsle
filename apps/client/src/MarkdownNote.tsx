import { useMemo, useRef, useState, type ReactNode } from "react";
import { marked, type Token, type Tokens } from "marked";
import { ImagePlus, Download, Eye, Code2 } from "lucide-react";
import {
  compactSource,
  exportNote,
  imageData,
  inlineImage,
  webUrl,
} from "./library";
import type { Item } from "./model";

// Render only document elements. HTML remains text and remote images require a click.
function render(tokens: Token[] | undefined): ReactNode {
  return tokens?.map((t, i) => {
    const children = () => render("tokens" in t ? t.tokens : undefined);
    switch (t.type) {
      case "space":
        return null;
      case "heading":
        return (
          <h3 key={i} className={"heading-" + t.depth}>
            {children()}
          </h3>
        );
      case "paragraph":
        return <p key={i}>{children()}</p>;
      case "strong":
        return <strong key={i}>{children()}</strong>;
      case "em":
        return <em key={i}>{children()}</em>;
      case "del":
        return <del key={i}>{children()}</del>;
      case "codespan":
        return <code key={i}>{t.text}</code>;
      case "code":
        return (
          <pre key={i}>
            <code>{t.text}</code>
          </pre>
        );
      case "blockquote":
        return <blockquote key={i}>{children()}</blockquote>;
      case "hr":
        return <hr key={i} />;
      case "br":
        return <br key={i} />;
      case "list": {
        const list = t as Tokens.List;
        const Tag = list.ordered ? "ol" : "ul";
        return (
          <Tag key={i} start={list.start || undefined}>
            {list.items.map((row, j) => (
              <li key={j}>{render(row.tokens)}</li>
            ))}
          </Tag>
        );
      }
      case "checkbox":
        return t.checked ? "☑ " : "☐ ";
      case "table": {
        const table = t as Tokens.Table;
        return (
          <div className="table-scroll" key={i}>
            <table>
              <thead>
                <tr>
                  {table.header.map((cell, j) => (
                    <th key={j}>{render(cell.tokens)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, j) => (
                  <tr key={j}>
                    {row.map((cell, k) => (
                      <td
                        key={k}
                        style={{ textAlign: cell.align || undefined }}
                      >
                        {render(cell.tokens)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case "image":
        if (inlineImage.test(t.href))
          return <img key={i} src={t.href} alt={t.text || "笔记图片"} />;
        return webUrl(t.href) ? (
          <a key={i} href={webUrl(t.href)} target="_blank" rel="noreferrer">
            外部图片 · {t.text || "打开"}
          </a>
        ) : (
          <span key={i}>图片 · {t.text || "未嵌入"}</span>
        );
      case "link":
        return webUrl(t.href) ? (
          <a key={i} href={webUrl(t.href)} target="_blank" rel="noreferrer">
            {children()}
          </a>
        ) : (
          <span key={i}>{children()}</span>
        );
      case "text":
        return t.tokens ? children() : t.text;
      default:
        return t.raw;
    }
  });
}
export function MarkdownPreview({ text }: { text: string }) {
  const result = useMemo(() => {
    try {
      return render(marked.lexer(text, { gfm: true, breaks: true }));
    } catch {
      return <p>无法预览此文档，原始内容仍可编辑和导出。</p>;
    }
  }, [text]);
  return <div className="md">{result || "暂无正文"}</div>;
}

export function MarkdownNote({
  draft,
  onChange,
  preview,
  toggle,
  dirty,
}: {
  draft: Item;
  onChange: (text: string) => void;
  preview: boolean;
  toggle: (on: boolean) => void;
  dirty: boolean;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const attach = useRef<HTMLInputElement>(null);
  const [message, say] = useState("");
  const source = useMemo(() => compactSource(draft.note), [draft.note]);
  function insert(text: string) {
    const field = input.current;
    if (!field) return;
    const a = field.selectionStart,
      b = field.selectionEnd;
    const next = source.restore(
      field.value.slice(0, a) + text + field.value.slice(b),
    );
    onChange(next);
    requestAnimationFrame(() => {
      const pos = a + compactSource(text).text.length;
      field.focus();
      field.setSelectionRange(pos, pos);
    });
  }
  async function addImage(file: File) {
    const field = input.current;
    try {
      say("正在读取图片…");
      const url = await imageData(file);
      if (!field || field !== input.current) return;
      if (field.value !== source.text) {
        say("正文已变化，请重新插入图片");
        return;
      }
      if (draft.note.length + url.length > 8 * 1024 * 1024)
        throw Error("单篇笔记含图片请控制在 8 MiB 内");
      insert("\n![笔记图片](" + url + ")\n");
      say("已嵌入图片，预览可查看。删除图片标记即可移除。");
    } catch (e) {
      say((e as Error).message);
    }
  }
  return (
    <div className="note-editor">
      <div className="inline">
        <button type="button" className="soft" onClick={() => toggle(!preview)}>
          {preview ? (
            <>
              <Code2 />
              返回编辑
            </>
          ) : (
            <>
              <Eye />
              预览 Markdown
            </>
          )}
        </button>
        {!preview && (
          <button type="button" onClick={() => attach.current?.click()}>
            <ImagePlus />
            插图
          </button>
        )}
        <input
          hidden
          ref={attach}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="插入图片"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void addImage(file);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={async () => {
            say("");
            try {
              if ((await exportNote(draft)) === "saved")
                say("已另存 Markdown 笔记");
            } catch (e) {
              say(e instanceof Error ? e.message : "导出未完成，请重试");
            }
          }}
        >
          <Download />
          导出 .md
        </button>
      </div>
      {preview ? (
        <MarkdownPreview text={draft.note} />
      ) : (
        <>
          <label>
            Markdown 正文
            <textarea
              ref={input}
              rows={10}
              value={source.text}
              placeholder="写下想法，或粘贴图片…"
              onPaste={(e) => {
                const file = Array.from(e.clipboardData.files).find((f) =>
                  f.type.startsWith("image/"),
                );
                if (file) {
                  e.preventDefault();
                  void addImage(file);
                }
              }}
              onChange={(e) => onChange(source.restore(e.target.value))}
            />
          </label>
          <div className="inline note-tools">
            <button
              type="button"
              onClick={() => insert("\n## 现象\n\n## 尝试\n\n## 解决方案\n")}
            >
              问题模板
            </button>
            <button
              type="button"
              onClick={() =>
                insert("\n| 项目 | 结果 |\n| --- | --- |\n|  |  |\n")
              }
            >
              插入表格
            </button>
            <button type="button" onClick={() => insert("\n~~~\n\n~~~\n")}>
              代码块
            </button>
          </div>
        </>
      )}
      {draft.files && (
        <small>
          导出 .md 只含笔记与配图，附件可单独下载或随 JSON 备份导出。
        </small>
      )}
      <small role="status">
        {dirty ? "有未保存的修改" : "已保存到本机"}
        {message && " · " + message}
      </small>
    </div>
  );
}
