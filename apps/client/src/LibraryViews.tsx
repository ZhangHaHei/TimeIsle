import { useRef, useState, useMemo } from "react";
import {
  BookOpen,
  NotebookPen,
  ArrowUpRight,
  Plus,
  Upload,
  Link2,
  ImagePlus,
  Search,
  ListPlus,
  ListChecks,
} from "lucide-react";
import { make, type Item } from "./model";
import {
  findItems,
  imageOf,
  imageData,
  originalUrl,
  noteText,
  readingState,
  duplicateOf,
  webUrl,
} from "./library";
import { ProgressLine } from "./StudyView";
import { positionText, progressFilters, progressMatches } from "./study";
import {
  category as fileCategory,
  types as fileTypes,
} from "./attachmentCenter";
import "./library.css";

const types = ["未读", "在读", "已读"];
const categories = (items: Item[]) =>
  Array.from(
    new Set(items.map((i) => i.category).filter((x): x is string => !!x)),
  );
function reading(value: string) {
  return {
    done: value === "已读",
    reading: value === "在读" ? true : undefined,
  };
}
export function Library({
  study,
  searchTag,
  collect,
  browse,
  count,
  kind,
  items,
  editor,
  save,
  convert,
}: {
  study: (i: Item) => void;
  searchTag: (tag: string) => void;
  collect: () => void;
  browse: (item: Item) => void;
  count: (item: Item) => number;
  kind: "笔记" | "资料库";
  items: Item[];
  editor: (i: Item) => void;
  save: (i: Item) => void;
  convert: (i: Item) => void;
}) {
  const library = kind === "资料库";
  const [query, search] = useState(""),
    [queueOnly, limitQueue] = useState(false),
    [material, setMaterial] = useState(""),
    [progress, setProgress] = useState(""),
    [status, filter] = useState(""),
    [category, select] = useState(""),
    [view, layout] = useState("卡片"),
    [error, fail] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const base = useMemo(
    () => items.filter((i) => i.kind === kind),
    [items, kind],
  );
  const groups = categories(base);
  const current = groups.includes(category) ? category : "";
  const matches = useMemo(
    () => findItems(base, query, items),
    [base, query, items],
  );
  const subset = matches.filter(
    (i) =>
      (!queueOnly || !!i.study) &&
      (!material ||
        (material === "链接"
          ? !!originalUrl(i)
          : material === "阅读副本"
            ? !!i.readingCopies?.length
            : (material === "图片" && imageOf(i)) ||
              i.files?.some((f) => fileCategory(f) === material))) &&
      progressMatches(i, progress) &&
      (!current || i.category === current),
  );
  const filtered = status
    ? subset.filter((i) => readingState(i) === status)
    : subset;
  async function load(input: File) {
    try {
      if (input.size > 8 * 1024 * 1024)
        throw Error("Markdown 文件请控制在 8 MiB 内");
      const note = new TextDecoder("utf-8", { fatal: true }).decode(
        await input.arrayBuffer(),
      );
      fail("");
      editor(
        make("笔记", input.name.replace(/\.(md|markdown)$/i, ""), { note }),
      );
    } catch (e) {
      fail(
        e instanceof TypeError
          ? "请选择 UTF-8 编码的 Markdown 文件"
          : (e as Error).message,
      );
    }
  }
  return (
    <div className="stack library">
      <header>
        <div>
          <b>
            {base.length} {library ? "份资料" : "篇笔记"}
          </b>
          {library && (
            <small> · {base.filter((t) => !t.done).length} 份待阅读</small>
          )}
        </div>
        <div className="inline">
          {library && (
            <button className="soft" onClick={collect}>
              <Link2 />
              快速收藏
            </button>
          )}
          {!library && (
            <>
              <input
                hidden
                aria-label="选择 Markdown 文件"
                type="file"
                accept=".md,.markdown,text/markdown"
                ref={file}
                onChange={(e) => {
                  const input = e.target.files?.[0];
                  if (input) void load(input);
                  e.target.value = "";
                }}
              />
              <button onClick={() => file.current?.click()}>
                <Upload />
                导入 .md
              </button>
            </>
          )}
          <button className="primary" onClick={() => editor(make(kind))}>
            <Plus />
            {library ? "新增资料" : "新增笔记"}
          </button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="shelf-tools">
        <label className="shelf-search">
          <Search size={18} />
          <input
            type="search"
            aria-label={kind + "全文搜索"}
            placeholder="搜标题、全文、文件名、分类或来源"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <select
          aria-label="筛选分类"
          value={current}
          onChange={(e) => select(e.target.value)}
        >
          <option value="">全部分类</option>
          {groups.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <select
          aria-label="展示方式"
          value={view}
          onChange={(e) => layout(e.target.value)}
        >
          {["卡片", "列表", "瀑布流"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </div>
      {library && (
        <div className="study-filter">
          <button
            className={queueOnly ? "soft" : ""}
            aria-pressed={queueOnly}
            onClick={() => limitQueue(!queueOnly)}
          >
            <ListChecks />
            学习队列 · {base.filter((i) => i.study).length}
          </button>
          <select
            aria-label="资料类型"
            value={material}
            onChange={(e) => setMaterial(e.target.value)}
          >
            <option value="">全部类型</option>
            {["链接", "阅读副本", ...fileTypes].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select
            aria-label="学习进度"
            value={progress}
            onChange={(e) => setProgress(e.target.value)}
          >
            <option value="">全部进度</option>
            {progressFilters.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          {(queueOnly ||
            material ||
            progress ||
            status ||
            current ||
            query) && <small>符合条件 · {filtered.length} 份</small>}
        </div>
      )}
      {library && (
        <div className="inline reading-tabs">
          {["", ...types].map((x) => (
            <button
              key={x}
              aria-pressed={x === status}
              className={x === status ? "soft" : ""}
              onClick={() => filter(x)}
            >
              {x || "全部"} ·{" "}
              {subset.filter((i) => !x || readingState(i) === x).length}
            </button>
          ))}
        </div>
      )}
      {!filtered.length && (
        <section>
          <p>
            {base.length
              ? "没有符合条件的内容"
              : library
                ? "添加一个想稍后阅读的链接。"
                : "写一篇笔记，或导入 Markdown 文件。"}
          </p>
          {!!base.length && (
            <button
              className="soft"
              onClick={() => {
                select("");
                limitQueue(false);
                setProgress("");
                setMaterial("");
                filter("");
                search("");
              }}
            >
              清空筛选
            </button>
          )}
        </section>
      )}
      <div
        className={
          "shelf " +
          (view === "列表" ? "rows" : view === "瀑布流" ? "masonry" : "cards")
        }
      >
        {filtered.map((i) => {
          const href = originalUrl(i),
            image = imageOf(i);
          const related = count(i);
          const Icon = library ? BookOpen : NotebookPen;
          return (
            <section key={i.id} className="shelf-entry">
              <header>
                <small>
                  <Icon size={16} />
                  {i.category || (href ? new URL(href).hostname : kind)}
                </small>
                <small>{i.created}</small>
              </header>
              {image && (
                <img src={image} loading="lazy" alt={i.title + " 配图"} />
              )}
              <button className="title" onClick={() => editor(i)}>
                <b>{i.title}</b>
                {i.note && i.note !== href && (
                  <span>{noteText(i.note).slice(0, 280)}</span>
                )}
              </button>
              <div className="inline shelf-meta">
                {href && (
                  <a href={href} target="_blank" rel="noreferrer">
                    打开原文
                    <ArrowUpRight size={14} />
                  </a>
                )}
                {i.files && (
                  <small>{i.files.length} 个附件 · 仅检索文件名</small>
                )}
                {i.category && href && <small>{new URL(href).hostname}</small>}
                {related > 0 && (
                  <button
                    className="connection-trigger"
                    onClick={() => browse(i)}
                  >
                    <Link2 />
                    关联 {related} 项
                  </button>
                )}
                {i.tags?.map((tag) => (
                  <button
                    className="search-tag"
                    key={tag}
                    onClick={() => searchTag(tag)}
                  >
                    #{tag}
                  </button>
                ))}
                {i.demo && <small>示例</small>}
              </div>
              {library && (
                <div className="study-strip">
                  <ProgressLine item={i} open={() => study(i)} />
                  {!i.study && (
                    <button
                      title="加入学习队列"
                      aria-label={"加入学习队列 " + i.title}
                      onClick={() =>
                        save({
                          ...i,
                          study: {
                            recommend: false,
                            pool: "",
                            dir: "",
                            min: 15,
                          },
                        })
                      }
                    >
                      <ListPlus />
                      <span>入队</span>
                    </button>
                  )}
                </div>
              )}
              <footer>
                {library ? (
                  <select
                    aria-label={"阅读状态 " + i.title}
                    value={readingState(i)}
                    onChange={(e) => save({ ...i, ...reading(e.target.value) })}
                  >
                    {types.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                ) : (
                  <small>Markdown</small>
                )}
                {library && (
                  <button
                    onClick={() =>
                      editor(
                        make("笔记", i.title + " · 阅读笔记", {
                          source: i.id,
                          note: i.position
                            ? positionText(i.position) + "\n\n"
                            : "",
                          project: i.project,
                          category: i.category,
                          tags: i.tags,
                        }),
                      )
                    }
                  >
                    写笔记
                  </button>
                )}
                <button onClick={() => convert(i)}>转为待办</button>
              </footer>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function KnowledgeFields({
  draft: d,
  items,
  update,
  merge,
}: {
  draft: Item;
  items: Item[];
  update: (a: Partial<Item>) => void;
  merge: (other: Item) => void;
}) {
  const image = useRef<HTMLInputElement>(null);
  const [error, fail] = useState("");
  const original = items.find((i) => i.id === d.id);
  const duplicate =
    original && originalUrl(original) === originalUrl(d)
      ? undefined
      : duplicateOf(d, items);
  const links = d.links ?? [];
  const choices = items.filter(
    (i) =>
      ["资料库", "笔记", "灵感", "待办"].includes(i.kind) &&
      i.id !== d.id &&
      i.id !== d.source &&
      !links.includes(i.id) &&
      i.source !== d.id &&
      !i.links?.includes(d.id),
  );
  return (
    <>
      {d.kind === "资料库" && (
        <>
          <label>
            原始链接
            <input
              type="url"
              placeholder="https://…"
              value={d.url ?? ""}
              onChange={(e) => update({ url: e.target.value })}
            />
          </label>
          {d.url && !webUrl(d.url) && (
            <small role="alert">请填写有效的 HTTP 或 HTTPS 链接。</small>
          )}
          {duplicate && (
            <div className="duplicate" key={duplicate.id}>
              <b>已收藏 · {duplicate.title}</b>
              <p>链接相同或仅推广参数不同。可返回修改，或保留两份资料。</p>
              {!items.some((i) => i.id === d.id) &&
                !!d.note.trim() &&
                !d.image &&
                !d.files &&
                !links.length &&
                !d.project && (
                  <button
                    type="button"
                    className="soft"
                    onClick={() => merge(duplicate)}
                  >
                    将批注追加到已有资料
                  </button>
                )}
              <label className="inline">
                <input type="checkbox" required name="keepBoth" />
                仍要另存一份
              </label>
            </div>
          )}
          <div className="inline">
            <select
              aria-label="阅读状态"
              value={readingState(d)}
              onChange={(e) => update(reading(e.target.value))}
            >
              {types.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <input
              hidden
              ref={image}
              type="file"
              aria-label="选择资料配图"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const input = e.target,
                  file = input.files?.[0];
                input.value = "";
                if (!file) return;
                try {
                  const data = await imageData(file);
                  if (image.current === input) {
                    update({ image: data });
                    fail("");
                  }
                } catch (e) {
                  fail((e as Error).message);
                }
              }}
            />
            <button type="button" onClick={() => image.current?.click()}>
              <ImagePlus />
              {d.image ? "更换配图" : "添加配图"}
            </button>
            {d.image && (
              <button
                type="button"
                onClick={() => update({ image: undefined })}
              >
                移除配图
              </button>
            )}
          </div>
          {error && <small role="alert">{error}</small>}
        </>
      )}
      <label>
        分类
        <input
          placeholder="例如，编程、音乐或稍后读"
          list="shelf-categories"
          value={d.category ?? ""}
          onChange={(e) => update({ category: e.target.value })}
        />
      </label>
      <datalist id="shelf-categories">
        {categories(items).map((x) => (
          <option key={x} value={x} />
        ))}
      </datalist>
      {choices.length > 0 && (
        <label>
          关联内容
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) update({ links: [...links, e.target.value] });
            }}
          >
            <option value="">选择灵感、资料、笔记或待办</option>
            {choices.map((i) => (
              <option key={i.id} value={i.id}>
                {i.kind} · {i.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="inline">
        {links.map((id) => (
          <button
            key={id}
            type="button"
            className="soft"
            title="解除关联"
            onClick={() => update({ links: links.filter((x) => x !== id) })}
          >
            <Link2 size={15} />
            {items.find((i) => i.id === id)?.title || "来源已移除"} ×
          </button>
        ))}
      </div>
    </>
  );
}
