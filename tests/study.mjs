import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import {
  browser,
  errors,
  device,
  click,
  nav,
  preview,
  confirm,
  shots,
} from "./syncBrowser.mjs";
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
const dump = (p) =>
  p.evaluate(async () => {
    const get = (req) =>
      new Promise((ok, fail) => {
        req.onsuccess = () => ok(req.result);
        req.onerror = () => fail(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    const row = await get(
      db.transaction("workspace").objectStore("workspace").get(1),
    );
    db.close();
    return JSON.parse(row[1]);
  });

const title = "水彩入门 · 湿画法";
const href = "https://example.org/study-book";
const question = "如何避免水痕？";
const dialog = (p) => p.locator("dialog");
const entry = (p) => p.locator(".shelf-entry").filter({ hasText: title });
const record = async (p) =>
  (await dump(p)).items.find((i) => i.title === title && i.kind === "资料库");
async function open(p) {
  await entry(p).locator(".progress-line").click();
  await dialog(p).locator(".study-view").waitFor();
}
async function save(p) {
  await click(dialog(p), "保存学习记录");
  await dialog(p).waitFor({ state: "hidden" });
  await saved(p);
}
let stage = "new",
  calls = 0;
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  for (const p of [a, b]) {
    p.setDefaultTimeout(6500);
    await p.route("https://example.org/**", (r) => {
      calls++;
      return r.abort();
    });
  }
  await nav(a, "资料库");
  await click(a, "新增资料");
  const f = dialog(a),
    g = dialog(b);
  await f.getByLabel("标题或想法").fill(title);
  await f.getByLabel("原始链接").fill(href);
  await f.getByLabel("标签", { exact: true }).fill("绘画");
  await click(f, "保存");
  await saved(a);
  const before = await dump(a);
  const count = async (p) =>
    (await dump(p)).items.filter((i) => i.kind === "待办").length;
  const initial = await count(a);
  assert.equal((await record(a)).study, undefined);
  await click(entry(a), "加入学习队列 " + title);
  await saved(a);
  assert.equal((await record(a)).study.recommend, false);
  await open(a);
  stage = "remember position";
  await f.getByLabel("当前位置").fill("18");
  await f.getByLabel("总数").fill("11");
  await click(f, "保存学习记录");
  await f.getByRole("alert").waitFor();
  await f.getByLabel("总数").fill("120");
  await f.getByLabel("随手记").fill(question);
  await f.getByLabel("标为待解问题").check();
  await click(f, "阅读副本");
  await f
    .getByLabel("新增文字副本")
    .fill("第一版 · 晕染和留白 <img src='https://example.org/no'>");
  await click(f, "学习队列");
  await f.getByLabel("允许「此刻」推荐").check();
  await f.getByLabel("预计分钟").fill("9");
  await save(a);
  assert.equal(await count(a), initial);
  const book = await record(a);
  assert.equal(book.reading, true);
  assert.deepEqual(book.position, { unit: "page", value: 18, total: 120 });
  assert.deepEqual(book.studyMarks[0].position, book.position);
  assert.equal(book.studyMarks[0].type, "question");
  assert.equal(book.study.min, 9);
  await a.reload();
  await nav(a, "资料库");
  await a.locator(".study-filter button").click();
  await a.getByLabel("资料类型").selectOption("阅读副本");
  await a.getByLabel("学习进度").selectOption("有待解问题");
  await a.getByLabel("资料库全文搜索").fill("晕染 #绘画");
  await entry(a)
    .getByText(/第 18 页/)
    .waitFor();
  assert.equal(await a.locator(".shelf-entry").count(), 1);
  await shots(a, ".library", "queue");
  await open(a);
  await shots(a, ".study-view", "position");
  await click(f, "阅读副本");
  await f
    .locator(".study-copy p")
    .getByText(/晕染和留白/)
    .waitFor();
  assert.equal(await f.locator(".study-copy img").count(), 0);
  await f.getByLabel("新增文字副本").fill("字".repeat(100001));
  await click(f, "保存学习记录");
  await f.getByText(/副本超过 10 万字/).waitFor();
  await f.getByLabel("新增文字副本").fill("第二版 · 纸面湿度");
  await save(a);
  await a.getByLabel("资料类型").selectOption("PDF");
  await click(a, "清空筛选");
  await entry(a).waitFor();
  await a.keyboard.press("Control+k");
  await f.getByLabel("全局搜索").fill("第18页 纸面湿度 #绘画");
  await click(f, "待解问题");
  assert.equal(await f.locator(".find-results button").count(), 1);
  await click(f, "关闭");
  await click(entry(a), "写笔记");
  assert.match(await f.getByLabel("Markdown 正文").inputValue(), /第 18 页/);
  await click(f, "取消");
  console.log(
    "PASS opt-in, invalid position blocked, versioned text, no HTML execution, combined filters, reload",
  );
  stage = "cross-device";
  const sync = async (p) => {
    await preview(p, p === a ? process.env.SMOKE_KEY : process.env.OTHER_KEY);
    await confirm(p);
  };
  await sync(a);
  await sync(b);
  assert.deepEqual(await record(b), await record(a));
  await b.context().setOffline(true);
  for (const p of [a, b]) {
    await nav(p, "资料库");
    await open(p);
    await dialog(p).getByText(question, { exact: true }).waitFor();
    await dialog(p)
      .getByLabel("随手记")
      .fill(p === a ? "第一端颜色笔记" : "第二端构图笔记");
    if (p === b) await dialog(p).getByLabel("当前位置").fill("22");
    await save(p);
  }
  await sync(a);
  await b.context().setOffline(false);
  await sync(b);
  await sync(a);
  const merged = await record(a);
  assert.deepEqual(merged, await record(b));
  assert.equal(merged.position.value, 22);
  assert.equal(merged.studyMarks.length, 3);
  assert.equal(merged.readingCopies.length, 2);
  assert.equal(
    merged.studyMarks.find((m) => m.type === "question").position.value,
    18,
  );
  console.log(
    "PASS two profiles, three marks, retained anchors, two text revisions and progress converged",
  );
  stage = "recommendation";
  const draw = async () => {
    await nav(a, "此刻");
    await a.getByLabel("自定义分钟").fill("9");
    await a
      .getByRole("combobox", { name: "任务池", exact: true })
      .selectOption("学习充电");
    await click(a, "帮我选一件事");
    await click(a, "确认学习待办");
  };
  await draw();
  assert.equal(await f.getByLabel("标题或想法").inputValue(), title);
  await click(f, "取消");
  await saved(a);
  assert.equal(await count(a), initial);
  await click(a, "确认学习待办");
  await click(f, "保存并开始");
  await saved(a);
  assert.equal(await count(a), initial + 1);
  const started = await dump(a);
  assert.equal(
    started.items.find((i) => i.id === started.timer.id).source,
    book.id,
  );
  await a
    .locator(".zen")
    .getByRole("button", { name: /学习记录/ })
    .click();
  await f.getByLabel("位置类型").selectOption("time");
  await f.getByLabel("当前位置").fill("12:30");
  await save(a);
  assert.equal((await record(a)).position.value, 750);
  await a.waitForTimeout(1100);
  await click(a, "结束");
  await click(f, "下次继续");
  await saved(a);
  assert.equal((await dump(a)).logs.length, before.logs.length + 1);
  stage = "question to action";
  await nav(b, "资料库");
  await open(b);
  const row = g.locator("article").filter({ hasText: question });
  await click(row, "回到此处");
  assert.equal(await g.getByLabel("当前位置").inputValue(), "18");
  await click(row, "标为已解决");
  await click(row, "保存并拆待办");
  assert.equal(await g.getByLabel("标题或想法").inputValue(), question);
  await click(g, "保存");
  await saved(b);
  assert.equal(
    (await dump(b)).items.find((i) => i.title === question).source,
    book.id,
  );
  await open(b);
  await click(g, "学习队列");
  await g.getByLabel("加入学习队列").uncheck();
  await save(b);
  const final = await record(b);
  assert.equal(final.study, undefined);
  assert.equal(
    final.studyMarks.find((m) => m.text === question).type,
    "resolved",
  );
  assert.equal(final.readingCopies.length, 2);
  assert.equal(final.position.value, 18);
  stage = "resolve divergence";
  await sync(a);
  await preview(b, process.env.OTHER_KEY);
  const decision = b.locator(".decision");
  await decision.getByText(/阅读位置 · 00:12:30/).waitFor();
  assert.ok(await b.getByRole("button", { name: "确认同步" }).isDisabled());
  await decision
    .locator("label")
    .filter({ hasText: /阅读位置 · 第 18 页/ })
    .locator("input")
    .check();
  await confirm(b);
  await sync(a);
  assert.deepEqual(await record(a), final);
  assert.equal((await dump(a)).logs.length, before.logs.length + 1);
  assert.equal(await count(a), initial + 2);
  console.log(
    "PASS conflicting positions blocked automatic selection, chosen page retained both tasks and timer log",
  );
  assert.equal(calls, 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS draft cancellation, timer started only after save, in-session playback position, question into action, exit kept learning data, no source requests",
  );
} catch (e) {
  console.log("Failed at", stage, errors.slice(0, 2));
  throw e;
} finally {
  await browser.close();
}
