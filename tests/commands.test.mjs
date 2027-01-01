import { test } from "node:test";
import assert from "node:assert/strict";
import { commandsFor, commandMatches } from "../apps/client/src/commands.ts";
const pages = [
  "此刻",
  "收件箱",
  "今天",
  "日历",
  "灵感",
  "笔记",
  "资料库",
  "回顾",
  "待办",
];
test("P03b 快捷操作依平台、计时状态提供入口，避免重复与副作用", () => {
  const offline = commandsFor(pages, false, false);
  const hosted = commandsFor(pages, true, true);
  const names = hosted.map((c) => c.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes("专注") && names.includes("管理中心"));
  assert.ok(offline.every((c) => c.name !== "专注" && c.name !== "管理中心"));
  assert.equal(offline.filter((c) => c.name === "设置").length, 1);
  assert.ok(
    !names.some((name) =>
      /删除|清除|覆盖|重置|确认|授权|结束|暂停|放弃/.test(name),
    ),
  );
});
test("P03b 中文优先匹配、全角和多关键词、无匹配不回退", () => {
  const list = commandsFor(pages, true, true);
  const first = (q) => commandMatches(list, q)[0]?.name;
  assert.equal(first(" 笔记 "), "笔记");
  assert.equal(first("新增 笔记"), "新增笔记");
  assert.equal(first("ＴＯＤＯ"), "新增待办");
  assert.equal(first("计时"), "专注");
  assert.equal(first("周报"), "写周报");
  assert.equal(first("配对"), "管理中心");
  assert.equal(first(" ｄＩＡＲＹ "), "私人日记");
  assert.equal(first("不匹配的关键词"), undefined);
  assert.equal(first("  "), "专注");
});
