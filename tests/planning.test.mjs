import test from "node:test";
import assert from "node:assert/strict";
import { make, seed } from "../apps/client/src/model.ts";
import {
  status,
  complete,
  alerts,
  onDay,
} from "../apps/client/src/planning.ts";
import { backup, parseBackup } from "../apps/client/src/backup.ts";
import { reconcile } from "../apps/client/src/sync.ts";

test("T01 计划落后与逾期分开，日历同时显示截止", () => {
  const t = make("待办", "练琴", { date: "2026-03-01" });
  assert.equal(status(t, "2026-03-02"), "待重排");
  assert.equal(status({ ...t, due: "2026-03-01" }, "2026-03-02"), "已逾期");
  assert.equal(onDay({ ...t, due: "2026-03-02" }, "2026-03-02"), true);
  assert.equal(status({ ...t, done: true }, "2026-03-02"), "");
});
test("周期按原月末锚点递进，恢复并再完成不重复，跨端合并去重", () => {
  const t = make("待办", "月结", {
    date: "2028-01-31",
    due: "2028-02-01",
    cadence: "monthly",
    steps: [{ text: "复核", done: true }],
  });
  const a = complete([t], t, t.date);
  assert.equal(a[0].date, "2028-02-29");
  assert.equal(a[0].due, "2028-03-01");
  assert.equal(a[0].steps[0].done, false);
  assert.equal(complete(a, t, t.date).length, 2);
  assert.equal(complete(a, a[0], a[0].date)[0].date, "2028-03-31");
  const base = { ...seed(), items: [t] };
  assert.equal(
    reconcile(
      { ...base, items: a },
      { ...base, items: complete([t], t, t.date) },
      base,
    ).data.items.length,
    2,
  );
});
test("已知提醒不再弹出，跨周跳过错过的日期，导出保留子项", async () => {
  const t = make("待办", "跑步", {
    date: "2026-04-01",
    remind: "2026-04-01T08:00",
    cadence: "weekly",
    priority: 2,
    steps: [{ text: "热身", done: false }],
  });
  assert.equal(alerts([t], +new Date("2026-04-01T08:01")).length, 1);
  const x = { ...t, acknowledged: true };
  const items = complete([x], x, "2026-04-20");
  assert.equal(items[0].date, "2026-04-22");
  assert.equal(items[0].remind, "2026-04-22T08:00");
  assert.equal(alerts([x, ...items], +new Date("2026-04-22T08:00")).length, 1);
  const { data } = await parseBackup(await backup({ ...seed(), items }));
  assert.equal(data.items[0].steps[0].text, "热身");
  assert.equal(data.items[0].priority, 2);
});
