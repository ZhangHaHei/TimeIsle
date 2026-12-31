import test from "node:test";
import { marked } from "marked";
import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import { WEEK } from "../apps/client/src/growth.ts";
import { reviewFacts } from "../apps/client/src/reviewFacts.ts";
import {
  prepareReview,
  reviewNote,
  reviewText,
  reviewAction,
} from "../apps/client/src/reviewWriting.ts";

const now = +new Date("2026-12-30T12:19:00");
const scope = { selected: "个人方向", hour: 4, period: WEEK, offset: 0, now };
const empty = { thoughts: "", interruption: "", next: "" };
const snapshot = {
  dirs: [scope.selected],
  pools: [],
  timer: null,
  dark: false,
  items: [
    make("待办", "个人事项", {
      dir: scope.selected,
      done: true,
      completedAt: now,
      note: "正文保密",
    }),
    make("待办", "另一个事项", {
      dir: scope.selected,
      done: true,
      completedAt: now,
    }),
    make("笔记", "日记", { note: "日记正文" }),
  ],
  logs: [
    {
      id: "log",
      tid: "id",
      dir: scope.selected,
      time: now,
      title: "练习标题",
      note: "保密进展",
      next: "保密下一步",
      more: false,
      sec: 3661,
    },
  ],
  growth: [
    {
      dir: scope.selected,
      next: "方向计划",
      outcomes: [{ id: "o", day: "2026-12-30", text: "个人成果" }],
    },
  ],
};
const paper = prepareReview(reviewFacts(snapshot, scope), scope);
test("A08c 草稿只带汇总时间和数量，个人内容均需主动选择", () => {
  const summary = reviewText(paper, [], empty);
  assert.match(summary, /单一方向 · 4 点换日 · 周期尚未结束/);
  assert.match(summary, /投入 1小时1分 1秒 · 开始 1 次，比上周多 1小时1分 1秒/);
  assert.match(summary, /完成 2 项 · 阶段成果 1 项 · 待续 0 项/);
  assert.doesNotMatch(
    summary,
    /个人|保密|练习标题|日记|方向计划|另一个事项|中断原因|下一步/,
  );
  const detail = reviewText(paper, [new Set([0]), new Set([1]), new Set([0])], {
    ...empty,
    thoughts: "  **自己写的**  ",
  });
  assert.match(detail, /个人方向/);
  assert.match(detail, /另一个事项/);
  assert.match(detail, /个人成果/);
  assert.match(detail, /## 我的回顾\n\n\*\*自己写的\*\*/);
  assert.doesNotMatch(detail, /个人事项|保密|练习标题|日记|方向计划/);
  assert.equal(reviewText(paper, [], empty), summary);
});
test("A08c 任务文字不能插入 Markdown 图片、HTML 或额外标题", () => {
  const title =
    "![" + "意外图片](https://example.invalid)\r\n# 标题 <img src=x>";
  const facts = reviewFacts(
    { ...snapshot, items: [{ ...snapshot.items[0], title }] },
    scope,
  );
  const text = reviewText(
    prepareReview(facts, scope),
    [new Set(), new Set([0])],
    empty,
  );
  assert.match(text, /意外图片/);
  const html = marked.parse(text);
  assert.doesNotMatch(html, /<img|<h1>标题|<script/i);
  assert.equal(html.match(/<h1>/g)?.length, 1);
});
test("A08c 首行转为带来源的待办草稿，历史日期不自动变成过去的计划", () => {
  const next = "  新年读书\n第二行只写在复盘里";
  const text = reviewText(paper, [], { ...empty, next });
  const note = reviewNote(paper, text);
  assert.equal(note.kind, "笔记");
  assert.equal(note.note, text);
  assert.match(note.note, /第二行/);
  assert.deepEqual(note.tags, ["复盘"]);
  const action = reviewAction(note.id, paper, next, "2026-12-31");
  assert.equal(action.title, "新年读书");
  assert.equal(action.date, "2027-01-04");
  assert.equal(action.note, "");
  assert.equal(action.source, note.id);
  assert.equal(
    reviewAction(note.id, paper, next, "2027-02-10").date,
    "2027-02-10",
  );
  assert.equal(reviewAction(note.id, paper, "    \n "), undefined);
});
test("A08c 无记录的过去日期可以只写主观回顾", () => {
  const chosen = { ...scope, day: "2026-06-07" };
  const day = prepareReview(reviewFacts(snapshot, chosen), chosen);
  const text = reviewText(day, [], { ...empty, thoughts: "决定休息" });
  assert.match(text, /日回顾 · 2026-06-07/);
  assert.match(text, /投入 0秒 · 开始 0 次，比前一天持平/);
  assert.match(text, /决定休息/);
  assert.doesNotMatch(text, /尚未结束|中断原因|失败/);
});
