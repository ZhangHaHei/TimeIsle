// Exercise the production storage modules in real isolated browser tabs.
// The entry is bundled in memory, without exposing a test API in the app.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { build } from "vite";

const entry = resolve("apps/client/src/test-browser-exit.ts").replaceAll(
  "\\",
  "/",
);
const { output } = await build({
  configFile: false,
  logLevel: "error",
  plugins: [
    {
      name: "test-browser-exit",
      resolveId(id) {
        if (id === entry) return id;
      },
      load(id) {
        if (id === entry)
          return `
      import { connect, BrowserExitError } from "./storage";
      import * as vault from "./deviceVault";
      import { browserLease } from "./browserExit";
      import { prepareProfiles } from "./localProfiles";
      Object.assign(window, { connect, browserLease, prepareProfiles, BrowserExitError, vault });`;
      },
    },
  ],
  build: {
    write: false,
    rollupOptions: {
      input: entry,
      output: { format: "iife", inlineDynamicImports: true },
    },
  },
});
const code = output.find((file) => file.type === "chunk" && file.isEntry).code;
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
const context = await browser.newContext();
const origin = "https://test.timeisle.invalid/";
await context.route("**/*", (r) =>
  r.request().url() === origin
    ? r.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Test</title>",
      })
    : r.abort(),
);
async function tab(withLocks = true) {
  const p = await context.newPage();
  await p.goto(origin);
  await p.addScriptTag({ content: code });
  await p.evaluate(async (enabled) => {
    if (!enabled)
      Object.defineProperty(navigator, "locks", { value: undefined });
    const lease = await browserLease();
    await prepareProfiles(lease);
    window.workspace = await connect(lease);
    window.keys = [
      "timeisle.guideHidden.v1",
      "timeisle.scenes.v1",
      "timeisle.visits.v1",
      "timeisle.focusSignals.v1",
      "timeisle.notificationPrivacy.v1",
      "timeisle-prototype-v1",
    ];
    window.localData = async (op, login = false) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open(login ? "timeisle-device" : "timeisle");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const name = login ? "login" : "workspace";
          const tx = db.transaction(name, "readwrite");
          const value = op(tx.objectStore(name));
          tx.oncomplete = () => resolve(value?.result);
          tx.onabort = () => reject(tx.error);
          db.close();
        };
      });
    window.session = {
      endpoint: location.origin,
      space: "test",
      token: "local-test",
      remembered: true,
    };
  }, withLocks);
  return p;
}
// A tab close and the release of its Web Locks are separate browser events.
async function onlyPage(p) {
  const end = Date.now() + 4500;
  do {
    const remaining = await p.evaluate(
      async () =>
        (await navigator.locks.query()).held.filter(
          ({ name }) => name === "timeisle-workspace",
        ).length,
    );
    if (remaining === 1) return;
    await new Promise((r) => setTimeout(r, 30));
  } while (Date.now() < end);
  assert.fail("The closed tab did not release its workspace lock");
}
const credentials = (p) =>
  p.evaluate(async () => {
    await vault.saveManager("manager-test");
    await vault.remember(session);
  });
const logins = (p) =>
  p.evaluate(() => localData((store) => store.getAllKeys(), true));
const row = (p) => p.evaluate(() => localData((store) => store.get(1)));
const exit = (p, mode = "clear") =>
  p.evaluate(async (mode) => {
    try {
      await workspace.exitBrowser(mode);
      return "done";
    } catch (e) {
      if (!(e instanceof BrowserExitError)) throw e;
      return e.signedOut ? "signedOut" : e.message;
    }
  }, mode);
