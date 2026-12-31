import { date, duration, make } from "./model";
import { boundary } from "./practice";
import type { reviewFacts, ReviewScope } from "./reviewFacts";

export type Reflection = {
  thoughts: string;
  interruption: string;
  next: string;
};
type Facts = ReturnType<typeof reviewFacts>;
export type ReviewSection = { label: string; lines: string[] };

const exact = (s: number) =>
  duration(s) + (s >= 60 && s % 60 ? " " + (s % 60) + "秒" : "");

// An imported title may span several lines or contain image syntax. Only
// the author's own reflection is Markdown. Facts are plain list entries.
const literal = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_{}[\]<>#!~|&]/g, "\\$&");

export function prepareReview(facts: Facts, scope: ReviewScope) {
  const { unit, seconds, previousSeconds } = facts;
  const title = (unit === "日" ? "日回顾" : unit + "报") + " · " + facts.label;
  const change = seconds - previousSeconds;
  const comparison =
    change === 0
      ? "持平"
      : (change > 0 ? "多 " : "少 ") + exact(Math.abs(change));
  const end = boundary(facts.end, scope.hour);
  const range = [
    scope.selected ? "单一方向" : "全部方向",
    scope.hour + " 点换日",
    scope.now < end ? "周期尚未结束" : "",
    facts.demo ? "含示例数据" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const comparisonLine =
    "投入 " +
    exact(seconds) +
    " · 开始 " +
    facts.count +
    " 次，" +
    (unit === "日" ? "比前一天" : "比上" + unit) +
    comparison +
    "。";
  const summary = [
    "# " + title,
    range,
    comparisonLine,
    "完成 " +
      facts.done.length +
      " 项 · 阶段成果 " +
      facts.outcomes.length +
      " 项 · 待续 " +
      facts.continuing.length +
      " 项",
  ].join("\n\n");
  const sections: ReviewSection[] = [
    {
      label: "方向分布",
      lines: facts.groups.map(
        (g) =>
          literal(g.dir) + " · " + exact(g.seconds) + " · " + g.count + " 次",
      ),
    },
    { label: "已完成事项", lines: facts.done.map((i) => literal(i.title)) },
    {
      label: "阶段成果",
      lines: facts.outcomes.map((o) => o.day + " · " + literal(o.text)),
    },
    { label: "下次继续", lines: facts.continuing.map((l) => literal(l.title)) },
  ];
  return { title, comparisonLine, summary, sections, nextDate: facts.end };
}

export type ReviewPaper = ReturnType<typeof prepareReview>;
export function reviewText(
  paper: ReviewPaper,
  selected: ReadonlySet<number>[],
  reflection: Reflection,
) {
  const blocks = [paper.summary];
  paper.sections.forEach(({ label, lines }, index) => {
    const visible = lines.filter((_, i) => selected[index]?.has(i));
    if (visible.length)
      blocks.push(
        "## " + label + "\n\n" + visible.map((s) => "- " + s).join("\n"),
      );
  });
  for (const [label, body] of [
    ["我的回顾", reflection.thoughts],
    ["中断原因", reflection.interruption],
    ["下一步", reflection.next],
  ]) {
    if (body.trim()) blocks.push("## " + label + "\n\n" + body.trim());
  }
  return blocks.join("\n\n") + "\n";
}

export function reviewNote(paper: ReviewPaper, text: string) {
  return make("笔记", paper.title, { note: text, tags: ["复盘"] });
}

// Open the normal editor with one proposed action. No task is persisted here.
export function reviewAction(
  source: string,
  paper: ReviewPaper,
  next: string,
  today = date(),
) {
  const title = next.trim().split(/\r?\n/, 1)[0]?.trim();
  if (!title) return;
  return make("待办", title, {
    source,
    date: paper.nextDate < today ? today : paper.nextDate,
  });
}
