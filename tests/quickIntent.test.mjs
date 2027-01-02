import test from "node:test";
import assert from "node:assert/strict";
import { make } from "../apps/client/src/model.ts";
import {
  parseQuickIntent,
  quickIntent,
  undoIntent,
} from "../apps/client/src/quickIntent.ts";

const now = +new Date("2026-12-31T16:00:00");
const original = "明晚八点提醒我练琴30分钟";
test("CAP-001 明晚八点跨年，识别动作、提醒和预计分钟", () => {
  assert.deepEqual(parseQuickIntent(original, now), {
    date: "2027-01-01",
    title: "练琴",
    min: 30,
    remind: "2027-01-01T20:00",
  });
});
test("本机自然日与下周按周一开始，支持中文时钟和全角时间", () => {
  for (const [text, date, time] of [
    ["今天 16:01 提醒我练琴", "2026-12-31", "16:01"],
    ["明天 ０９：０５ 练琴", "2027-01-01", "09:05"],
    ["明晚八点二十练琴", "2027-01-01", "20:20"],
    ["明早七点钟提醒我练琴", "2027-01-01", "07:00"],
    ["明天提醒我下午三点半练琴", "2027-01-01", "15:30"],
    ["后天凌晨零点练琴", "2027-01-02", "00:00"],
    ["下周一早上七点半练琴", "2027-01-04", "07:30"],
    ["下周二中午十二点一刻练琴", "2027-01-05", "12:15"],
    ["下周三下午两点三刻练琴", "2027-01-06", "14:45"],
    ["下星期四晚上九点零五分练琴", "2027-01-07", "21:05"],
    ["提醒我下周五 17:40 练琴", "2027-01-08", "17:40"],
    ["下周六二十点三十分练琴", "2027-01-09", "20:30"],
    ["下周日23:59练琴", "2027-01-10", "23:59"],
    ["下周天清理钢琴", "2027-01-10", undefined],
  ]) {
    const task = parseQuickIntent(text, now);
    assert.equal(task?.date, date, text);
    assert.equal(task.remind, time && date + "T" + time, text);
  }
  assert.equal(
    parseQuickIntent("下周一读书", +new Date("2027-01-03T23:59"))?.date,
    "2027-01-04",
  );
  assert.equal(
    parseQuickIntent("下周一读书", +new Date("2027-01-04T00:00"))?.date,
    "2027-01-11",
  );
  assert.equal(
    parseQuickIntent("明天读书", +new Date("2028-02-28T00:00"))?.date,
    "2028-02-29",
  );
});
test("时长与具体钟点分开，缺省不创建提醒", () => {
  for (const [suffix, min] of [
    ["", 0],
    ["半小时", 30],
    ["半个小时", 30],
    ["十五分钟", 15],
    ["一个半小时", 90],
    ["1小时半", 90],
    ["二小时五分钟", 125],
    ["1 小时 20 分", 80],
    ["一百二十分钟", 120],
    ["24小时", 1440],
  ]) {
    const parsed = parseQuickIntent("明天读书" + suffix, now);
    assert.equal(parsed?.min, min, suffix);
    assert.equal(parsed.title, "读书");
    assert.equal(parsed.remind, undefined);
  }
});
test("多时间、含糊、过期、无效、否定、地址和多行不生成建议", () => {
  for (const s of [
    "",
    "明天",
    "明天20:00",
    "明早八点提醒我",
    "明天八点练琴",
    "明晚十二点练琴",
    "明天20:00之前交材料",
    "明天20:00 UTC开会",
    "明天练琴吗",
    "明天的天气怎么样",
    "明晚八点二十分钟后出发",
    "今天15:59练琴",
    "今天16:00练琴",
    "明天24:01练琴",
    "明天21:60练琴",
    "明天下午08:00练琴20分钟或40分钟",
    "明天20:00-21:00练琴",
    "明天或后天练琴",
    "明天每周练琴",
    "明天练琴0分钟",
    "明天练琴1441分钟",
    "明天练琴1小时60分钟",
    "明天练琴20到30分钟",
    "明天练琴-30分钟",
    "明天30分钟后提醒我练琴",
    "明天下午请勿提醒我",
    "明天是否练琴？",
    "明晚八点取消练琴",
    "明天练琴\n后天读书",
    "明天读 https://example.invalid/8",
    "https://example.invalid/明天读书",
    "明天访问www.example.org",
    "明天发邮件 a@example.com",
    "明天练琴" + "久".repeat(300),
  ]) {
    assert.equal(parseQuickIntent(s, now), undefined, s);
  }
});
test("建议只生成局部草稿，备注、标签、附件和用户已填字段保留", () => {
  const draft = make("待办", original, {
    note: "手填备注",
    tags: ["练习"],
    files: [{ name: "练习.md", body: "QUJD" }],
    dir: "钢琴",
    min: 15,
    remind: "2027-01-01T18:20",
    due: "2027-01-03",
  });
  const before = structuredClone(draft);
  const proposal = quickIntent(draft, now);
  assert.deepEqual(draft, before);
  const applied = { ...draft, ...proposal.patch };
  assert.deepEqual(applied, {
    ...before,
    title: "练琴",
    date: "2027-01-01",
    note: "手填备注\n原文 · " + original,
  });
  assert.deepEqual({ ...applied, ...undoIntent(applied, proposal) }, before);
  assert.equal(
    quickIntent({ ...draft, date: "2027-02-01" }, now)?.conflict,
    true,
  );
  assert.equal(
    quickIntent({ ...draft, remind: "2027-02-01T18:20" }, now)?.conflict,
    true,
  );
  for (const edited of [
    { source: "q" },
    { kind: "笔记" },
    { note: "https://example.invalid" },
    { url: "https://example.invalid" },
  ]) {
    assert.equal(quickIntent({ ...draft, ...edited }, now), undefined);
  }
});
test("撤销不会抹除用户后改的标题、备注、时长、个人日期和待办步骤", () => {
  const draft = make("收件箱", original);
  const proposal = quickIntent(draft, now);
  const applied = { ...draft, ...proposal.patch };
  const undo = undoIntent(applied, proposal);
  assert.equal(undo.kind, "收件箱");
  assert.equal(undo.title, original);
  assert.equal(undo.date, "");
  assert.equal(undo.remind, undefined);
  assert.equal(undo.min, 0);
  assert.equal(undoIntent(applied, proposal, true).kind, "待办");
  const changed = {
    ...applied,
    title: "左手练习",
    note: "更新",
    min: 45,
    date: "2027-01-05",
    remind: "2027-01-05T10:00",
  };
  assert.deepEqual({ ...changed, ...undoIntent(changed, proposal) }, changed);
});
