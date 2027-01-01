import assert from "node:assert/strict";

export async function appLock(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1190, height: 800 },
  });
  const errors = [];
  const button = (scope, name) =>
    scope.getByRole("button", { name, exact: true });
  const password = "app-test-password-01";
  const newPassword = "app-test-password-02";
  async function open() {
    const p = await context.newPage();
    p.on("pageerror", (err) => errors.push(err.message));
    p.setDefaultTimeout(7000);
    await p.goto(url);
    await p.locator("main").waitFor();
    return p;
  }
  const gate = (p) => p.locator("dialog.access-gate[open]");
  async function expectLock(p) {
    await gate(p).waitFor();
    assert.equal(await p.locator(".app").isVisible(), false);
    assert.equal(
      await p.locator("dialog:not(.access-gate):visible").count(),
      0,
    );
  }
  async function enter(p, pw) {
    await gate(p).getByLabel("应用锁密码").fill(pw);
    await button(gate(p), "解锁工作区").click();
  }
  async function unlock(p, pw = password) {
    await enter(p, pw);
    await gate(p).waitFor({ state: "hidden" });
    await p.locator(".app").waitFor();
  }
  const data = (p, storeKey) =>
    p.evaluate(async (key) => {
      const req = indexedDB.open("timeisle", 1);
      const read = (r) =>
        new Promise((resolve, reject) => {
          r.onerror = () => reject(r.error);
          r.onsuccess = () => resolve(r.result);
        });
      const db = await read(req);
      try {
        return await read(
          db.transaction("workspace").objectStore("workspace").get(key),
        );
      } finally {
        db.close();
      }
    }, storeKey);
  const lockKey = "app-lock-v1";
  try {
    if (url.startsWith("file:")) await context.setOffline(true);
    const p = await open();
    await button(p.locator("aside"), "设置").click();
    const original = await data(p, 1);
    const peer = await open();
    await peer.keyboard.press("Control+Shift+Space");
    const draft = peer.getByLabel("标题或想法");
    const savedText = "只留在本机编辑器里的验证草稿";
    await draft.fill(savedText);
    const settings = p.locator(".access-settings");
    await button(settings, "开启应用锁").click();
    await settings.getByLabel("新应用锁密码").fill(password);
    await settings.getByLabel("再次输入应用锁密码").fill(newPassword);
    await button(settings, "保存并锁定").click();
    await settings.getByText(/不一致/).waitFor();
    assert.equal(await data(p, lockKey), undefined);
    await settings.getByLabel("再次输入应用锁密码").fill(password);
    await button(settings, "保存并锁定").click();
    await expectLock(p);
    await expectLock(peer);
    assert.deepEqual(await data(p, 1), original);
    assert.ok(!(await data(p, lockKey)).includes(password));
    assert.ok(!(await peer.locator("body").innerText()).includes(savedText));
    await peer.keyboard.press("Escape");
    await peer.keyboard.press("Control+k");
    await expectLock(peer);
    await unlock(peer);
    assert.equal(await draft.inputValue(), savedText);
    await peer.keyboard.press("Control+Shift+l");
    await expectLock(peer);
    await unlock(peer);
    assert.equal(await draft.inputValue(), savedText);
    await peer.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      ),
    );
    await expectLock(peer);
    await unlock(peer);
    assert.equal(await draft.inputValue(), savedText);
    await peer.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await expectLock(peer);
    await peer.close();

    await p.reload();
    await expectLock(p);
    assert.equal(await p.locator("main").count(), 0);
    await enter(p, newPassword);
    await gate(p)
      .getByText(/不正确/)
      .waitFor();
    await p.setViewportSize({ width: 320, height: 570 });
    assert.ok(
      await gate(p).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await gate(p).screenshot({ path: "test-output/app-lock-320.png" });
    await unlock(p);
    await p.setViewportSize({ width: 1190, height: 800 });
    await button(p, "折叠导航").click();
    const lockButton = button(p.locator("aside"), "锁定应用");
    await lockButton.locator("span").waitFor({ state: "hidden" });
    await lockButton.click();
    await expectLock(p);
    await p.clock.install();
    await unlock(p);
    await button(p, "折叠导航").click();
    await p.clock.fastForward(290000);
    assert.ok(await p.locator("main").isVisible());
    await p.clock.fastForward(11000);
    await expectLock(p);
    await unlock(p);
    await button(p.locator("aside"), "设置").click();
    await button(settings, "更改应用锁密码").click();
    await settings.getByLabel("当前应用锁密码").fill(password);
    await settings.getByLabel("新应用锁密码").fill(newPassword);
    await settings.getByLabel("再次输入应用锁密码").fill(newPassword);
    await button(settings, "保存并锁定").click();
    await expectLock(p);
    await enter(p, password);
    await gate(p)
      .getByText(/不正确/)
      .waitFor();
    await unlock(p, newPassword);
    await button(settings, "关闭应用锁").click();
    await settings.getByLabel("当前应用锁密码").fill(password);
    await button(settings, "确认关闭应用锁").click();
    await settings.getByText(/不正确/).waitFor();
    await settings.getByLabel("当前应用锁密码").fill(newPassword);
    await button(settings, "确认关闭应用锁").click();
    await button(settings, "开启应用锁").waitFor();
    assert.equal(await data(p, lockKey), undefined);
    assert.deepEqual(await data(p, 1), original);
    await p.reload();
    await p.locator("main").waitFor();
    assert.equal(await gate(p).count(), 0);
    await p.evaluate(async (key) => {
      const db = await new Promise((res, rej) => {
        const r = indexedDB.open("timeisle");
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      await new Promise((res, rej) => {
        const t = db.transaction("workspace", "readwrite");
        t.objectStore("workspace").put("broken", key);
        t.oncomplete = res;
        t.onabort = rej;
      });
      db.close();
    }, lockKey);
    await p.reload();
    await gate(p).getByText("无法核对应用锁").waitFor();
    assert.equal(await p.locator("main").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS P04e pre-start gate, stale tabs, hidden editor, draft retention, keyboard, idle timer, password change, disable, bad record",
    );
  } finally {
    await context.close();
  }
}
