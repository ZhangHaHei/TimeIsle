import assert from "node:assert/strict";

export async function momentSmoke(browser, url) {
  const p = await browser.newPage({ viewport: { width: 360, height: 800 } });
  p.setDefaultTimeout(4500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const base = {
    note: "",
    date: "",
    min: 0,
    dir: "",
    pool: "",
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: "2020-01-01",
  };
  const reading = {
    ...base,
    kind: "待办",
    title: "地铁读两页",
    id: "read",
    dir: "阅读",
    pool: "途中",
    min: 15,
    devices: ["手机"],
    tags: ["地点-通勤"],
  };
  const ideas = Array.from({ length: 5 }, (_, i) => ({
    ...base,
    id: "idea" + i,
    title: "旧想法" + i,
    kind: "灵感",
  }));
  await p.addInitScript(
    (snapshot) => {
      if (!localStorage.getItem("seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(snapshot));
        localStorage.setItem("seeded", "yes");
      }
    },
    {
      items: [
        reading,
        { ...reading, id: "long", min: 45, title: "读整章" },
        { ...reading, id: "home", tags: ["地点-家里"], title: "家中读两页" },
        ...ideas,
      ],
      logs: [],
      timer: null,
      dark: true,
      pools: ["途中"],
      dirs: ["阅读"],
    },
  );
  await p.goto(url);
  const picker = p.locator(".picker"),
    home = p.locator("section.idea");
  const button = (name, where = picker) =>
    where.getByRole("button", { name, exact: true });
  const click = (name, where) => button(name, where).click();
  const choose = (field, value) =>
    picker.getByLabel(field, { exact: true }).selectOption(value);
  const summary = picker.locator(".scene-tools summary");
  const duration = picker.getByLabel("自定义分钟");
  await duration.fill("0");
  await choose("当前地点", "通勤");
  assert.ok(await button("帮我选一件事").isDisabled());
  await duration.fill("25");
  await choose("任务池", "途中");
  await choose("当前精力", "1");
  await choose("推荐方式", "短任务");
  await click("设备不限");
  await click("手机");
  await summary.click();
  await choose("抽取方向", "阅读");
  await picker.getByLabel("场景名称").fill("下班路上");
  await click("保存场景");
  await button("下班路上").waitFor();
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  await p.reload();
  await click("下班路上");
  assert.equal(await duration.inputValue(), "25");
  assert.equal(await picker.getByLabel("当前地点").inputValue(), "通勤");
  assert.equal(await button("手机").getAttribute("aria-pressed"), "true");
  await click("帮我选一件事");
  await picker.getByText("地铁读两页", { exact: true }).waitFor();
  assert.match(await picker.locator(".moment-why").innerText(), /最短.*通勤/);
  assert.equal(await button("换一个").count(), 0);
  await click("调整条件");
  await click("下班路上");
  await click("5 分钟");
  await summary.click();
  await click("更新场景");
  await p.reload();
  await click("下班路上");
  await click("帮我选一件事");
  await picker.getByText("当前条件下没有合适的任务。").waitFor();
  await click("添加任务");
  const dialog = p.locator("dialog");
  assert.equal(
    await dialog.getByLabel("标签", { exact: true }).inputValue(),
    "地点-通勤",
  );
  await dialog.getByText("适用地点 · 可多选").click();
  await click("家里", dialog);
  assert.equal(
    await dialog.getByLabel("标签", { exact: true }).inputValue(),
    "地点-通勤 地点-家里",
  );
  await dialog.locator("input").first().fill("五分钟重读");
  await click("保存", dialog);
  await p.locator('main[aria-busy="false"]').waitFor();
  await p.reload();
  await click("下班路上");
  await click("帮我选一件事");
  await picker.getByText("五分钟重读", { exact: true }).waitFor();
  await click("休息");
  await click("下班路上");
  await summary.click();
  await click("删除场景");
  await p.reload();
  await picker.waitFor();
  assert.equal(await button("下班路上").count(), 0);
  const current = home.locator(".title b");
  assert.equal(await current.innerText(), "旧想法0");
  await click("换条灵感", home);
  await p.reload();
  assert.equal(await current.innerText(), "旧想法1");
  await click("明天再看", home);
  assert.equal(await current.innerText(), "旧想法2");
  assert.equal(await button("换条灵感", home).count(), 0);
  await click("不再推荐", home);
  await p.reload();
  await home.getByText("今天的三条已经看完了。").waitFor();
  await home.locator("summary").click();
  await click("关闭每日漫游", home);
  await p.reload();
  await button("开启每日漫游", home).waitFor();
  await choose("推荐方式", "灵感探索");
  await click("探索一条灵感");
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    seen.add(await picker.locator(".result h2").innerText());
    await click("换一个");
  }
  assert.deepEqual(seen, new Set(["旧想法0", "旧想法3", "旧想法4"]));
  await click("转为待办");
  await dialog.waitFor();
  assert.ok(await button("保存", dialog).isVisible());
  assert.deepEqual(errors, []);
  await p.close();
  console.log(
    "PASS 360 dark scene roundtrip, filtering, task tags, visit quota, snooze, hide, opt-out and explicit exploration",
  );
}
