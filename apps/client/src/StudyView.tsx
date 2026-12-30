import { useState } from "react";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  MessageCircleQuestion,
  NotebookPen,
  ListPlus,
} from "lucide-react";
import {
  clock,
  uid,
  type Item,
  type ReadingPosition,
  type StudyMark,
  type StudyPlan,
} from "./model";
import { originalUrl } from "./library";
import { FileList } from "./FileFields";
import {
  maxCopies,
  maxCopyLength,
  maxMarks,
  units,
  parsePosition,
  positionText,
  validStudy,
  questionCount,
} from "./study";
import { WebPreview } from "./ReadingControls";
import { positionedUrl } from "./readingTools";
import { PdfReader } from "./PdfReader";
import "./study.css";

function field(p?: ReadingPosition, n = p?.value) {
  return n === undefined ? "" : p?.unit === "time" ? clock(n) : String(n);
}
export function ProgressLine({
  item: i,
  open,
}: {
  item: Item;
  open: () => void;
}) {
  const questions = questionCount(i);
  const p = i.position;
  return (
    <button className="progress-line" onClick={open}>
      <span>
        <Bookmark size={16} />
        {positionText(p) || "记录进度"}
        {i.study && <small>学习队列</small>}
      </span>
      {!!p?.total && (
        <progress value={p.value} max={p.total} aria-label="阅读进度" />
      )}
      {(!!i.studyMarks?.length || !!i.readingCopies?.length) && (
        <small>
          {[
            i.studyMarks?.length ? i.studyMarks.length + " 条标记" : "",
            questions ? questions + " 个待解问题" : "",
            i.readingCopies?.length ? i.readingCopies.length + " 份副本" : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
      )}
    </button>
  );
}
const sections = ["进度与批注", "阅读副本", "学习队列"] as const;
export function StudyView({
  item,
  dirs,
  pools,
  save,
  changed,
  close,
}: {
  item: Item;
  dirs: string[];
  pools: string[];
  save: (item: Item, task?: StudyMark) => void;
  changed: () => void;
  close: () => void;
}) {
  const [section, setSection] = useState<string>(sections[0]);
  const [unit, setUnit] = useState<ReadingPosition["unit"]>(
      item.position?.unit ?? "page",
    ),
    [value, setValue] = useState(field(item.position)),
    [total, setTotal] = useState(
      item.position?.total ? field(item.position, item.position.total) : "",
    ),
    [text, setText] = useState(""),
    [question, ask] = useState(false),
    [marks, setMarks] = useState(item.studyMarks ?? []),
    [copies, setCopies] = useState(item.readingCopies ?? []),
    [copy, setCopy] = useState(""),
    [queued, queue] = useState(!!item.study),
    [plan, configure] = useState<StudyPlan>(
      item.study ?? {
        recommend: false,
        dir: dirs.includes("读书") ? "读书" : dirs[0] || "",
        pool: pools.includes("学习充电") ? "学习充电" : pools[0] || "",
        min: 15,
      },
    ),
    [error, fail] = useState("");
  const href = originalUrl(item);
  const time = unit === "time",
    pos = parsePosition(unit, value, total);
  const jump = positionedUrl(href, pos);
  const updatePlan = (patch: Partial<StudyPlan>) =>
    configure({ ...plan, ...patch });
  function restore(p?: ReadingPosition) {
    changed();
    if (p) setUnit(p.unit);
    setValue(field(p));
    setTotal(p?.total ? field(p, p.total) : "");
  }
  function submit(task?: StudyMark) {
    const problem = (n: number, msg: string) => {
      setSection(sections[n]);
      fail(msg);
    };
    if ((value.trim() || total.trim()) && !pos)
      return problem(
        0,
        time
          ? "请按 分:秒 或 时:分:秒 填写，当前位置不能超过总时长。"
          : "请填写正整数位置，且不超过总数。",
      );
    if (text.trim() && marks.length >= maxMarks)
      return problem(0, "标记已达上限，请先整理已有标记。");
    if (copy.length > maxCopyLength && Array.from(copy).length > maxCopyLength)
      return problem(1, "副本超过 10 万字，请精简内容后再保存。");
    if (copy.trim() && copies.length >= maxCopies)
      return problem(1, "最多保留 10 个版本，请先移除不需要的副本。");
    if (copy.trim() && copies.some((c) => c.text.trim() === copy.trim()))
      return problem(1, "已有相同的阅读副本，请清空输入或修改内容。");
    if (
      queued &&
      plan.recommend &&
      (!dirs.includes(plan.dir) ||
        !pools.includes(plan.pool) ||
        !Number.isInteger(plan.min) ||
        plan.min < 1 ||
        plan.min > 1440)
    )
      return problem(2, "请选取现有方向和任务池，填写 1–1440 的整数分钟。");
    const next = {
      ...item,
      position: pos,
      study: queued
        ? plan.recommend
          ? plan
          : item.study && !item.study.recommend
            ? item.study
            : { recommend: false, dir: "", pool: "", min: 15 }
        : undefined,
    };
    if (
      pos &&
      !item.done &&
      !item.reading &&
      positionText(item.position) !== positionText(pos)
    )
      next.reading = true;
    if (text.trim() || item.studyMarks)
      next.studyMarks = text.trim()
        ? [
            {
              id: uid(),
              at: Date.now(),
              position: pos,
              type: question ? "question" : "note",
              text: text.trim(),
            },
            ...marks,
          ]
        : marks;
    if (copy.trim() || item.readingCopies)
      next.readingCopies = copy.trim()
        ? [{ id: uid(), at: Date.now(), text: copy }, ...copies]
        : copies;
    if (!validStudy(next)) return problem(2, "请检查学习设置后再试。");
    save(next, task);
  }
  return (
    <form
      className="study-view"
      noValidate
      onChange={() => {
        changed();
        fail("");
      }}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="study-title">
        <b>{item.title}</b>
        {href && (
          <a href={href} rel="noreferrer" target="_blank">
            打开原文
            <ArrowUpRight size={14} />
          </a>
        )}
      </div>
      {!!item.files?.length && (
        <details>
          <summary>原件 · {item.files.length} 个附件</summary>
          <FileList files={item.files} />
        </details>
      )}
      <PdfReader
        files={item.files ?? []}
        position={pos}
        remember={(p) => {
          restore(p);
          setSection(sections[0]);
          fail("");
        }}
      />
      <div className="study-tabs">
        {sections.map((s) => (
          <button
            type="button"
            key={s}
            aria-pressed={section === s}
            onClick={() => setSection(s)}
          >
            {s}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {section === sections[0] && (
        <>
          <div className="study-position">
            <label>
              位置类型
              <select
                value={unit}
                onChange={(e) => {
                  setUnit(e.target.value as ReadingPosition["unit"]);
                  restore();
                }}
              >
                {Object.entries(units).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v === "页"
                      ? "页码"
                      : v === "章"
                        ? "章节"
                        : v === "集"
                          ? "集数"
                          : v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              当前位置
              <input
                inputMode={time ? "text" : "numeric"}
                maxLength={12}
                placeholder={time ? "12:30" : "例如 18"}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
            <label>
              {time ? "总时长" : "总数"}
              <input
                inputMode={time ? "text" : "numeric"}
                maxLength={12}
                placeholder="可选"
                value={total}
                onChange={(e) => setTotal(e.target.value)}
              />
            </label>
          </div>
          <div className="study-hint">
            <small>
              {positionText(pos) ||
                (time
                  ? "例如 12:30 或 1:02:30"
                  : "记录后会标为在读，可随时改为已读。")}
            </small>
            {(value || total) && (
              <button type="button" onClick={() => restore()}>
                清空位置
              </button>
            )}
          </div>
          {jump && (
            <a
              className="open-position"
              href={jump}
              rel="noreferrer"
              target="_blank"
            >
              从{positionText(pos)}打开原文 ↗（需阅读器支持）
            </a>
          )}
          <label>
            随手记
            <textarea
              aria-label="随手记"
              maxLength={2000}
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="在这个位置，有什么想法或问题？"
            />
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={question}
              onChange={(e) => ask(e.target.checked)}
            />
            标为待解问题
          </label>
          {!!marks.length && (
            <div className="study-history">
              {marks.map((m) => (
                <article key={m.id}>
                  <small>
                    {m.type === "note" ? (
                      <NotebookPen />
                    ) : m.type === "resolved" ? (
                      <Check />
                    ) : (
                      <MessageCircleQuestion />
                    )}
                    {m.type === "question"
                      ? "待解问题"
                      : m.type === "resolved"
                        ? "已解决"
                        : "批注"}{" "}
                    · {positionText(m.position) || "未标位置"} ·{" "}
                    {new Date(m.at).toLocaleDateString()}
                  </small>
                  <p>{m.text}</p>
                  <div className="inline">
                    {m.position && (
                      <button type="button" onClick={() => restore(m.position)}>
                        回到此处
                      </button>
                    )}
                    {m.type !== "note" && (
                      <button
                        type="button"
                        onClick={() => {
                          changed();
                          setMarks(
                            marks.map((r) =>
                              r === m
                                ? {
                                    ...r,
                                    type:
                                      m.type === "question"
                                        ? "resolved"
                                        : "question",
                                  }
                                : r,
                            ),
                          );
                        }}
                      >
                        {m.type === "question" ? "标为已解决" : "重新打开"}
                      </button>
                    )}
                    <button type="button" onClick={() => submit(m)}>
                      保存并拆待办
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm("保存后将移除这条标记，继续吗？")) {
                          changed();
                          setMarks(marks.filter((r) => r !== m));
                        }
                      }}
                    >
                      移除
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
      {section === sections[1] && (
        <>
          <small>
            可粘贴或从原文获取文字，供离线阅读和搜索。副本随工作区同步及导出。每版最多
            10 万字，保留至多 10 版。
          </small>
          <WebPreview
            key={href}
            href={href}
            occupied={!!copy}
            accept={(value) => {
              changed();
              fail("");
              setCopy(value);
            }}
          />
          <label>
            新增文字副本
            <textarea
              rows={4}
              value={copy}
              placeholder="粘贴有权保存的正文"
              onChange={(e) => setCopy(e.target.value)}
            />
          </label>
          {copies.map((c, index) => (
            <details key={c.id} className="study-copy" open={!index}>
              <summary>
                {new Date(c.at).toLocaleString()} · {Array.from(c.text).length}{" "}
                字
              </summary>
              <p>{c.text}</p>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("保存后将移除这份副本，继续吗？")) {
                    changed();
                    setCopies(copies.filter((r) => r !== c));
                  }
                }}
              >
                移除此版
              </button>
            </details>
          ))}
        </>
      )}
      {section === sections[2] && (
        <>
          <label className="inline">
            <input
              type="checkbox"
              checked={queued}
              onChange={(e) => {
                queue(e.target.checked);
                if (!e.target.checked)
                  updatePlan({ recommend: false, min: 15 });
              }}
            />
            加入学习队列
          </label>
          <small>
            可在资料库单独查看。退出队列仍保留位置、标记、副本和已建待办。
          </small>
          {queued && (
            <>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={plan.recommend}
                  onChange={(e) =>
                    updatePlan({
                      recommend: e.target.checked,
                      ...(!e.target.checked
                        ? { min: 15 }
                        : {
                            dir:
                              plan.dir ||
                              (dirs.includes("读书") ? "读书" : dirs[0] || ""),
                            pool:
                              plan.pool ||
                              (pools.includes("学习充电")
                                ? "学习充电"
                                : pools[0] || ""),
                          }),
                    })
                  }
                />
                允许「此刻」推荐
              </label>
              {plan.recommend && (
                <>
                  <div className="grid">
                    <label>
                      学习方向
                      <select
                        value={plan.dir}
                        onChange={(e) => updatePlan({ dir: e.target.value })}
                      >
                        <option value="">选择方向</option>
                        {dirs.map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      推荐任务池
                      <select
                        value={plan.pool}
                        onChange={(e) => updatePlan({ pool: e.target.value })}
                      >
                        <option value="">选择任务池</option>
                        {pools.map((p) => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    预计分钟
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={plan.min || ""}
                      onChange={(e) =>
                        updatePlan({ min: Number(e.target.value) })
                      }
                    />
                  </label>
                  <small>
                    <ListPlus />{" "}
                    抽到后由你确认创建待办。已读、有未完成待办或所属项目暂停时不会再推荐。
                  </small>
                </>
              )}
            </>
          )}
        </>
      )}
      <footer>
        <button type="button" onClick={close}>
          取消
        </button>
        <button className="primary">保存学习记录</button>
      </footer>
    </form>
  );
}
