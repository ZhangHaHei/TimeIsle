import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// The same Saturday belongs to a cross-year week and a fresh month.
// Distinct canaries make each opt-in section and each exclusion observable.
const week = "周报 · 2026-12-28 至 2027-01-03";
const direction = "合成蓝晒方向";
const older = "往年试片";
const done = "新年冲洗";
const pending = "续做底片";
const outcome = "首次显影成功";
const confidential = /保密原文|私人草稿|未公开续点/;
const details = [direction, older, done, pending, outcome];
function fixture() {
  const item = {
    kind: "待办",
    note: "保密原文",
    date: "",
    dir: direction,
    pool: "",
    min: 30,
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: "2026-12-30",
  };
  const rows = [
    ["2026-12-31", older, 10],
    ["2027-01-01", done, 15],
    ["2027-01-02", pending, 20],
  ];
  const logs = rows.map(([day, title, minutes], i) => ({
    id: "log" + i,
    tid: "task" + i,
    title,
    dir: direction,
    time: Date.parse(day + "T14:00:00+08:00"),
    sec: minutes * 60,
    note: "保密原文",
    next: "未公开续点",
    more: title === pending,
  }));
  const items = logs.map((l) => ({
    ...item,
    id: l.tid,
    title: l.title,
    ...(!l.more && { done: true, completedAt: l.time + l.sec * 1000 }),
  }));
  items.push({ ...item, kind: "笔记", id: "private", title: "私人草稿" });
  return {
    items,
    logs,
    dirs: [direction],
    pools: [],
    timer: null,
    dark: true,
    growth: [
      {
        dir: direction,
        next: "未公开续点",
        outcomes: [{ id: "out", day: "2027-01-01", text: outcome }],
      },
    ],
  };
}

async function snapshot(page) {
  await page.locator('main[aria-busy="false"]').waitFor();
  return page.evaluate(async () => {
    const get = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const db = await get(indexedDB.open("timeisle"));
    try {
      const row = await get(
        db.transaction("workspace").objectStore("workspace").get(1),
      );
      return JSON.parse(row[1]);
    } finally {
      db.close();
    }
  });
}

