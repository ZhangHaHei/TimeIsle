import assert from "node:assert/strict";
import test from "node:test";
import { make } from "../apps/client/src/model.ts";
import {
  historyEntries,
  findReviews,
  historyCalendar,
  historyExcerpt,
} from "../apps/client/src/reviewArchive.ts";
const created = "2027-03-19";
const note = (title, extra = {}) =>
  make("笔记", title, { created, tags: ["复盘"], ...extra });

test("历史复盘只看复盘标签普通笔记，同名原笔记仍独立，按周期日期排序且不修改输入", () => {
  const title = "周报 · 2026-12-28 至 2027-01-03";
  const first = note(title);
  const second = note(title, { created: "2027-02-01" });
  const month = note("月报 · 2027-01");
  const day = note("日回顾 · 2027-01-04");
  const renamed = note("保留的总结", { note: "# " + title + "\n\n曾经的标题" });
  const input = Object.freeze([
    second,
    first,
    day,
    renamed,
    month,
    note(title, { tags: ["复盘记录"] }),
    note(title, { tags: undefined }),
    note(title, { kind: "待办" }),
    note(title, { kind: "资料库" }),
  ]);
  const before = structuredClone(input);
  const entries = historyEntries(input);
  assert.deepEqual(
    entries.map((r) => [r.type, r.day]),
    [
      ["其他笔记", created],
      ["日回顾", "2027-01-04"],
      ["月报", "2027-01-01"],
      ["周报", "2026-12-28"],
      ["周报", "2026-12-28"],
    ],
  );
  assert.equal(entries[3].item, first);
  assert.equal(entries[4].item, second);
  assert.deepEqual(input, before);
});

test("复盘周期校验周一到周日、闰日和非法日期，非标准标题回退到创建日", () => {
  const invalid = [
    "日回顾 · 2023-02-29",
    "月报 · 2028-00",
    "月报 · 2028-13",
    "周报 · 2026-12-29 至 2027-01-04",
    "周报 · 2026-12-28 至 2027-01-10",
    "日回顾 · 2024-02-29 修改",
    "月报 · 2027-02-01",
    "周报 · 2026-12-28 至 2027-01-02",
  ];
  const entries = historyEntries(invalid.map((title) => note(title)));
  assert.equal(entries.length, invalid.length);
  assert.ok(
    entries.every((row) => row.day === created && row.type === "其他笔记"),
  );
  assert.equal(
    historyEntries([note("日回顾 · 2024-02-29")])[0].day,
    "2024-02-29",
  );
});

test("复盘按标题正文共同匹配，忽略大小写全角差异，不索引内嵌图片数据及关联内容", () => {
  const image = "data:image/png;base64,UE5HQ09OVEVOVA==";
  const target = note("月报 · 2027-03", {
    note: "# 月报 · 2027-03\n" + "无关".repeat(100) + " Ａbc 周末写生 " + image,
    links: ["来源标识"],
  });
  const entries = historyEntries([
    target,
    note("月报回想", { note: "abc 周末写生" }),
  ]);
  assert.deepEqual(
    findReviews(entries, "月报", "月报 aBc 写生").map((r) => r.item),
    [target],
  );
  assert.equal(findReviews(entries, "", "写生").length, 2);
  assert.equal(findReviews(entries, "", "UE5HQ09OVEVOVA").length, 0);
  assert.equal(findReviews(entries, "", "来源标识").length, 0);
  assert.match(historyExcerpt(target, "写生"), /周末写生/);
  assert.doesNotMatch(historyExcerpt(target, "写生"), /base64/);
});

test("复盘月历周一为首列，按筛选后的实际篇数分日，正确包含闰日和十二月月末", () => {
  const entries = historyEntries([
    note("月报 · 2024-02"),
    note("日回顾 · 2024-02-29"),
    note("日回顾 · 2024-02-29"),
    note("日回顾 · 2024-03-01"),
  ]);
  const calendar = historyCalendar("2024-02", entries);
  assert.equal(calendar.length, 29);
  assert.deepEqual(calendar[0], { day: "2024-02-01", count: 1, column: 4 });
  assert.equal(calendar[1].count, 0);
  assert.equal(calendar.at(-1).count, 2);
  assert.equal(
    historyCalendar("2024-02", findReviews(entries, "月报", "")).at(-1).count,
    0,
  );
  assert.equal(historyCalendar("2024-12", entries).at(-1).day, "2024-12-31");
  assert.equal(historyCalendar("2024-12", entries)[0].column, 7);
  assert.deepEqual(historyCalendar("", entries), []);
});
