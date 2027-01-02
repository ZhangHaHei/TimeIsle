// Run python -B apps/server/upgrade_smoke.py --profiles
import assert from "node:assert/strict";
import {
  browser,
  nav,
  click,
  preview,
  confirm,
  errors,
  url,
} from "./syncBrowser.mjs";
const key = process.env.SMOKE_KEY,
  other = process.env.SECOND_SPACE_KEY;
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(key && other && other !== key);
const password = "only-in-profile-fixture";
const a = "甲的练琴任务",
  b = "乙的资料";
const saved = (p) => p.locator('main[aria-busy="false"]').waitFor();
const modal = (p) => p.locator("dialog[open]");
async function view(p) {
  return p.evaluate(async () => {
    const read = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    async function record(id, store, key) {
      const db = await read(indexedDB.open(id));
      try {
        const table = db.transaction(store).objectStore(store);
        return read(key === undefined ? table.getAllKeys() : table.get(key));
      } finally {
        db.close();
      }
    }
    const directory = await record("timeisle-profiles", "directory", "current");
    const suffix =
      !directory || directory.active === "default"
        ? ""
        : "." + directory.active;
    const db = "timeisle" + suffix;
    const [, text] = await record(db, "workspace", 1);
    const data = JSON.parse(text);
    const keys = await record(db, "workspace");
    return {
      items: data.items.map((i) => i.title),
      profile: suffix,
      space: data.local?.sync?.space,
      files: keys.filter((k) => String(k).startsWith("file/")).length,
      lock: keys.includes("app-lock-v1"),
      diary: keys.includes("private-diary-v1"),
      task: data.items.find((i) => i.repeatEvery)?.repeatEvery,
    };
  });
}
async function settings(p) {
  await nav(p, "设置");
  await p.getByRole("region", { name: "当前本机工作区" }).waitFor();
}
async function switchTo(p, label, locked = false) {
  const dialog = modal(p);
  await dialog.getByLabel("切换到").selectOption({ label });
  if (!locked) await dialog.getByRole("checkbox").check();
  await Promise.all([p.waitForEvent("load"), click(dialog, "确认切换")]);
}
async function login(p, token) {
  await nav(p, "管理中心");
  const panel = p.locator(".web-devices");
  await panel.getByLabel("管理员令牌").fill(token);
  await panel.getByLabel("在此浏览器记住管理登录").check();
  await click(panel, "查看已配对设备");
  await panel.getByText("网页管理端已登录", { exact: true }).waitFor();
}
let phase = "default";
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  ctx.on("page", (tab) => tab.on("pageerror", (e) => errors.push(e.message)));
  const p = await ctx.newPage();
  await p.goto(url);
  p.setDefaultTimeout(10000);
  await nav(p, "待办");
  await click(p, "新增待办");
  const form = modal(p);
  await form.getByLabel("标题或想法").fill(a);
  await form.getByLabel("计划日期").fill("2027-01-31");
  await form.getByLabel("重复方式").selectOption("monthEnd");
  await form.getByLabel("间隔月数").fill("2");
  await form.getByLabel("选择附件").setInputFiles({
    name: "甲.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("原件甲"),
  });
  await form.getByText("甲.md", { exact: true }).waitFor();
  await click(form, "保存");
  await form.waitFor({ state: "hidden" });
  await saved(p);
  await login(p, key);
  await preview(p, key);
  await confirm(p, true);
  await p.getByText("已记住此设备，重启将自动同步。").waitFor();
  phase = "diary";
  await nav(p, "回顾");
  await click(p, "私人日记");
  await form.getByLabel("日记密码", { exact: true }).fill(password);
  await form.getByLabel("再次输入密码").fill(password);
  await click(form, "创建日记本");
  await form.getByLabel("日记正文").fill("仅在甲工作区的合成样本");
  await click(form, "保存日记");
  await form.getByText("已保存到本机", { exact: true }).waitFor();
  await click(form, "关闭");
  await settings(p);
  const snapshot = await view(p);
  assert.equal(snapshot.diary, true);
  assert.equal(snapshot.space, "one");
  assert.equal(snapshot.files, 1);
  assert.equal(snapshot.task, 2);
  assert.ok(snapshot.items.includes(a));
  phase = "app lock";
  const lock = p.locator(".access-settings");
  await click(lock, "开启应用锁");
  await lock.getByLabel("新应用锁密码").fill(password);
  await lock.getByLabel("再次输入应用锁密码").fill(password);
  await click(lock, "保存并锁定");
  const unlock = async () => {
    await p.locator(".access-gate").getByLabel("应用锁密码").fill(password);
    await click(p.locator(".access-gate"), "解锁工作区");
    await saved(p);
  };
  await unlock();
  await p.evaluate(() => {
    localStorage.setItem("timeisle.guideHidden.v1", "1");
    localStorage.setItem("timeisle-prototype-v1", "not for new profiles");
  });
  phase = "concurrent tab";
  const peer = await p.context().newPage();
  await peer.goto(url);
  await peer.locator(".access-gate").waitFor();
  await click(p, "切换工作区");
  await form.getByLabel("新工作区名称").fill("个人学习");
  await click(form, "新建并切换");
  await form.getByText(/关闭其他时光屿页面/).waitFor();
  assert.deepEqual(await view(p), { ...snapshot, lock: true });
  await peer.close();
  phase = "first switch";
  await Promise.all([p.waitForEvent("load"), click(form, "新建并切换")]);
  await saved(p);
  const fresh = await view(p);
  assert.equal(fresh.lock, false);
  assert.equal(fresh.diary, false);
  assert.equal(fresh.files, 0);
  assert.equal(fresh.space, undefined);
  assert.equal(fresh.items.length, 0);
  assert.ok(fresh.profile);
  await nav(p, "管理中心");
  await p.getByLabel("管理员令牌").waitFor();
  assert.equal(
    await p.getByText("网页管理端已登录", { exact: true }).count(),
    0,
  );
  phase = "B";
  await click(p, "快速记录");
  await form.getByLabel("标题或想法").fill(b);
  await click(form, "保存");
  await form.waitFor({ state: "hidden" });
  await saved(p);
  await preview(p, other);
  await confirm(p);
  assert.equal((await view(p)).space, "two");
  await nav(p, "管理中心");
  await p.getByLabel("管理员令牌").fill(key);
  await click(p.locator(".web-devices"), "查看已配对设备");
  await p.getByText(/此令牌属于其他工作区/).waitFor();
  await login(p, other);
  await settings(p);
  const details = p.locator(".syncbox");
  if (!(await details.evaluate((el) => el.open)))
    await details.locator("summary").click();
  await details.getByLabel("服务器地址").fill(url);
  await details.getByLabel("设备令牌").fill(key);
  let reads = 0;
  p.on("request", (r) => {
    if (r.url().endsWith("/workspace/parts")) reads++;
  });
  await click(p, "预览同步");
  await p.getByText(/当前工作区已关联其他空间/).waitFor();
  assert.equal(reads, 0);
  assert.deepEqual((await view(p)).items, [b]);
  phase = "unverified manager";
  await click(details, "管理配对设备");
  await details.getByText(/此令牌属于其他工作区/).waitFor();
  await ctx.setOffline(true);
  await click(details, "开启本次自动同步");
  await details
    .getByRole("button", { name: "停止自动同步", exact: true })
    .waitFor();
  assert.equal(
    await details.getByRole("button", { name: "管理配对设备" }).count(),
    0,
  );
  assert.equal(
    await details.getByRole("button", { name: "生成配对二维码" }).count(),
    0,
  );
  await click(details, "停止自动同步");
  await ctx.setOffline(false);
  phase = "locked return";
  await p.setViewportSize({ width: 360, height: 780 });
  await click(p, "切换工作区");
  assert.equal(
    await form.getByRole("button", { name: "确认切换" }).isEnabled(),
    false,
  );
  await switchTo(p, "默认工作区");
  await p.locator(".access-gate").waitFor();
  assert.equal(await p.locator("main").count(), 0);
  assert.ok(!(await p.locator("body").innerText()).includes(a));
  await unlock();
  assert.deepEqual(await view(p), { ...snapshot, lock: true });
  await nav(p, "管理中心");
  await p.getByText("网页管理端已登录", { exact: true }).waitFor();
  await settings(p);
  await click(p, "切换工作区");
  await switchTo(p, "个人学习", true);
  await saved(p);
  assert.deepEqual((await view(p)).items, [b]);
  phase = "cold switch";
  await p
    .locator(".profile-indicator")
    .filter({ hasText: "个人学习" })
    .waitFor();
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  );
  await settings(p);
  await click(p, "切换工作区");
  await switchTo(p, "默认工作区");
  await p.locator(".access-gate").waitFor();
  await switchTo(p, "个人学习", true);
  await saved(p);
  assert.deepEqual((await view(p)).items, [b]);
  phase = "scoped clear";
  await settings(p);
  await click(p, "退出此浏览器");
  await form.getByRole("radio", { name: /清除本机副本/ }).check();
  await form.getByRole("checkbox").last().check();
  const phrase = form.locator("input:not([type])");
  if (await phrase.count()) await phrase.fill("清除本机");
  await click(form, "退出并清除本机副本");
  await p.getByRole("heading", { name: "已退出此浏览器" }).waitFor();
  await Promise.all([p.waitForEvent("load"), click(p, "重新打开时光屿")]);
  await saved(p);
  assert.equal((await view(p)).items.length, 0);
  phase = "recovery switch";
  // Only damage the empty synthetic second workspace. The first must still
  // be reachable via its own lock, without accepting or replacing bad data.
  await p.evaluate(
    (suffix) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open("timeisle" + suffix);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("workspace", "readwrite");
          tx.objectStore("workspace").put([99, "invalid fixture"], 1);
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          db.close();
        };
      }),
    fresh.profile,
  );
  await p.reload();
  await p.getByRole("heading", { name: "无法打开本地数据" }).waitFor();
  const recovery = p.locator(".recovery");
  await recovery.getByLabel("切换到").selectOption({ label: "默认工作区" });
  await Promise.all([p.waitForEvent("load"), click(recovery, "确认切换")]);
  await unlock();
  assert.deepEqual(await view(p), { ...snapshot, lock: true });
  assert.equal(
    await p.evaluate(() => localStorage.getItem("timeisle.guideHidden.v1")),
    "1",
  );
  phase = "timer block";
  await nav(p, "此刻");
  await click(p, "帮我选一件事");
  await click(p, "开始专注");
  await saved(p);
  await settings(p);
  await click(p, "切换工作区");
  await form.getByText(/请先结束或放弃计时/).waitFor();
  assert.ok(await form.getByRole("button", { name: "确认切换" }).isDisabled());
  assert.deepEqual(errors, []);
  console.log(
    "PASS P04f concurrent tab guard, isolated workspace, extended plan, attachments, diary, both logins, lock, cold switch, preferences, cross-space refusal, scoped clear, damaged storage fallback and timer guard",
  );
} catch (error) {
  console.error("P04f phase", phase);
  throw error;
} finally {
  await browser.close();
}
