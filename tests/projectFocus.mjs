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

const time = Date.parse("2027-03-04T15:48:00Z");
const at = (p, secs) => p.clock.setFixedTime(new Date(time + secs * 1000));
const sync = async (p, key) => {
  await preview(p, key);
  await confirm(p);
};
const title = "春日画册";
const task = "画出第一张草图";
const board = (p) => p.locator(".board-project").filter({ hasText: title });
const card = (p) => p.locator(".project-card").filter({ hasText: title });
const get = (p) =>
  dump(p).then((x) =>
    x.items.find((i) => i.kind === "项目" && i.title === title),
  );
const bar = (p) => p.locator(".bar button").first();
const save = async (p) => {
  await click(p.locator("dialog"), "保存");
  await saved(p);
};
let stage = "setup";
try {
  await mkdir("test-output", { recursive: true });
  const a = await device(1280),
    b = await device(390);
  const f = a.locator("dialog");
  for (const p of [a, b]) {
    p.setDefaultTimeout(7000);
    await at(p, 0);
  }
  await nav(a, "愿望");
  await click(a, "新增愿望");
  await f.getByLabel("标题或想法").fill(title);
  await save(a);
  await click(a.locator(".entry").filter({ hasText: title }), "建立项目");
  await f.getByLabel("项目阶段").selectOption("构思");
  await f.getByLabel("项目目标").fill("收集十二种春天的颜色");
  const step = f.getByPlaceholder("添加里程碑");
  for (const s of ["整理初稿", "确定色板"]) {
    await step.fill(s);
    await click(f, "添加里程碑");
  }
  await click(f, "上移里程碑 确定色板");
  await f.getByLabel("里程碑名称 1").fill("确定第一版色板");
  await save(a);
  const project = await get(a);
  assert.equal(
    project.source,
    (await dump(a)).items.find((i) => i.title === title && i.kind === "愿望")
      .id,
  );
  assert.equal(project.steps[0].text, "确定第一版色板");
  await nav(a, "项目");
  await click(a, "看板");
  stage = "drag, cancel, confirm";
  const boardA = board(a);
  await boardA
    .locator("header[draggable]")
    .dragTo(a.locator('[data-lane="准备"] .empty-lane'));
  await click(f, "取消");
  assert.equal((await get(a)).stage, "构思");
  await boardA
    .locator("header[draggable]")
    .dragTo(a.locator('[data-lane="准备"] .empty-lane'));
  await click(f, "确认移动");
  await saved(a);
  assert.equal((await get(a)).stage, "准备");
  await boardA.locator("summary").click();
  await boardA.getByLabel("确定第一版色板").check();
  await saved(a);
  await click(boardA, "为" + title + "添加待办");
  await f.getByLabel("标题或想法").fill(task);
  await save(a);
  await click(boardA, "关注 " + title);
  await saved(a);
  await shots(a, ".project-board", "kanban");
  await click(boardA, "开始专注");
  stage = "focus mode, flash and full screen";
  await click(a, "计时方式");
  await click(a, "番茄钟");
  await a.getByLabel("专注分钟").fill("10");
  await a.getByLabel("休息分钟").fill("5");
  await click(a, "应用设置");
  await saved(a);
  const first = (await dump(a)).timer;
  assert.equal(first.focus.minutes, 10);
  await at(a, 90);
  await a.locator(".clock").getByText("00:08:30").waitFor();
  await click(a, "全屏专注");
  await a.locator(".app.immersive").waitFor();
  await click(a, "闪念记录");
  await f.getByLabel("标题或想法").fill("试试雨后湖面的颜色");
  await save(a);
  const flashed = await dump(a);
  const thought = flashed.items.find((i) => i.title === "试试雨后湖面的颜色");
  assert.equal(thought.source, first.id);
  assert.equal(thought.project, project.id);
  assert.deepEqual(flashed.timer, first);
  await click(a, "退出全屏");
  await a.locator(".app.immersive").waitFor({ state: "detached" });
  await shots(a, ".zen", "round");
  await at(a, 120);
  await click(a, "暂停");
  await saved(a);
  assert.equal((await dump(a)).timer.ms, 120000);
  await a.reload();
  await at(a, 180);
  await click(a.locator(".bar"), "继续");
  await nav(a, "项目");
  await click(a, "看板");
  await boardA.getByLabel("调整阶段 " + title).selectOption("完成");
  await f.getByText(/仍有活动计时/).waitFor();
  assert.ok(await f.getByRole("button", { name: "确认移动" }).isDisabled());
  await click(f, "取消");
  assert.equal((await get(a)).stage, "准备");
  console.log(
    "PASS create from wish, milestone edit and reorder, drag, cancel, confirm, start, flash, fullscreen, protected active project",
  );
  stage = "transfer while running";
  await at(b, 180);
  await sync(a, process.env.SMOKE_KEY);
  await sync(b, process.env.OTHER_KEY);
  const resumed = (await dump(b)).timer;
  assert.equal(resumed.begin, first.begin);
  assert.equal(resumed.focus.mode, "pomodoro");
  assert.equal(resumed.start, time + 180000);
  await at(b, 735);
  await b
    .locator(".bar")
    .getByText(/休息中/)
    .waitFor();
  await saved(b);
  const frozen = (await dump(b)).timer;
  assert.equal(frozen.ms, 600000);
  assert.equal(frozen.focus.finishedAt, time + 660000);
  await b.reload();
  await bar(b).click();
  await b.locator(".clock").getByText("00:03:45").waitFor();
  await shots(b, ".zen", "break");
  await at(b, 960);
  await click(b, "开始下一轮");
  await at(b, 1440);
  await click(b, "结束");
  await b.locator("dialog").getByText(/18分/).waitFor();
  await click(b.locator("dialog"), "关闭");
  await b.locator(".zen").getByText("已暂停").waitFor();
  await click(b, "结束");
  await b.getByLabel("本次成果").fill("完成线稿");
  await b.getByLabel("下次行动").fill("给花朵上色");
  await click(b, "下次继续");
  await saved(b);
  await at(a, 1440);
  await a
    .locator(".bar")
    .getByText(/休息结束/)
    .waitFor();
  await saved(a);
  await sync(b, process.env.OTHER_KEY);
  await sync(a, process.env.SMOKE_KEY);
  const result = await dump(a);
  assert.equal(result.timer, null);
  const logs = result.logs.filter((l) => l.tid === first.id);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].sec, 1080);
  assert.equal(logs[0].spans.length, 3);
  assert.equal(logs[0].projectTitle, title);
  console.log(
    "PASS clock handoff, wake during break, refresh, next round, closed ending, one synced 18-minute practice",
  );
  stage = "close and reopen project";
  await nav(b, "项目");
  await click(b, "看板");
  await board(b)
    .getByLabel("调整阶段 " + title)
    .selectOption("完成");
  await click(b.locator("dialog"), "确认移动");
  await saved(b);
  assert.equal((await get(b)).watched, false);
  assert.equal((await get(b)).steps[0].done, true);
  assert.equal(
    (await dump(b)).items.find((i) => i.id === first.id).done,
    false,
  );
  await board(b)
    .getByLabel("调整阶段 " + title)
    .selectOption("进行");
  await click(b.locator("dialog"), "确认移动");
  await saved(b);
  await click(b, "卡片");
  await card(b)
    .getByText(/上次停在 · 给花朵上色/)
    .waitFor();
  await click(card(b), "开始专注");
  await click(b, "计时方式");
  await click(b, "倒计时");
  await b.getByLabel("到点自动暂停").check();
  await b.getByLabel("专注分钟").fill("1");
  await click(b, "应用设置");
  await saved(b);
  await at(b, 2100);
  await b.locator(".zen").getByText("倒计时结束", { exact: true }).waitFor();
  await saved(b);
  assert.equal((await dump(b)).timer.ms, 60000);
  await click(b, "放弃计时");
  await click(b.locator("dialog"), "确认");
  await saved(b);
  assert.equal((await dump(b)).timer, null);
  assert.equal(
    (await dump(b)).logs.filter((l) => l.tid === first.id).length,
    1,
  );
  stage = "default countdown continues after reaching zero";
  await nav(b, "项目");
  await click(b, "卡片");
  await click(card(b), "开始专注");
  await click(b, "计时方式");
  await click(b, "倒计时");
  assert.equal(await b.getByLabel("到点自动暂停").isChecked(), false);
  await b.getByLabel("专注分钟").fill("1");
  await click(b, "应用设置");
  await saved(b);
  await at(b, 2190);
  await b.locator(".clock").getByText("+00:00:30").waitFor();
  await b.locator(".zen").getByText("时间到，继续计时").waitFor();
  await shots(b, ".zen", "overtime");
  await click(b, "暂停");
  await saved(b);
  assert.equal((await dump(b)).timer.ms, 90000);
  await click(b, "放弃计时");
  await click(b.locator("dialog"), "确认");
  await saved(b);
  assert.equal((await dump(b)).timer, null);
  assert.deepEqual(errors, []);
  console.log(
    "PASS mobile stage move, retained historical credit, both countdown policies after late tick, discard didn't add log",
  );
} catch (e) {
  console.log("FAILED", stage, errors.slice(0, 3));
  throw e;
} finally {
  await browser.close();
}
