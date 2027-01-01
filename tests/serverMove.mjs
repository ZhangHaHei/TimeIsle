// python -B apps/server/move_smoke.py
import assert from "node:assert/strict";
import {
  browser,
  errors,
  click,
  preview,
  confirm,
  nav,
  url,
} from "./syncBrowser.mjs";

const {
  SMOKE_KEY: original,
  MOVE_URL: target,
  MOVE_KEY: token,
  OCCUPIED_KEY: occupied,
} = process.env;
async function read(endpoint, key) {
  const response = await fetch(endpoint + "/api/v1/workspace", {
    headers: {
      Authorization: "Bearer " + key,
      Accept: "application/vnd.timeisle.originals-v1+json, application/json",
    },
  });
  assert.equal(response.status, 200);
  return response.json();
}
const doc = {
  id: "move-test",
  kind: "笔记",
  title: "迁移演练",
  note: "合成正文",
  date: "",
  min: 0,
  dir: "",
  pool: "",
  done: false,
  repeat: false,
  energy: 1,
  project: "",
  created: "2026-12-31",
  tags: ["合成资料"],
  files: [
    { name: "本地资料.md", body: Buffer.from("附件原文").toString("base64") },
  ],
};

try {
  for (const endpoint of [url, target])
    assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/);
  const p = await browser.newPage({ viewport: { width: 390, height: 860 } });
  p.setDefaultTimeout(12000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(
    (snapshot) => {
      if (!localStorage.getItem("seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(snapshot));
        localStorage.setItem("seeded", "yes");
      }
    },
    { items: [doc], logs: [], dirs: [], pools: [], timer: null, dark: false },
  );
  await p.goto(url);
  await preview(p, original);
  await confirm(p, true);
  await p
    .getByText("已记住此设备，重启将自动同步。", { exact: true })
    .waitFor();
  const source = await read(url, original);
  assert.equal(source.data.items[0].title, doc.title);
  const before = await read(target, occupied);
  const panel = p.locator(".syncbox");
  const region = p.getByRole("region", { name: "更换服务器" });
  const open = async () => {
    if (!(await panel.evaluate((el) => el.open)))
      await panel.locator(":scope > summary").click();
    await click(panel, "更换服务器");
    const address = region.getByLabel("新服务器地址");
    assert.equal(await address.inputValue(), "");
    assert.equal(await region.getByLabel("新设备令牌").inputValue(), "");
    await address.fill(target);
  };
  const check = async (credential) => {
    await region.getByLabel("新设备令牌").fill(credential);
    await click(region, "预览迁移");
  };
  const methods = [];
  let badIdentity = false;
  await p.route(target + "/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.continue();
    const authorization = (await request.allHeaders()).authorization;
    if (![token, occupied].some((v) => authorization === "Bearer " + v)) {
      badIdentity = true;
      return route.abort();
    }
    methods.push(request.method());
    if (request.method() === "PUT") {
      // Lose only the response after the real second server commits.
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      return route.abort("failed");
    }
    return route.continue();
  });
  await open();
  await check(original);
  await region.getByText(/不能沿用原令牌/).waitFor();
  assert.deepEqual(methods, []);
  await check(occupied);
  await region.getByText(/新空间已有数据/).waitFor();
  await check(token);
  await region.getByText("迁移预览", { exact: true }).waitFor();
  assert.ok(methods.every((m) => m === "GET"));
  assert.equal((await read(target, token)).revision, 0);
  await click(region, "取消迁移");
  await p.getByText(/未切换服务器，原绑定保留/).waitFor();

  await open();
  await check(token);
  const submit = region.getByRole("button", { name: "确认复制并更换服务器" });
  await submit.waitFor();
  assert.ok(await submit.isDisabled());
  assert.ok(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await region.getByRole("checkbox").check();
  await submit.click();
  await region.getByText(/新服务器可能已收到副本/).waitFor();
  await click(region, "核对提交结果");
  await p.getByText(/已更换服务器并保存到本机/).waitFor();
  assert.equal(methods.filter((m) => m === "PUT").length, 1);
  assert.ok(!badIdentity);
  const after = await read(target, token);
  assert.equal(after.space, "new");
  assert.equal(after.revision, 1);
  assert.deepEqual(after.data, source.data);
  assert.deepEqual(await read(target, occupied), before);
  assert.deepEqual(await read(url, original), source);

  await p.reload();
  await nav(p, "设置");
  await panel.locator(":scope > summary").click();
  assert.equal(
    await panel.getByLabel("服务器地址", { exact: true }).inputValue(),
    target,
  );
  assert.equal(
    await panel.getByLabel("设备令牌", { exact: true }).inputValue(),
    "",
  );
  await panel.getByText(/上次同步 · new · 版本 1/).waitFor();
  await p.locator('.sync-badge[data-state="手动同步"]').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "PASS move: isolated servers, fresh credentials, occupied guard, preview, cancel, lost receipt, one write, unchanged source, manual reconnect after reload",
  );
} finally {
  await browser.close();
}