export async function reviewDraft(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 780 },
    timezoneId: "Asia/Shanghai",
    acceptDownloads: true,
  });
  context.setDefaultTimeout(6000);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.clock.setFixedTime(new Date("2027-01-02T20:00:00+08:00"));
    await page.addInitScript((data) => {
      if (!sessionStorage.getItem("review-seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(data));
        sessionStorage.setItem("review-seeded", "yes");
      }
    }, fixture());
    if (new URL(url).protocol === "file:") await context.setOffline(true);
    await page.goto(url);
    await page.locator('html[data-theme="dark"]').waitFor();
    const modal = page.locator("dialog[open]");
    const preview = modal.locator("pre.review-preview");
    const text = () => preview.textContent();
    const click = (name, parent = page) =>
      parent
        .getByRole("button", { name, exact: true })
        .filter({ visible: true })
        .first()
        .click();
    const nav = async (name) => {
      await click("菜单");
      await click(name, page.locator("aside"));
    };
    const open = async (button, title, minutes, count) => {
      await click(button);
      await preview.waitFor();
      const raw = await text();
      assert.ok(raw.startsWith("# " + title + "\n"), raw);
      assert.ok(
        raw.includes("投入 " + minutes + "分 · 开始 " + count + " 次"),
        raw,
      );
      for (const value of details)
        assert.ok(!raw.includes(value), value + " appeared without consent");
      assert.doesNotMatch(raw, confidential);
    };
    const exportText = async () => {
      const expected = await text();
      const pendingFile = page.waitForEvent("download");
      await click("导出 Markdown", modal);
      const file = await pendingFile;
      assert.match(file.suggestedFilename(), /\.md$/i);
      assert.equal(await readFile(await file.path(), "utf8"), expected);
      assert.doesNotMatch(expected, confidential);
      return expected;
    };
    const cancel = async (discard) => {
      const answer = page.waitForEvent("dialog");
      const action = click("取消", modal);
      const question = await answer;
      assert.equal(question.type(), "confirm");
      await (discard ? question.accept() : question.dismiss());
      await action;
      await modal.waitFor({ state: discard ? "hidden" : "visible" });
    };
    await nav("回顾");
    const before = await snapshot(page);
    const totals = page.locator(".review-head h2").first();
    const total = await totals.innerText();
    assert.match(total, /45分.*3 次/);
    await open("写周报", week, 45, 3);
    const redacted = await exportText();
    assert.match(redacted, /完成 2 项 · 阶段成果 1 项 · 待续 1 项/);
    const field = modal.getByLabel("我的回顾");
    await field.fill("只测试取消的草稿");
    await cancel(false);
    assert.equal(await field.inputValue(), "只测试取消的草稿");
    await cancel(true);
    assert.deepEqual(await snapshot(page), before);

    const period = page.getByLabel("统计范围");
    await period.selectOption({ label: "自然月" });
    await open("写月报", "月报 · 2027-01", 35, 2);
    await field.fill("新年第一份复盘");
    assert.ok((await exportText()).includes("新年第一份复盘"));
    await cancel(true);
    await page.getByRole("button", { name: /^2027-01-01 投入/ }).click();
    await open("写日回顾", "日回顾 · 2027-01-01", 15, 1);
    await click("取消", modal);
    await period.selectOption({ label: "自然日" });
    await open("写日回顾", "日回顾 · 2027-01-02", 20, 1);
    await field.fill("周六的收获");
    assert.ok((await exportText()).includes("周六的收获"));
    await cancel(true);
    assert.deepEqual(await snapshot(page), before);

    await period.selectOption({ label: "自然周" });
    await open("写周报", week, 45, 3);
    assert.equal(await text(), redacted);
    const sets = [
      [/方向分布/, [direction]],
      [/已完成事项/, [older, done]],
      [/阶段成果/, [outcome]],
      [/下次继续/, [pending]],
    ];
    const allowed = [];
    for (const [name, lines] of sets) {
      const box = modal.getByRole("checkbox", { name }).first();
      assert.equal(await box.isChecked(), false);
      await box.check();
      allowed.push(...lines);
      const raw = await text();
      for (const value of details)
        assert.equal(raw.includes(value), allowed.includes(value), value);
      assert.doesNotMatch(raw, confidential);
    }
    await click("逐条选择已完成事项", modal);
    await modal.getByRole("checkbox", { name: new RegExp(older) }).uncheck();
    const reflection = "**观察** " + "细节".repeat(40);
    await field.fill(reflection);
    await modal.getByLabel("中断原因").fill("临时出门");
    await modal.getByLabel("下一步").fill("重新调色");
    const final = await exportText();
    assert.ok(!final.includes(older));
    for (const value of [
      done,
      pending,
      direction,
      outcome,
      reflection,
      "临时出门",
      "重新调色",
    ])
      assert.ok(final.includes(value), value);
    assert.ok(
      await modal.evaluate(
        (d) =>
          d.scrollWidth <= d.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(await snapshot(page), before);
    await click("存为普通笔记", modal);
    await modal.waitFor({ state: "hidden" });
    assert.equal(await totals.innerText(), total);
    await page.locator('main[aria-busy="false"]').waitFor();
    await page.reload();
    await nav("笔记");
    const card = page.locator(".shelf-entry").filter({ hasText: week });
    await card.locator(".title").click();
    assert.equal(await modal.getByLabel("Markdown 正文").inputValue(), final);
    const after = await snapshot(page);
    const added = after.items.filter((i) => i.title === week);
    assert.equal(added.length, 1);
    assert.equal(added[0].kind, "笔记");
    assert.equal(added[0].note, final);
    assert.deepEqual(
      after.items.filter((i) => i.title !== week),
      before.items,
    );
    assert.deepEqual(after.logs, before.logs);
    assert.deepEqual(after.growth, before.growth);
    await click("取消", modal);
    await nav("回顾");
    assert.equal(await totals.innerText(), total);
    // Creating a linked action is a second decision, using the existing task editor.
    await open("写周报", week, 45, 3);
    await modal.getByLabel("下一步").fill("再试一组曝光\n仅供复盘的第二行");
    await modal
      .getByRole("checkbox", { name: "保存笔记后打开待办草稿" })
      .check();
    await click("存为普通笔记", modal);
    const proposed = modal.getByLabel("标题或想法");
    await proposed.waitFor();
    assert.equal(await proposed.inputValue(), "再试一组曝光");
    assert.equal(await modal.getByLabel("计划日期").inputValue(), "2027-01-04");
    const staged = await snapshot(page);
    assert.equal(staged.items.length, after.items.length + 1);
    assert.equal(staged.items[0].kind, "笔记");
    assert.match(staged.items[0].note, /仅供复盘的第二行/);
    await modal.getByLabel("计划日期").fill("2027-01-05");
    await click("保存", modal);
    await modal.waitFor({ state: "hidden" });
    const planned = await snapshot(page);
    assert.equal(planned.items.length, staged.items.length + 1);
    const task = planned.items[0];
    assert.equal(task.kind, "待办");
    assert.equal(task.date, "2027-01-05");
    assert.equal(task.title, "再试一组曝光");
    assert.equal(task.note, "");
    assert.equal(task.source, staged.items[0].id);
    assert.deepEqual(planned.logs, before.logs);
    assert.deepEqual(errors, []);
    console.log(
      "PASS 360 dark review, week/month/day scope, opt-in sections, Markdown export, cancel, saved note and original records",
    );
  } finally {
    await context.close();
  }
}

// A routed HTTPS origin exercises the hosted UI without contacting a server.
export async function reviewHosted(browser) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 850 },
    timezoneId: "Asia/Shanghai",
  });
  context.setDefaultTimeout(6000);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const data = fixture();
    data.dark = false;
    data.dirs.push("另一个方向");
    data.logs[0].dir = "另一个方向";
    data.items[0].dir = "另一个方向";
    await page.clock.setFixedTime(new Date("2027-01-02T20:00:00+08:00"));
    await page.route("**/*", (route) =>
      route.request().url() === "https://preview.invalid/"
        ? route.fulfill({
            path: "TimeIsle.html",
            contentType: "text/html; charset=utf-8",
          })
        : route.abort(),
    );
    await page.addInitScript(
      (d) => localStorage.setItem("timeisle-prototype-v1", JSON.stringify(d)),
      data,
    );
    await page.goto("https://preview.invalid/");
    await page
      .locator("aside")
      .getByRole("button", { name: "回顾", exact: true })
      .click();
    const before = await snapshot(page);
    await page.getByLabel("统计范围").selectOption("7");
    assert.equal(await page.locator(".review-write").count(), 0);
    await page.getByLabel("统计范围").selectOption("-7");
    await page.getByLabel("日界线").selectOption("4");
    await page
      .locator(".direction-key button")
      .filter({ hasText: direction })
      .click();
    await page.getByRole("button", { name: "写周报", exact: true }).click();
    const modal = page.locator("dialog[open]");
    const preview = modal.locator(".review-preview");
    const first = await preview.textContent();
    assert.match(first, /单一方向 · 4 点换日/);
    assert.match(first, /投入 35分 · 开始 2 次/);
    assert.ok(!first.includes(direction));
    await modal.getByRole("checkbox", { name: /已完成事项/ }).check();
    assert.ok((await preview.textContent()).includes(done));
    assert.ok(!(await preview.textContent()).includes(older));
    await modal.getByLabel("我的回顾").fill("自己复盘");
    const frozen = await preview.textContent();
    await page.clock.setFixedTime(new Date("2027-01-04T07:01:00+08:00"));
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page
      .locator(".period-switch")
      .getByText(/2027-01-04/)
      .waitFor();
    assert.equal(await preview.textContent(), frozen);
    // Exercise both the picker cancel and write failure paths via the real file bridge API.
    await page.evaluate(() => {
      window.TimeIsleFiles = {
        attempts: 0,
        onmessage: null,
        postMessage(value) {
          const { id, action } = JSON.parse(value);
          if (action === "abort") return;
          const status =
            action === "choose"
              ? this.attempts++ === 0
                ? "cancel"
                : "ok"
              : "failure";
          queueMicrotask(() =>
            this.onmessage({ data: JSON.stringify({ id, status, offset: 0 }) }),
          );
        },
      };
    });
    const download = modal.getByRole("button", { name: "导出 Markdown" });
    await download.click();
    await modal.getByText(/已取消导出/).waitFor();
    await download.click();
    await modal.getByText(/导出未完成/).waitFor();
    assert.equal(await preview.textContent(), frozen);
    page.once("dialog", (d) => d.dismiss());
    await page.keyboard.press("Escape");
    assert.equal(await preview.textContent(), frozen);
    page.once("dialog", (d) => d.accept());
    await modal.getByRole("button", { name: "关闭", exact: true }).click();
    await modal.waitFor({ state: "hidden" });
    assert.deepEqual(await snapshot(page), before);
    assert.deepEqual(errors, []);
    console.log(
      "PASS hosted review, direction, day boundary, frozen draft, Android bridge cancel/failure, Escape and close",
    );
  } finally {
    await context.close();
  }
}