try {
  const a = await tab();
  await credentials(a);
  await a.evaluate(async () => {
    const data = { ...workspace.initial, dirs: ["合成方向"] };
    const pending = workspace.save(data);
    await workspace.exitBrowser("clear").then(
      () => {
        throw Error("cleared dirty page");
      },
      (e) => {
        if (!e.message.includes("未保存")) throw e;
      },
    );
    await pending;
    keys.forEach((k) => localStorage.setItem(k, "test-fixture"));
    localStorage.setItem("other-app", "preserve");
    localStorage.setItem("timeisle.unrelated", "preserve");
    await localData((store) => {
      store.put(new Blob(["sample"]), "file/test");
      store.put(new Blob(["restored"]), "restored-file/test");
    });
  });
  const original = await row(a);
  assert.deepEqual(await logins(a), [1, 2]);
  const b = await tab();
  const denied = await Promise.all([exit(a), exit(b, "credentials")]);
  for (const message of denied) assert.match(message, /关闭其他/);
  assert.match(await exit(a), /关闭其他/);
  assert.deepEqual(await logins(a), [1, 2]);
  assert.deepEqual(await row(b), original);
  await b.close();
  await onlyPage(a);
  // Keep one encryption pending across sign-out. Neither it nor a late old
  // sign-out is allowed to touch the next user's saved login.
  await a.evaluate(async () => {
    const generate = crypto.subtle.generateKey.bind(crypto.subtle);
    const gate = new Promise((resolve) => (window.resume = resolve));
    crypto.subtle.generateKey = async (...args) => {
      await gate;
      return generate(...args);
    };
    window.oldLogin = vault.saveManager("delayed-test").then(
      () => false,
      () => true,
    );
  });
  assert.equal(await exit(a, "credentials"), "done");
  assert.deepEqual(await logins(a), []);
  assert.deepEqual(await row(a), original);
  assert.ok(
    await a.evaluate(() =>
      keys.every((k) => localStorage.getItem(k) === "test-fixture"),
    ),
  );
  const c = await tab();
  await credentials(c);
  assert.ok(
    await a.evaluate(async () => {
      resume();
      return (
        (await oldLogin) &&
        (await vault.forget().then(
          () => false,
          () => true,
        )) &&
        (await workspace.save(workspace.initial).then(
          () => false,
          () => true,
        ))
      );
    }),
  );
  assert.deepEqual(await logins(c), [1, 2]);
  console.log(
    "PASS dirty save, competing exits and credential-only sign-out with late callbacks",
  );

  const stale = await tab();
  await c.evaluate(async () =>
    workspace.save({ ...workspace.initial, dark: !workspace.initial.dark }),
  );
  const latest = await row(c);
  await c.close();
  await onlyPage(stale);
  const out = await exit(stale);
  assert.match(out, /已变化/);
  assert.deepEqual(await row(stale), latest);
  assert.deepEqual(await logins(stale), [1, 2]);
  await stale.close();

  const clean = await tab();
  await onlyPage(clean);
  await clean.evaluate(async () =>
    localData((store) => {
      store.put(new Blob(["sample"]), "file/test");
      store.put(new Blob(["restored"]), "restored-file/test");
    }),
  );
  assert.equal(await exit(clean), "done");
  assert.deepEqual(await logins(clean), []);
  assert.deepEqual(
    await clean.evaluate(() => localData((s) => s.getAllKeys())),
    ["cleared-revision"],
  );
  assert.ok(
    await clean.evaluate(
      () =>
        keys.every((k) => localStorage.getItem(k) === null) &&
        localStorage.getItem("other-app") === "preserve" &&
        localStorage.getItem("timeisle.unrelated") === "preserve",
    ),
  );
  const first = await tab();
  assert.ok(await first.evaluate(() => workspace.fresh));
  const replacement = await row(first);
  assert.equal(replacement[0], latest[0] + 1);
  assert.ok(!replacement[1].includes("合成方向"));
  console.log(
    "PASS stale revision refused, both file namespaces and old import removed, fresh monotonic seed",
  );

  await credentials(first);
  await first.evaluate(() => {
    const clear = IDBObjectStore.prototype.clear;
    IDBObjectStore.prototype.clear = function () {
      if (this.name === "login") {
        IDBObjectStore.prototype.clear = clear;
        this.transaction.abort();
        return;
      }
      return clear.call(this);
    };
  });
  assert.match(await exit(first), /退出未完成/);
  assert.deepEqual(await row(first), replacement);
  assert.deepEqual(await logins(first), [1, 2]);
  const other = await tab();
  assert.match(await exit(other), /关闭其他/);
  await other.close();
  await onlyPage(first);
  await first.evaluate(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === "timeisle.scenes.v1")
        throw new DOMException("test", "SecurityError");
      return remove.call(this, key);
    };
  });
  assert.equal(await exit(first), "signedOut");
  assert.deepEqual(await row(first), replacement);
  assert.deepEqual(await logins(first), []);
  const again = await tab();
  await again.evaluate(async () =>
    localData((store) => {
      const get = store.get(1);
      get.onsuccess = () => store.put(get.result, "recovered");
    }),
  );
  await again.close();
  const recovered = await tab();
  await onlyPage(recovered);
  assert.match(await exit(recovered), /恢复副本/);
  assert.deepEqual(await row(recovered), replacement);
  assert.equal(await exit(recovered, "credentials"), "done");
  const noLock = await tab(false);
  assert.match(await exit(noLock), /无法安全清理/);
  console.log(
    "PASS aborted login clear, failed local cleanup, recovery mode and unavailable locks",
  );
} finally {
  await browser.close();
}
