import { useState, type ReactNode } from "react";
import {
  FolderOpen,
  Play,
  Plus,
  Star,
  Columns3,
  LayoutGrid,
} from "lucide-react";
import {
  date,
  duration,
  stages,
  type Item,
  type Log,
  type Kind,
} from "./model";
import { Checklist } from "./TaskFields";
import { closed, projectPlan, stageChange } from "./dayPlan";
import { ProjectBoard } from "./ProjectBoard";

export function ProjectFields({
  project: p,
  update,
}: {
  project: Item;
  update: (changes: Partial<Item>) => void;
}) {
  return (
    <>
      <label>
        项目目标
        <input
          value={p.goal || ""}
          placeholder="怎样算完成？"
          onChange={(e) => update({ goal: e.target.value })}
        />
      </label>
      <div className="grid">
        <label>
          项目阶段
          <select
            value={p.stage || "进行"}
            onChange={(e) => {
              const stage = e.target.value as Item["stage"];
              if (stage) update(stageChange(stage));
            }}
          >
            {stages.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          进度方式
          <select
            value={p.progressMode || "tasks"}
            onChange={(e) =>
              update({ progressMode: e.target.value as Item["progressMode"] })
            }
          >
            <option value="tasks">直接任务完成比例</option>
            <option value="amount">手动数量</option>
            <option value="notes">只做记录</option>
          </select>
        </label>
      </div>
      {p.progressMode === "amount" && (
        <div className="grid">
          <label>
            当前数量
            <input
              type="number"
              min="0"
              step="any"
              value={p.amount ?? ""}
              onChange={(e) =>
                update({
                  amount: e.target.value ? Number(e.target.value) : undefined,
                })
              }
            />
          </label>
          <label>
            目标数量
            <input
              type="number"
              min="0"
              step="any"
              value={p.target ?? ""}
              onChange={(e) =>
                update({
                  target: e.target.value ? Number(e.target.value) : undefined,
                })
              }
            />
          </label>
        </div>
      )}
      <label>
        恢复条件
        <input
          value={p.resumeWhen || ""}
          placeholder="例如，收到第一块样板后"
          onChange={(e) => update({ resumeWhen: e.target.value })}
        />
      </label>
      <Checklist task={p} update={update} editing />
    </>
  );
}

export type ProjectProps = {
  activeProject?: string;
  items: Item[];
  tasks: Item[];
  logs: Log[];
  save: (p: Item) => void;
  editor: (p: Item) => void;
  create: (kind: Kind, attrs?: Partial<Item>) => void;
  list: (items: Item[]) => ReactNode;
  begin: (task: Item) => void;
};
export function Projects(props: ProjectProps) {
  const [board, showBoard] = useState(false);
  const [filter, select] = useState("全部");
  const projects = props.items
    .filter((i) => i.kind === "项目")
    .sort((a, b) => Number(!!b.watched) - Number(!!a.watched));
  const watched = projects.filter((p) => p.watched).length;
  const shown = projects.filter(
    (p) =>
      filter === "全部" ||
      (filter === "关注"
        ? p.watched
        : filter === "暂停"
          ? p.paused
          : filter === "已结束"
            ? closed(p)
            : !p.paused && !closed(p)),
  );
  return (
    <div className="stack planner">
      <header>
        <div>
          <h2>当前关注 · {watched}</h2>
          <small>
            {watched > 3
              ? "关注较多，可以先放下几个。"
              : "建议同时关注 1–3 个项目。"}
          </small>
        </div>
        <button
          className="primary"
          onClick={() => {
            select("全部");
            props.create("项目");
          }}
        >
          <Plus />
          新增项目
        </button>
      </header>
      <div className="project-tools">
        <div className="inline">
          {["全部", "关注", "推进中", "暂停", "已结束"].map((x) => (
            <button
              key={x}
              aria-pressed={filter === x}
              className={filter === x ? "soft" : ""}
              onClick={() => select(x)}
            >
              {x}
            </button>
          ))}
        </div>
        <div className="board-switch">
          <button
            className={!board ? "soft" : ""}
            aria-pressed={!board}
            onClick={() => showBoard(false)}
          >
            <LayoutGrid />
            卡片
          </button>
          <button
            className={board ? "soft" : ""}
            aria-pressed={board}
            onClick={() => showBoard(true)}
          >
            <Columns3 />
            看板
          </button>
        </div>
      </div>
      {board && shown.length > 0 ? (
        <ProjectBoard {...props} projects={shown} />
      ) : (
        <div className="project-grid">
          {shown.map((p) => (
            <ProjectCard key={p.id} {...props} project={p} />
          ))}
          {!shown.length && (
            <section>
              {projects.length
                ? "此分类下暂无项目。"
                : "添加一个想推进的项目。"}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function ProjectCard({
  project: p,
  tasks,
  items,
  logs,
  list,
  create,
  save,
  editor,
  begin,
}: ProjectProps & { project: Item }) {
  const [pausing, setPausing] = useState(false);
  const [condition, write] = useState("");
  const { linked, open, next, progress } = projectPlan(p, tasks);
  const records = logs
    .filter((l) => l.project === p.id)
    .sort((a, b) => b.time - a.time);
  const related = items.filter(
    (i) => i.project === p.id && ["笔记", "资料库"].includes(i.kind),
  );
  const update = (changes: Partial<Item>) => save({ ...p, ...changes });
  const latest =
    next &&
    logs
      .filter(
        (l) =>
          !l.manual && l.tid === next.id && (!l.project || l.project === p.id),
      )
      .sort((a, b) => (b.savedAt ?? b.time) - (a.savedAt ?? a.time))[0];
  const state = p.stage || "进行";
  return (
    <section className="project-card">
      <header>
        <h2>
          <FolderOpen />
          <button onClick={() => editor(p)}>{p.title}</button>
        </h2>
        {!closed(p) && (
          <button
            className="day-star"
            aria-label={(p.watched ? "取消关注 " : "关注 ") + p.title}
            aria-pressed={!!p.watched}
            onClick={() => update({ watched: !p.watched })}
          >
            <Star fill={p.watched ? "currentColor" : "none"} />
          </button>
        )}
      </header>
      <header>
        <small>
          {p.paused ? "已暂停 · " : ""}
          {state} · {duration(records.reduce((s, l) => s + l.sec, 0))} 专注
        </small>
        {!closed(p) &&
          (p.paused ? (
            <button className="soft" onClick={() => update({ paused: false })}>
              恢复项目
            </button>
          ) : (
            <button
              onClick={() => {
                write(p.resumeWhen || "");
                setPausing(true);
              }}
            >
              暂停项目
            </button>
          ))}
      </header>
      {p.goal && (
        <p>
          <b>目标</b> · {p.goal}
        </p>
      )}
      {p.note && <p>{p.note}</p>}
      {pausing ? (
        <div className="next-action">
          <label>
            恢复条件
            <input
              placeholder="等什么条件满足后再继续？"
              value={condition}
              onChange={(e) => write(e.target.value)}
            />
          </label>
          <div className="inline">
            <button
              className="soft"
              onClick={() => {
                update({ paused: true, resumeWhen: condition.trim() });
                setPausing(false);
              }}
            >
              确认暂停
            </button>
            <button onClick={() => setPausing(false)}>取消</button>
          </div>
        </div>
      ) : (
        <>
          {p.resumeWhen && <p>恢复条件 · {p.resumeWhen}</p>}
          {p.paused && <p>暂停期间保留计划和截止提醒，恢复后可继续专注。</p>}
          {!closed(p) && (
            <div className="next-action">
              <header>
                <b>下一步</b>
                {next && !p.paused && (
                  <button className="soft" onClick={() => begin(next)}>
                    <Play size={16} />
                    开始专注
                  </button>
                )}
              </header>
              {next ? (
                <>
                  <select
                    aria-label="选择下一步"
                    value={next.id}
                    onChange={(e) => update({ nextTask: e.target.value })}
                  >
                    {open.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                  {latest?.more && (
                    <small>
                      上次停在 · {latest.next || latest.note || latest.title}
                    </small>
                  )}
                </>
              ) : (
                <small>
                  {linked.length ? "已完成全部任务" : "添加任务，确定第一步"}
                </small>
              )}
            </div>
          )}
        </>
      )}
      {progress ? (
        <header className="project-progress">
          <small>
            {p.progressMode === "amount" ? "数量" : "任务"} {progress.value} /{" "}
            {progress.total}
          </small>
          <progress
            aria-label="项目进度"
            value={Math.min(progress.value, progress.total)}
            max={progress.total}
          />
        </header>
      ) : (
        <small>
          {p.progressMode === "notes"
            ? "只做记录"
            : p.progressMode === "amount"
              ? "尚未设置目标数量"
              : "暂无任务进度"}
        </small>
      )}
      <Checklist task={p} update={update} />
      <header>
        <b>项目任务 · {linked.length}</b>
        <button
          aria-label="添加项目任务"
          onClick={() => create("待办", { project: p.id })}
        >
          <Plus />
          添加任务
        </button>
      </header>
      {linked.length > 0 && list(linked)}
      <details>
        <summary>资料与笔记 · {related.length}</summary>
        <div className="inline">
          <button
            className="soft"
            onClick={() => create("资料库", { project: p.id })}
          >
            添加资料
          </button>
          <button
            className="soft"
            onClick={() => create("笔记", { project: p.id })}
          >
            添加笔记
          </button>
          {(["问题", "复盘", "作品"] as const).map((name) => (
            <button
              key={name}
              onClick={() =>
                create(name === "作品" ? "资料库" : "笔记", {
                  project: p.id,
                  tags: [name],
                })
              }
            >
              记录{name}
            </button>
          ))}
        </div>
        {related.length > 0 && list(related)}
      </details>
      <details>
        <summary>专注记录 · {records.length}</summary>
        {records.map((l) => (
          <div key={l.id} className="log">
            <small>
              {date(l.time)} · {l.dir} · {duration(l.sec)}
            </small>
            <div>
              <b>{l.title}</b>
            </div>
            {l.note && <p>{l.note}</p>}
            {l.next && <p>下次 · {l.next}</p>}
          </div>
        ))}
        {!records.length && <small>尚无保存了项目归属的记录。</small>}
      </details>
    </section>
  );
}
