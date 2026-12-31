import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import {
  browser,
  device,
  click,
  nav,
  preview,
  confirm,
  errors,
  url,
} from "./syncBrowser.mjs";

const key = process.env.SMOKE_KEY;
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
const title = "私有内容 · 测试标记";
const extra = "离线编辑 · 仅本机";
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();

async function create(p, text, file = false) {
  await click(p, "快速记录");
  const form = p.locator("dialog[open]");
  await form.getByLabel("标题或想法").fill(text);
  if (file) {
    await form.getByLabel("选择附件").setInputFiles({
      name: "资料.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("合成附件"),
    });
    await form.getByText("资料.md", { exact: true }).waitFor();
  }
  await click(form, "保存");
  await form.waitFor({ state: "hidden" });
  await saved(p);
}
async function login(p) {
  await nav(p, "管理中心");
  const panel = p.locator(".web-devices");
  await panel.getByLabel("管理员令牌").fill(key);
  await panel.getByLabel("在此浏览器记住管理登录").check();
  await click(panel, "查看已配对设备");
  await panel.getByText("网页管理端已登录", { exact: true }).waitFor();
}
const dialog = (p) => p.locator("dialog[open]");
const action = (p, clear) =>
  dialog(p).getByRole("button", {
    name: clear ? "退出并清除本机副本" : "退出并保留本机副本",
    exact: true,
  });
async function openExit(p, clear = false) {
  await click(p, "退出此浏览器");
  const d = dialog(p);
  await d.getByText("保留本机副本", { exact: true }).waitFor();
  assert.ok(await d.getByRole("radio", { name: /保留本机副本/ }).isChecked());
  if (clear) await d.getByRole("radio", { name: /清除本机副本/ }).check();
  assert.ok(!(await d.innerText()).includes(title));
}
async function keys(p, dbname = "timeisle-device", store = "login") {
  return p.evaluate(
    ([dbname, store]) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open(dbname, 1);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const op = db.transaction(store).objectStore(store).getAllKeys();
          op.onsuccess = () => resolve(op.result);
          op.onerror = () => reject(op.error);
          db.close();
        };
      }),
    [dbname, store],
  );
}
async function finished(p) {
  await p.getByRole("heading", { name: "已退出此浏览器" }).waitFor();
  assert.equal(await p.locator("main,.web-devices,dialog").count(), 0);
  assert.equal(new URL(p.url()).hash, "");
  assert.deepEqual(await keys(p), []);
}
async function remoteRevision() {
  const res = await fetch(url + "/api/v1/workspace/revision", {
    headers: { Authorization: "Bearer " + key },
  });
  assert.ok(res.ok);
  return (await res.json()).revision;
}

