import assert from "node:assert/strict";

// Exercise the real round transitions, while keeping all notifications in memory.
export async function notificationPrivacy(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  context.setDefaultTimeout(6000);
  const errors = [];
  context.on("weberror", (e) => errors.push(e.error().message));
  const start = Date.now();
  await context.addInitScript(() => {
    window.notices = [];
    window.AudioContext = undefined;
    Object.defineProperty(document, "hidden", { get: () => true });
    window.Notification = class {
      static permission = "granted";
      constructor(title, options) {
        this.entry = { title, ...options, closed: false };
        window.notices.push(this.entry);
      }
      close() {
        this.entry.closed = true;
      }
    };
  });
  try {
    const p = await context.newPage();
    const q = await context.newPage();
    const press = (page, name) =>
      page.getByRole("button", { name, exact: true }).first().click();
    const privacy = (page) => page.getByLabel("隐藏通知详情");
    const settings = async (page) => {
      await press(page, "菜单");
      await press(page.locator("aside"), "设置");
    };
    await q.goto(url);
    await settings(q);
    assert.equal(await privacy(q).isChecked(), false);
    const at = (seconds) =>
      p.clock.setFixedTime(new Date(start + seconds * 1000));
    await at(0);
    await p.goto(url);
    await press(p, "帮我选一件事");
    await press(p, "开始专注");
    await press(p, "计时方式");
    await press(p, "番茄钟");
    await p.getByLabel("专注分钟").fill("1");
    await p.getByLabel("休息分钟").fill("1");
    await p.getByLabel("专注与休息到点提醒").check();
    await press(p, "应用设置");
    await p.locator('main[aria-busy="false"]').waitFor();
    await at(61);
    await p.waitForFunction(() => window.notices.length === 1);
    assert.deepEqual(await p.evaluate(() => window.notices[0]), {
      title: "时光屿",
      body: "专注结束，休息一下",
      tag: "timeisle-focus",
      silent: true,
      closed: false,
    });
    // The second window can change the preference without editing the workspace.
    await privacy(q).check();
    await p.waitForFunction(() => window.notices[0].closed);
    await at(121);
    await p.waitForFunction(() => window.notices.length === 2);
    assert.deepEqual(await p.evaluate(() => window.notices[1]), {
      title: "时光屿",
      body: "打开应用查看提醒",
      tag: "timeisle-focus",
      silent: true,
      closed: false,
    });
    await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    assert.ok(await p.evaluate(() => window.notices[1].closed));
    await q.reload();
    await settings(q);
    assert.equal(await privacy(q).isChecked(), true);
    await privacy(q).uncheck();
    await q.reload();
    await settings(q);
    assert.equal(await privacy(q).isChecked(), false);
    // If the preference cannot be written, never claim it persisted and still
    // redact this page's notifications. This does not affect the user workspace.
    await q.evaluate(() => {
      const save = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "timeisle.notificationPrivacy.v1")
          throw new DOMException("full", "QuotaExceededError");
        return save.call(this, key, value);
      };
    });
    await privacy(q).check();
    await q
      .getByText("本次隐藏通知详情，未能保存设置", { exact: true })
      .waitFor();
    assert.equal(await privacy(q).isChecked(), true);
    assert.equal(
      await q.evaluate(() =>
        localStorage.getItem("timeisle.notificationPrivacy.v1"),
      ),
      "off",
    );
    await q.evaluate(() => localStorage.removeItem("timeisle.focusSignals.v1"));
    await settings(p);
    await p.waitForFunction(() =>
      [...document.querySelectorAll("label")].some(
        (l) =>
          l.textContent.includes("专注与休息到点提醒") &&
          l.querySelector("input")?.checked === false,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS P04c local notification privacy, live cross-window withdrawal, generic rest signal, pagehide and restart",
    );
  } finally {
    await context.close();
  }
}
