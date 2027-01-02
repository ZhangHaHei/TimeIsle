import { mkdir, writeFile, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { launch } from "./windowsDriver.mjs";
import { samplePdf } from "./pdfSmoke.mjs";
import { docx, pptx, xlsx } from "./officeSamples.mjs";
const id = "跨进程练琴 " + Date.now();

// Throwaway profiles can contain a link to a prior loopback port.
if (process.env.SMOKE_URL)
  await launch(async (p, click) => {
    await click("恢复初始示例");
    await click("确认");
    await p.locator('main[aria-busy="false"]').waitFor();
  });
const queue = resolve(
  process.env.APPDATA,
  "com.zhanghahei.timeisle.smoketest",
  "incoming",
);
await mkdir(queue, { recursive: true });
const shared = resolve(queue, crypto.randomUUID() + ".json");
await writeFile(
  shared,
  JSON.stringify({ title: "分享 " + id, note: "https://example.org" }),
  { flag: "wx" },
);
const batchId = crypto.randomUUID();
const shareDir = resolve(queue, batchId + ".share");
const fixtureFiles = [
  ["说明.md", Buffer.from("共享笔记")],
  ["资料.pdf", Buffer.from("%PDF-1.7\n示例")],
];
const descriptions = fixtureFiles.map(([name, bytes]) => ({
  name,
  size: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
}));
async function enqueue(missing = false) {
  await mkdir(shareDir);
  await writeFile(
    resolve(shareDir, "share.json"),
    JSON.stringify({
      title: "多文件 " + id,
      note: "补充说明",
      files: descriptions,
    }),
  );
  for (let i = 0; i < fixtureFiles.length; i++) {
    if (i === 1 && missing) continue;
    await writeFile(
      resolve(shareDir, descriptions[i].sha256 + ".bin"),
      fixtureFiles[i][1],
    );
  }
}
async function cleared() {
  for (let n = 0; n < 100; n++) {
    if (
      !(await access(shareDir).then(
        () => true,
        () => false,
      ))
    )
      return;
    await wait(50);
  }
  assert.fail("share was not acknowledged");
}
if (!process.env.SMOKE_URL) await enqueue(true);
await launch(async (p, click) => {
  if (process.env.SMOKE_URL) {
    await p.locator(".syncbox summary").click();
    await p.getByLabel("服务器地址").fill(process.env.SMOKE_URL);
    await p.getByLabel("设备令牌").fill(process.env.SMOKE_KEY);
    await click("预览同步");
    await p.getByText("同步预览", { exact: true }).waitFor();
    await p.getByLabel("处理方式").selectOption("merge");
    await click("确认同步");
    await p.getByText("同步完成，已保存到本机", { exact: true }).waitFor();
    await p.locator('.sync-badge[data-state="已同步"]').waitFor();
    await p.getByText("停止同步并忘记此设备", { exact: true }).waitFor();
    await click("收件箱");
    await p.getByText("手机离线记录", { exact: true }).first().waitFor();
    await click("设置");
  }
  if (!process.env.SMOKE_URL) {
    await p.getByText(/分享内容不完整/).waitFor();
    await access(shareDir);
    await click("收件箱");
    await p.getByText("分享 " + id, { exact: true }).waitFor();
    await click("放弃这次分享");
    await click("取消");
    await access(shareDir);
    await writeFile(
      resolve(shareDir, descriptions[1].sha256 + ".bin"),
      fixtureFiles[1][1],
    );
    await click("重试收件");
    await p.getByText("多文件 " + id, { exact: true }).waitFor();
    await cleared();
    await click("批量收件");
    const idea = "灵感 " + id;
    await p
      .getByLabel("文字和链接")
      .fill([idea, "手册 https://example.org/" + batchId, idea].join("\n"));
    await click("预览 · 3 条");
    await click("存入收件箱 · 2");
    await p.locator('main[aria-busy="false"]').waitFor();
    await click("待办");
    await click("新增待办");
    const form = p.locator("dialog");
    await form.getByLabel("标题或想法").fill("工作日 " + id);
    await form.getByLabel("计划日期").fill("2099-01-02");
    await form.getByLabel("重复方式").selectOption("weekdays");
    await click("保存");
    await p.locator('main[aria-busy="false"]').waitFor();
    await click("快速记录");
    await form
      .getByLabel("标题或想法")
      .fill("明晚八点提醒我整理琴谱" + batchId.slice(0, 6) + "号 30分钟");
    await click("带入待办草稿");
    await form.getByLabel("重复方式").selectOption("custom");
    await form.getByLabel("间隔周数").fill("2");
    await click("保存");
    await form.waitFor({ state: "hidden" });
    await p.locator('main[aria-busy="false"]').waitFor();
    await click("日历");
    await click("周视图");
    assert.equal(await p.locator(".calendar-grid button").count(), 7);
    await click("习惯");
    await click("新增习惯");
    await form.getByLabel("标题或想法").fill("目标 " + id);
    await form.getByLabel("衡量方式").selectOption("quantity");
    await form.getByLabel("目标值").fill("50");
    await click("保存");
    const card = p.locator(".habit-card").filter({ hasText: "目标 " + id });
    await card.getByLabel("当天累计").fill("25");
    await card.getByRole("button", { name: "记下" }).click();
    await p.locator('main[aria-busy="false"]').waitFor();
    await click("资料库");
    await click("新增资料");
    await form.getByLabel("标题或想法").fill("资料 " + id);
    await form.getByLabel("选择附件").setInputFiles([
      {
        name: "样书.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(samplePdf(), "base64"),
      },
      ...Object.entries({ docx, pptx, xlsx }).map(([ext, buffer]) => ({
        name: "样本." + ext,
        mimeType: "application/octet-stream",
        buffer,
      })),
    ]);
    for (const ext of ["docx", "pptx", "xlsx"])
      await form.getByText("样本." + ext, { exact: true }).waitFor();
    await click("保存");
    await p
      .locator(".shelf-entry")
      .filter({ hasText: "资料 " + id })
      .locator(".progress-line")
      .click();
    await form.getByLabel("当前位置").fill("18");
    await form.getByLabel("随手记").fill("要点 " + id);
    await click("阅读副本");
    await form.getByLabel("新增文字副本").fill("正文 " + id);
    await click("学习队列");
    await form.getByLabel("加入学习队列").check();
    await click("保存学习记录");
    await p.locator('main[aria-busy="false"]').waitFor();
    await click("设置");
    assert.equal(
      await p.getByRole("button", { name: "切换工作区" }).count(),
      0,
    );
    await p.locator(".attachments summary").click();
    await p.getByLabel("按需下载新附件").check();
    await p.locator('main[aria-busy="false"]').waitFor();
  }
  const shortcut = p.locator("#global-key");
  if ((await shortcut.inputValue()) !== "i") await shortcut.selectOption("i");
  await p.getByText(/已注册 · 托盘已启用/).waitFor();
  await p.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: "desktop-action",
      payload: ["capture", true],
    }),
  );
  await p.locator("dialog input").first().fill(id);
  if (!process.env.SMOKE_URL) {
    await p
      .locator("dialog")
      .getByLabel("选择附件")
      .setInputFiles({
        name: "跨进程附件.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.concat([
          Buffer.from("%PDF-1.7\n"),
          Buffer.alloc(5 * 1024 * 1024, 65),
        ]),
      });
    await p
      .locator("dialog")
      .getByText("跨进程附件.pdf", { exact: true })
      .waitFor();
  }
  await click("保存");
  await p.locator('main[aria-busy="false"]').waitFor();
  await click("此刻");
  await click("帮我选一件事");
  await click("开始专注");
  if (!process.env.SMOKE_URL) {
    await click("计时方式");
    await click("番茄钟");
    await p.getByLabel("专注分钟").fill("12");
    await click("应用设置");
    await click("闪念记录");
    await p
      .locator("dialog")
      .getByLabel("标题或想法")
      .fill("闪念 " + id);
    await click("保存");
  }
  await wait(1200);
  await click("暂停");
  await p.getByText(/已暂停/).waitFor();
});
// Replay the same delivery after the workspace has committed, as if acknowledgement was interrupted.
if (!process.env.SMOKE_URL) await enqueue();
await launch(async (p, click) => {
  if (process.env.SMOKE_URL) {
    await p.locator(".syncbox summary").click();
    await p.getByText(/已同步 ·/).waitFor({ timeout: 10000 });
    await click("停止同步并忘记此设备");
    await p.getByLabel("设备令牌").waitFor();
    console.log("WebView2 login restored after process restart and forgotten");
  }
  if (!process.env.SMOKE_URL) {
    await p.locator(".attachments summary").click();
    const space = p.getByRole("region", { name: "本机存储概览" });
    await space.getByText(/当前条目本机原件/).waitFor();
    assert.equal(await space.getByText(/浏览器站点可用|刷新估算/).count(), 0);
    const demand = p.getByLabel("按需下载新附件");
    assert.ok(await demand.isChecked());
    const batch = await p.evaluate(
      async ({ id, batchId }) => {
        const [, payload] = await window.__TAURI_INTERNALS__.invoke(
          "load_workspace",
          { recovered: false },
        );
        const { items, timer } = JSON.parse(payload);
        if (
          timer?.focus?.mode !== "pomodoro" ||
          timer.focus.minutes !== 12 ||
          timer.start !== 0 ||
          timer.ms < 1000 ||
          !items.some((i) => i.title === "闪念 " + id && i.source === timer.id)
        )
          throw Error("Lost paused focus round or linked thought");
        if (
          !items.find(
            (t) => t.title === "工作日 " + id && t.cadence === "weekdays",
          )
        )
          throw Error("Lost weekday rule");
        const quick = items.find(
          (t) => t.title === "整理琴谱" + batchId.slice(0, 6) + "号",
        );
        if (
          quick?.kind !== "待办" ||
          quick.min !== 30 ||
          quick.remind !== quick.date + "T20:00" ||
          quick.cadence !== "custom" ||
          quick.repeatEvery !== 2 ||
          !quick.note.includes("明晚八点提醒我")
        )
          throw Error("Lost local capture or biweekly rule");
        const habit = items.find((t) => t.title === "目标 " + id);
        if (
          habit?.habit?.target !== 50 ||
          habit.habitEntries?.[0]?.value !== 25
        )
          throw Error("Lost habit progress");
        const material = items.find((t) => t.title === "资料 " + id);
        if (
          material?.position?.value !== 18 ||
          material.study?.recommend !== false ||
          material.studyMarks?.[0]?.text !== "要点 " + id ||
          material.readingCopies?.[0]?.text !== "正文 " + id
        )
          throw Error("Lost learning progress or reading material");
        return items
          .filter(
            (i) =>
              i.kind === "收件箱" &&
              (i.title === "灵感 " + id ||
                i.note === "https://example.org/" + batchId),
          )
          .map((i) => i.title);
      },
      { id, batchId },
    );
    assert.deepEqual(batch, ["灵感 " + id, "手册"]);
    await demand.uncheck();
    await p.locator('main[aria-busy="false"]').waitFor();
    console.log(
      "PASS: Windows paused focus, linked thought, week calendar, recurring task, habit, learning queue, reading copy, batch capture and download preference persisted after restart",
    );
    const center = p.locator(".file-inventory");
    await center.getByLabel("按文件名或来源查找附件").fill("多文件 " + id);
    await center.getByLabel("附件类型").selectOption({ label: "PDF" });
    const meta = center.locator(".file-meta [data-tone]");
    await meta.waitFor();
    const expected = await p.evaluate(async (key) => {
      const [, payload] = await window.__TAURI_INTERNALS__.invoke(
        "load_workspace",
        { recovered: false },
      );
      const sync = JSON.parse(payload).local?.sync;
      if (!sync) return "仅本机";
      return sync.base.items.some((i) => i.files?.some((f) => f.sha256 === key))
        ? "已同步"
        : "待上传";
    }, descriptions[1].sha256);
    await center
      .locator(".file-meta")
      .getByText(expected, { exact: true })
      .waitFor({ timeout: 5000 })
      .catch(async (e) => {
        throw Error(
          "Expected " + expected + " but saw " + (await meta.textContent()),
          { cause: e },
        );
      });
    assert.equal(await center.locator(".file-list li").count(), 1);
    await click("核验原件");
    await center.getByText(/已核验 .*份独立原件/).waitFor({ timeout: 30000 });
    console.log("PASS: SQLite attachment metadata, filter and original checks");
  }
  assert.equal(await p.locator("#global-key").inputValue(), "i");
  await p.locator("#global-key").selectOption("off");
  await p.getByText(/已关闭 · 托盘已启用/).waitFor();
  await click("收件箱");
  if (process.env.SMOKE_URL)
    await p.getByText("手机离线记录", { exact: true }).first().waitFor();
  await p.getByText(id, { exact: true }).waitFor();
  await p.getByText("分享 " + id, { exact: true }).waitFor();
  await assert.rejects(access(shared), { code: "ENOENT" });
  if (!process.env.SMOKE_URL) {
    await cleared();
    assert.equal(await p.getByText("多文件 " + id, { exact: true }).count(), 1);
    const verified = await p.evaluate(
      async ({ title, files }) => {
        const { invoke } = window.__TAURI_INTERNALS__;
        const [, payload] = await invoke("load_workspace", {
          recovered: false,
        });
        const rows = JSON.parse(payload).items.filter((i) => i.title === title);
        if (
          rows.length !== 1 ||
          rows[0].note !== "补充说明" ||
          rows[0].files.length !== files.length
        )
          return false;
        for (const { name, sha256 } of files) {
          if (
            !rows[0].files.some((f) => f.name === name && f.sha256 === sha256)
          )
            return false;
          const raw = await invoke("load_original", {
            key: sha256,
            recovered: false,
          });
          const hash = await crypto.subtle.digest("SHA-256", raw);
          const hex = Array.from(new Uint8Array(hash), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("");
          if (hex !== sha256) return false;
        }
        return true;
      },
      { title: "多文件 " + id, files: descriptions },
    );
    assert.ok(verified);
    console.log(
      "PASS: pending batch skipped, retry after missing file, duplicate delivery after restart, both originals verified",
    );
  }

  if (!process.env.SMOKE_URL) {
    const ok = await p.evaluate(async (title) => {
      const { invoke } = window.__TAURI_INTERNALS__;
      const [, payload] = await invoke("load_workspace", { recovered: false });
      const file = JSON.parse(payload).items.find((i) => i.title === title)
        .files[0];
      const raw = await invoke("load_original", {
        key: file.sha256,
        recovered: false,
      });
      const bytes = new Uint8Array(raw);
      const header = new TextEncoder().encode("%PDF-1.7\n");
      return (
        file.body === undefined &&
        file.size === bytes.length &&
        bytes.length === 5 * 1024 * 1024 + header.length &&
        bytes.every((b, i) => b === (header[i] ?? 65))
      );
    }, id);
    assert.ok(ok, "native attachment did not survive restart");
    console.log(
      "WebView2 + SQLite: independent 5 MiB original verified after restart",
    );
  }
  if (!process.env.SMOKE_URL) {
    await click("设置");
    const lockPassword = "local-smoke-lock-2027";
    const lockGate = p.locator(".access-gate");
    const bar = p.locator(".bar");
    const previous = await bar.innerText();
    await click("开启应用锁");
    await p.getByLabel("新应用锁密码").fill(lockPassword);
    await p.getByLabel("再次输入应用锁密码").fill(lockPassword);
    const unlock = async () => {
      await lockGate.waitFor();
      assert.equal(await bar.isVisible(), false);
      await lockGate.getByLabel("应用锁密码").fill(lockPassword);
      await click("解锁工作区");
      await lockGate.waitFor({ state: "hidden" });
      await bar.waitFor();
      assert.equal(await bar.innerText(), previous);
    };
    await click("保存并锁定");
    await unlock();
    await p.reload();
    await lockGate.waitFor();
    assert.equal(await p.locator("main").count(), 0);
    await unlock();
    await click("设置");
    await click("关闭应用锁");
    await p.getByLabel("当前应用锁密码").fill(lockPassword);
    await click("确认关闭应用锁");
    await p.getByRole("button", { name: "开启应用锁" }).waitFor();
    console.log(
      "PASS Windows app lock, restart gate and unchanged paused timer",
    );
  }
  await click("结束");
  await p.locator("dialog textarea").fill(id + " 练习成果");
  await click("下次继续");
  await click("统计");
  await p.getByText(id + " 练习成果", { exact: true }).waitFor();
  if (!process.env.SMOKE_URL) {
    await click("此刻");
    const picker = p.locator(".picker");
    await picker.getByLabel("自定义分钟").fill("23");
    await picker.getByLabel("当前地点").selectOption("通勤");
    await picker.locator(".scene-tools summary").click();
    await picker.getByLabel("场景名称").fill("验证 " + batchId.slice(0, 8));
    await click("保存场景");
    await p.reload();
    await click("验证 " + batchId.slice(0, 8));
    assert.equal(await picker.getByLabel("自定义分钟").inputValue(), "23");
    assert.equal(await picker.getByLabel("当前地点").inputValue(), "通勤");
    await picker.locator(".scene-tools summary").click();
    await click("删除场景");
    await click("搜索");
    const dialog = p.locator("dialog");
    await dialog.getByLabel("全局搜索").fill("共享笔记");
    await click("搜索本机附件正文");
    await dialog
      .locator(".find-results b")
      .getByText("多文件 " + id, { exact: true })
      .waitFor();
    await dialog.getByLabel("全局搜索").fill("极光 上弦月 日食");
    const result = dialog
      .locator(".find-results")
      .getByText("资料 " + id, { exact: true });
    await result.waitFor();
    await click("关闭附件正文搜索");
    await result.waitFor({ state: "hidden" });
    await dialog.getByLabel("全局搜索").fill("阻抗匹配");
    await click("搜索本机 PDF 正文");
    await click("开始检索");
    await dialog
      .locator(".pdf-library-results section")
      .filter({ hasText: "资料 " + id })
      .getByRole("button", { name: /第 2 页/ })
      .click();
    await dialog.locator(".pdf-reader .pdf-text mark").waitFor();
    assert.equal(await dialog.getByLabel("PDF 页码").inputValue(), "2");
    await click("返回检索结果");
    await click("返回全局搜索");
    assert.equal(await dialog.getByLabel("全局搜索").inputValue(), "阻抗匹配");
    console.log(
      "PASS: WebView2 PDF library found page 2 from local originals and returned to search",
    );
    await click("关闭");
    await click("资料库");
    await p
      .locator(".shelf-entry")
      .filter({ hasText: "资料 " + id })
      .locator(".progress-line")
      .click();
    await click("阅读 样书.pdf");
    const field = dialog.getByLabel("在这份 PDF 中查找");
    await field.fill("阻抗匹配");
    await dialog.locator(".pdf-results button").click();
    assert.equal(
      await dialog.locator(".pdf-text mark").innerText(),
      "阻抗匹配",
    );
    await click("填入第 2 页进度");
    assert.equal(await dialog.getByLabel("当前位置").inputValue(), "2");
    await click("保存学习记录");
    await dialog.waitFor({ state: "hidden" });
    await p.locator('main[aria-busy="false"]').waitFor();
    await p.reload();
    await click("资料库");
    await p
      .locator(".shelf-entry")
      .filter({ hasText: "资料 " + id })
      .locator(".progress-line")
      .click();
    assert.equal(await dialog.getByLabel("当前位置").inputValue(), "2");
    await click("取消");
    console.log(
      "PASS: WebView2 native Office originals and PDF search, highlight, saved page after reload",
    );
    console.log(
      "PASS: Windows moment preset after reload and on-demand local Markdown file search",
    );
    await click("回顾");
    const totals = p.locator(".review-head h2").first();
    const summary = await totals.innerText();
    await click("写周报");
    const draft = dialog.locator(".review-preview");
    assert.ok(!(await draft.innerText()).includes(id));
    const reflection = "周报复核 " + batchId;
    await dialog.getByLabel("我的回顾").fill(reflection);
    const original = await draft.textContent();
    await click("存为普通笔记");
    await dialog.waitFor({ state: "hidden" });
    await p.locator('main[aria-busy="false"]').waitFor();
    await p.reload();
    await click("笔记");
    const report = p.locator(".shelf-entry").filter({ hasText: reflection });
    await report.locator(".title").click();
    assert.equal(
      await dialog.getByLabel("Markdown 正文").inputValue(),
      original,
    );
    await click("取消");
    await click("回顾");
    assert.equal(await totals.innerText(), summary);
    console.log(
      "PASS: Windows WebView2 weekly review, note persisted in SQLite, original total unchanged",
    );
    await click("历史复盘");
    const history = p.locator(".review-history");
    await history.getByLabel("搜索复盘标题和正文").fill(reflection);
    await history
      .getByText(/周报 ·/)
      .first()
      .waitFor();
    await click("返回回顾");
    await click("私人日记");
    const pass = dialog.getByLabel("日记密码", { exact: true });
    const fixturePassword = "local-smoke-diary-2026";
    await pass.fill(fixturePassword);
    if (await dialog.getByLabel("再次输入密码").isVisible()) {
      await dialog.getByLabel("再次输入密码").fill(fixturePassword);
      await click("创建日记本");
    } else await click("解锁");
    const diary = dialog.getByLabel("日记正文");
    const entry = "本地日记 " + batchId;
    await diary.fill(entry);
    await click("保存日记");
    await dialog.getByText("已保存到本机").waitFor();
    await p.reload();
    await click("回顾");
    await click("私人日记");
    await pass.fill(fixturePassword);
    await click("解锁");
    await diary.waitFor();
    assert.equal(await diary.inputValue(), entry);
    await click("锁定");
    await pass.waitFor();
    assert.equal(await diary.count(), 0);
    await click("关闭");
    assert.equal(await totals.innerText(), summary);
    console.log(
      "PASS: Windows WebView2 historical review filter, isolated diary locked after reload, unlock and manual lock",
    );
    await p.keyboard.press("Control+k");
    await dialog.getByRole("button", { name: "快捷操作", exact: true }).click();
    const commandBox = dialog.getByLabel("查找快捷操作");
    await commandBox.fill("新增笔记");
    await commandBox.press("Enter");
    await dialog.getByLabel("Markdown 正文").waitFor();
    await click("取消");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await totals.innerText(), summary);
    console.log(
      "PASS: Windows WebView2 keyboard commands and cancelled note draft",
    );
  }
});
console.log(
  "WebView2 + SQLite: close, restart, shortcut registration, tray, capture and paused timer passed",
);
