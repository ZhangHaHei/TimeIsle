import { useEffect, useRef, useState } from "react";
import {
  Flag,
  GripVertical,
  Play,
  Plus,
  Star,
  ArrowRight,
  PauseCircle,
} from "lucide-react";
import { duration, stages, type Item } from "./model";
import {
  closed,
  projectLane,
  projectPlan,
  stageChange,
  type ProjectStage,
} from "./dayPlan";
import type { ProjectProps } from "./Projects";
import { Checklist } from "./TaskFields";
import "./projectBoard.css";

const lanes = ["构思", "准备", "进行", "已结束"] as const;
type Move = { from: Item; to: ProjectStage };
function MoveDialog({
  move,
  activeProject,
  tasks,
  items,
  save,
  close,
}: { move: Move; close: () => void } & ProjectProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const { from, to } = move;
  const current = items.find((i) => i.id === from.id);
  const stale =
    !current ||
    current.stage !== from.stage ||
    current.paused !== from.paused ||
    current.watched !== from.watched;
  const done = closed({ stage: to });
  const blocked = done && from.id === activeProject;
  const { open } = projectPlan(from, tasks);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="move-project"
      ref={ref}
      aria-label="调整项目阶段"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div>
        <h2>{from.title}</h2>
        <div className="stage-shift">
          {from.stage || "进行"}
          <ArrowRight />
          {to}
        </div>
        {stale ? (
          <p role="alert">项目已变化，请取消后重新选择。</p>
        ) : blocked ? (
          <p role="alert">这个项目仍有活动计时。请先结束计时，再关闭项目。</p>
        ) : (
          <p>
            {done
              ? "将取消关注并停止推荐项目中的任务。" +
                (open.length
                  ? "仍有 " + open.length + " 条待办，保留原状态和提醒。"
                  : "")
              : from.paused
                ? "更改阶段后仍会暂停。"
                : "可以继续安排下一步。"}
            里程碑、关联内容和历史投入不变。
          </p>
        )}
        <footer>
          <button onClick={close}>取消</button>
          <button
            className="primary"
            disabled={stale || blocked}
            onClick={() => {
              if (current && !stale && !blocked) {
                save({ ...current, ...stageChange(to) });
                close();
              }
            }}
          >
            确认移动
          </button>
        </footer>
      </div>
    </dialog>
  );
}
const dragType = "application/x-timeisle-project";
export function ProjectBoard(props: ProjectProps & { projects: Item[] }) {
  const { projects, editor, tasks, logs, save, create, items, begin } = props;
  const [move, review] = useState<Move | null>(null);
  const [hover, over] = useState("");
  const [dragging, drag] = useState<Item | null>(null);
  const totals = new Map<string, number>();
  for (const l of logs)
    if (l.project) totals.set(l.project, (totals.get(l.project) || 0) + l.sec);
  function stop() {
    over("");
    drag(null);
  }
  function propose(p: Item, to: ProjectStage) {
    stop();
    if ((p.stage || "进行") !== to) review({ from: p, to });
  }
  return (
    <>
      <small>
        拖动项目或选择卡片上的阶段，确认后移动。拖到「已结束」默认选择完成。
      </small>
      <div className="project-board">
        {lanes.map((lane) => {
          const rows = projects.filter((p) => projectLane(p) === lane);
          return (
            <div
              className="project-lane"
              key={lane}
              aria-label={lane + "列"}
              role="region"
              data-lane={lane}
              data-over={hover === lane}
              onDragOver={(e) => {
                if (dragging && projectLane(dragging) !== lane) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  over(lane);
                }
              }}
              onDragLeave={(e) => {
                if (
                  !(e.relatedTarget instanceof Node) ||
                  !e.currentTarget.contains(e.relatedTarget)
                )
                  over("");
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (
                  dragging &&
                  e.dataTransfer.getData(dragType) === dragging.id &&
                  projectLane(dragging) !== lane
                )
                  propose(dragging, lane === "已结束" ? "完成" : lane);
                else stop();
              }}
            >
              <header>
                <b>{lane}</b>
                <small>{rows.length}</small>
                {lane !== "已结束" && (
                  <button
                    aria-label={"新建" + lane + "项目"}
                    onClick={() => create("项目", { stage: lane })}
                  >
                    <Plus size={16} />
                  </button>
                )}
              </header>
              {!rows.length && <small className="empty-lane">暂无项目</small>}
              {rows.map((p) => {
                const { next, progress, open } = projectPlan(p, tasks);
                const steps = p.steps || [],
                  milestone = steps.find((s) => !s.done);
                const source = items.find((i) => i.id === p.source);
                return (
                  <section className="board-project" key={p.id}>
                    <header
                      draggable
                      onDragStart={(e) => {
                        drag(p);
                        e.dataTransfer.setData(dragType, p.id);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={stop}
                    >
                      <GripVertical size={16} />
                      <button
                        className="board-name"
                        draggable
                        onClick={() => editor(p)}
                      >
                        {p.title}
                      </button>
                      {!closed(p) && (
                        <button
                          aria-label={
                            (p.watched ? "取消关注 " : "关注 ") + p.title
                          }
                          aria-pressed={!!p.watched}
                          onClick={() => save({ ...p, watched: !p.watched })}
                        >
                          <Star fill={p.watched ? "currentColor" : "none"} />
                        </button>
                      )}
                    </header>
                    {p.goal && <p>{p.goal}</p>}
                    {source && (
                      <button
                        className="board-source"
                        onClick={() => editor(source)}
                      >
                        来源 · {source.title}
                      </button>
                    )}
                    {p.paused && (
                      <div className="board-break">
                        <PauseCircle />
                        暂停 · {p.resumeWhen || "尚未填写恢复条件"}
                        <button onClick={() => save({ ...p, paused: false })}>
                          恢复项目
                        </button>
                      </div>
                    )}
                    <small>
                      {totals.get(p.id)
                        ? "投入 " + duration(totals.get(p.id)!)
                        : "暂无投入"}
                      {progress &&
                        " · " +
                          (p.progressMode === "amount" ? "数量" : "任务") +
                          " " +
                          progress.value +
                          " / " +
                          progress.total}
                    </small>
                    {progress && (
                      <progress
                        max={progress.total}
                        value={Math.min(progress.total, progress.value)}
                        aria-label="项目进度"
                      />
                    )}
                    <details>
                      <summary>
                        <Flag size={14} />
                        {steps.length
                          ? "里程碑 " +
                            steps.filter((s) => s.done).length +
                            "/" +
                            steps.length
                          : "添加里程碑"}
                      </summary>
                      <Checklist
                        task={p}
                        update={(changes) => save({ ...p, ...changes })}
                      />
                      <button className="soft" onClick={() => editor(p)}>
                        编辑里程碑
                      </button>
                    </details>
                    {milestone && (
                      <small className="board-milestone">
                        {milestone.text}
                      </small>
                    )}
                    {!closed(p) && (
                      <div className="board-next">
                        <header>
                          <b>下一步</b>
                          <button
                            aria-label={"为" + p.title + "添加待办"}
                            onClick={() => create("待办", { project: p.id })}
                          >
                            <Plus size={16} />
                          </button>
                        </header>
                        {next ? (
                          <>
                            <select
                              aria-label={"下一步 " + p.title}
                              value={next.id}
                              onChange={(e) =>
                                save({ ...p, nextTask: e.target.value })
                              }
                            >
                              {open.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.title}
                                </option>
                              ))}
                            </select>
                            {!p.paused && (
                              <button
                                className="soft"
                                onClick={() => begin(next)}
                              >
                                <Play size={14} />
                                开始专注
                              </button>
                            )}
                          </>
                        ) : (
                          <small>还没有下一步</small>
                        )}
                      </div>
                    )}
                    <select
                      className="stage-picker"
                      aria-label={"调整阶段 " + p.title}
                      value={p.stage || "进行"}
                      onChange={(e) =>
                        propose(p, e.target.value as ProjectStage)
                      }
                    >
                      {stages.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </section>
                );
              })}
            </div>
          );
        })}
      </div>
      {move && <MoveDialog {...props} move={move} close={() => review(null)} />}
    </>
  );
}
