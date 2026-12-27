import { useState } from "react";
import { FileList } from "./FileFields";
import {
  Archive,
  BookOpen,
  CheckSquare,
  Layers,
  Lightbulb,
  NotebookPen,
  Star,
  ArrowRight,
  ChevronLeft,
  SkipForward,
} from "lucide-react";
import { bookmarkKey, originalUrl } from "./library";
import type { Item } from "./model";
import { destinations, sourceKind, type Move } from "./inbox";

type Choice = (typeof destinations)[number];
const symbols = {
  灵感: Lightbulb,
  资料库: BookOpen,
  笔记: NotebookPen,
  愿望: Star,
  待办: CheckSquare,
  项目: Layers,
  归档: Archive,
};
function effect(item: Item, to: Choice) {
  if (to === "归档") return "归档";
  return to === "待办" || to === "项目" ? sourceKind(item) + " + " + to : to;
}

export function InboxReview({
  items,
  queue,
  batch,
  commit,
  close,
}: {
  items: Item[];
  queue: Item[];
  batch: boolean;
  commit: (moves: Move[]) => void;
  close: () => void;
}) {
  const [answers, setAnswers] = useState<(Choice | null)[]>([]);
  const [all, choose] = useState<Choice | null>(null);
  const [early, reviewNow] = useState(false);
  const current = !batch && !early ? queue[answers.length] : undefined;
  const moves: Move[] = [];
  queue.forEach((original, index) => {
    const to = batch ? all : answers[index];
    if (to) moves.push({ original, to });
  });
  const urls = new Set(
    items
      .filter((i) => i.kind === "资料库")
      .map((i) => bookmarkKey(originalUrl(i)))
      .filter(Boolean),
  );
  const duplicates = moves.filter((m) => {
    if (m.to === "移回" || !effect(m.original, m.to).startsWith("资料库"))
      return false;
    const url = bookmarkKey(originalUrl(m.original));
    if (!url) return false;
    if (urls.has(url)) return true;
    urls.add(url);
    return false;
  });
  const finished = !batch && !current;
  const hasAction = moves.some((m) => m.to === "待办" || m.to === "项目");
  function next(to: Choice | null) {
    if (batch) choose(to);
    else setAnswers([...answers, to]);
  }
  return (
    <div className="triage">
      {current ? (
        <div aria-live="polite">
          <div className="triage-meter">
            <span>
              第 {answers.length + 1} / {queue.length} 条
            </span>
            <small>{current.created}</small>
          </div>
          <div className="triage-item" key={current.id}>
            <b>{current.title}</b>
            {current.note && <p>{current.note}</p>}
            {current.files && <FileList files={current.files} />}
            {current.image && <img src={current.image} alt="收件图片" />}
          </div>
        </div>
      ) : (
        <div className="triage-meter" aria-live="polite">
          <b>
            {batch
              ? "已选 " + queue.length + " 项"
              : "待确认 " + moves.length + " 项"}
          </b>
          {finished && (
            <small>留在收件箱 {queue.length - moves.length} 项</small>
          )}
        </div>
      )}
      {!finished && (
        <div className="triage-choices" role="group" aria-label="整理去向">
          {destinations.map((to) => {
            const Icon = symbols[to];
            return (
              <button
                key={to}
                aria-pressed={batch ? all === to : undefined}
                onClick={() => next(to)}
              >
                <Icon />
                {to}
              </button>
            );
          })}
          {!batch && (
            <button onClick={() => next(null)}>
              <SkipForward />
              跳过
            </button>
          )}
        </div>
      )}
      {current && (
        <small>
          转为待办或项目时，原文会保留在{sourceKind(current)}
          。跳过的内容留在收件箱。
        </small>
      )}
      {!current && (
        <>
          <div className="triage-list" aria-label="整理预览">
            {queue.map((item, i) => {
              const to = batch ? all : answers[i];
              return (
                <div key={item.id}>
                  <span>{item.title}</span>
                  {to ? (
                    <>
                      <ArrowRight />
                      <b>{effect(item, to)}</b>
                    </>
                  ) : (
                    <small>
                      {batch
                        ? "待选择"
                        : i < answers.length
                          ? "跳过"
                          : "未处理"}
                    </small>
                  )}
                </div>
              );
            })}
          </div>
          {duplicates.length > 0 && (
            <p className="duplicate">
              有 {duplicates.length}{" "}
              个链接已收藏或在本批重复。确认后将另存一份，取消可返回调整。
            </p>
          )}
          {hasAction && (
            <small>
              原文、图片和链接保留在来源中。
              {moves.some((m) => m.to === "待办") &&
                "新建待办预计 15 分钟，暂不排期。"}
            </small>
          )}
          {finished && !moves.length && <p>本轮全部跳过，收件箱保持原样。</p>}
        </>
      )}
      <footer>
        {!batch && answers.length > 0 && (
          <button
            className="soft"
            onClick={() =>
              early ? reviewNow(false) : setAnswers(answers.slice(0, -1))
            }
          >
            <ChevronLeft />
            {early ? "继续整理" : "上一步"}
          </button>
        )}
        <button onClick={close}>
          {finished && !moves.length ? "结束" : "取消"}
        </button>
        {current && moves.length > 0 && (
          <button className="primary" onClick={() => reviewNow(true)}>
            预览已选
          </button>
        )}
        {!current && (!finished || moves.length > 0) && (
          <button
            className="primary"
            disabled={!moves.length}
            onClick={() => commit(moves)}
          >
            确认整理{moves.length ? " " + moves.length + " 项" : ""}
          </button>
        )}
      </footer>
    </div>
  );
}