try {
  await mkdir("test-output", { recursive: true });
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 920 },
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url);
  p.setDefaultTimeout(10000);
  await create(p, title, true);
  await login(p);
  await preview(p, key);
  await confirm(p, true);
  await p.locator('.sync-badge[data-state="已同步"]').waitFor();
  await p.waitForFunction(
    async () =>
      new Promise((resolve) => {
        const req = indexedDB.open("timeisle-device", 1);
        req.onsuccess = () => {
          const db = req.result;
          const count = db.transaction("login").objectStore("login").count();
          count.onsuccess = () => resolve(count.result === 2);
          db.close();
        };
      }),
  );
  const revision = await remoteRevision();
  assert.ok(revision > 0);
  await nav(p, "管理中心");
  await openExit(p, true);
  await dialog(p).getByText("本机待同步 0 项").waitFor();
  assert.ok(await action(p, true).isDisabled());
  await p.keyboard.press("Escape");
  assert.deepEqual(await keys(p), [1, 2]);

  const other = await p.context().newPage();
  await other.goto(url);
  await other.locator("main").waitFor();
  await openExit(p, true);
  await dialog(p).getByRole("checkbox").check();
  await action(p, true).click();
  await dialog(p)
    .getByText(/请先关闭其他时光屿页面/)
    .waitFor();
  assert.deepEqual(await keys(p), [1, 2]);
  await other.close();
  await click(dialog(p), "取消");
  await openExit(p);
  await action(p, false).click();
  await finished(p);
  assert.ok(
    (await keys(p, "timeisle", "workspace")).some((k) =>
      String(k).startsWith("file/"),
    ),
  );
  await click(p, "重新打开时光屿");
  await nav(p, "收件箱");
  await p.getByText(title, { exact: true }).waitFor();
  assert.ok(!(await p.locator('.sync-badge[data-state="已同步"]').count()));
  console.log(
    "PASS S02c cancel, concurrent tab block, both logins removed, local data retained",
  );
  await login(p);
  await create(p, extra);
  await nav(p, "设置");
  await p.evaluate(() => {
    localStorage.setItem("timeisle-prototype-v1", "SYNTHETIC");
    localStorage.setItem("timeisle.scenes.v1", "SYNTHETIC");
    localStorage.setItem("timeisle.notificationPrivacy.v1", "on");
    localStorage.setItem("another-app", "preserve");
  });
  await p.setViewportSize({ width: 320, height: 690 });
  await p.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await p.context().setOffline(true);
  await openExit(p, true);
  const d = dialog(p);
  await d.getByText("本机待同步 1 项").waitFor();
  assert.ok(await d.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  assert.ok(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await p.screenshot({ path: "test-output/exit-320.png" });
  p.once("dialog", (notice) => notice.accept());
  const downloaded = p.waitForEvent("download");
  await click(d, "导出当前工作区");
  const exported = JSON.parse(
    await readFile(await (await downloaded).path(), "utf8"),
  );
  assert.ok(exported.data.items.some((i) => i.title === extra));
  assert.equal(exported.data.local, undefined);
  assert.equal(Object.keys(exported.originals).length, 1);
  assert.ok(!JSON.stringify(exported).includes(key));
  await d.getByRole("checkbox").check();
  const phrase = d.getByLabel(/输入「清除本机」/);
  await phrase.fill("清除");
  assert.ok(await action(p, true).isDisabled());
  await phrase.fill("清除本机");
  await action(p, true).click();
  await finished(p);
  assert.deepEqual(await keys(p, "timeisle", "workspace"), [
    "cleared-revision",
  ]);
  assert.ok(
    await p.evaluate(
      () =>
        !Object.keys(localStorage).some((k) => k.startsWith("timeisle")) &&
        localStorage.getItem("another-app") === "preserve",
    ),
  );
  await p.context().setOffline(false);
  await click(p, "重新打开时光屿");
  await nav(p, "收件箱");
  assert.equal(await p.getByText(title, { exact: true }).count(), 0);
  assert.equal(await p.getByText(extra, { exact: true }).count(), 0);
  await nav(p, "管理中心");
  await p.getByLabel("管理员令牌", { exact: true }).waitFor();
  assert.equal(await remoteRevision(), revision);
  console.log(
    "PASS S02c narrow screen, unsynced typed confirmation, offline clear, no legacy resurrection or remote writes",
  );
  const a = await device(1280);
  await nav(a, "此刻");
  await click(a, "帮我选一件事");
  await click(a, "开始专注");
  await saved(a);
  await nav(a, "设置");
  await openExit(a, true);
  await dialog(a)
    .getByText(/还有未结束的计时/)
    .waitFor();
  assert.ok(await action(a, true).isDisabled());
  await click(dialog(a), "取消");
  assert.ok(await a.locator(".bar").isVisible());
  console.log("PASS S02c active timer cannot be erased");
  // A diary has its own backup and revision independently of the main workspace.
  const b = await device(1280);
  await nav(b, "回顾");
  await click(b, "私人日记");
  const secret = "Fixture-only-ExitTest";
  await dialog(b).getByLabel("日记密码", { exact: true }).fill(secret);
  await dialog(b).getByLabel("再次输入密码").fill(secret);
  await click(dialog(b), "创建日记本");
  await dialog(b).getByLabel("日记正文").fill("私密样本不进入普通备份");
  await click(dialog(b), "保存日记");
  await dialog(b).getByText("已保存到本机", { exact: true }).waitFor();
  await click(dialog(b), "关闭");
  await nav(b, "设置");
  await openExit(b);
  await action(b, false).click();
  await finished(b);
  const diaryKey = "private-diary-v1";
  assert.ok((await keys(b, "timeisle", "workspace")).includes(diaryKey));
  await click(b, "重新打开时光屿");
  await nav(b, "设置");
  const authorizeDiary = async () => {
    await openExit(b, true);
    const check = dialog(b).getByRole("checkbox", {
      name: /同时永久删除本机私人日记/,
    });
    await check.waitFor();
    await dialog(b)
      .getByRole("checkbox", { name: /我已核对/ })
      .check();
    await dialog(b)
      .getByLabel(/输入「清除本机」/)
      .fill("清除本机");
    assert.ok(await action(b, true).isDisabled());
    await check.check();
  };
  await authorizeDiary();
  await b.evaluate(
    (key) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("timeisle");
        req.onsuccess = () => {
          const db = req.result,
            tx = db.transaction("workspace", "readwrite");
          tx.objectStore("workspace").put("changed after preview", key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    diaryKey,
  );
  await action(b, true).click();
  await dialog(b)
    .getByText(/本机工作区已变化/)
    .waitFor();
  assert.ok((await keys(b, "timeisle", "workspace")).includes(diaryKey));
  await click(dialog(b), "取消");
  await authorizeDiary();
  await action(b, true).click();
  await finished(b);
  assert.deepEqual(await keys(b, "timeisle", "workspace"), [
    "cleared-revision",
  ]);
  console.log(
    "PASS diary retained on sign-out, explicit extra consent, changed diary blocks clear, confirmed wipe removes it",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
