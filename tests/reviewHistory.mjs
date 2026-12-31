import assert from "node:assert/strict";

const week = "周报 · 2026-12-28 至 2027-01-03";
const renamed = "晚归记录" + "甲".repeat(72);
function fixture() {
  const item = {
    kind: "笔记",
    note: "",
    date: "",
    dir: "",
    pool: "",
    min: 0,
    done: false,
    repeat: false,
    energy: 1,
    project: "",
    created: "2027-02-19",
    tags: ["复盘"],
  };
  const items = [
    { ...item, id: "week-1", title: week, note: "复习构图" },
    { ...item, id: "week-2", title: week, note: "冬日写生" },
    { ...item, id: "month", title: "月报 · 2027-01", note: "一月清单" },
    {
      ...item,
      id: "other",
      title: renamed,
      note: "# " + week + "\n\n已改名的笔记",
    },
    { ...item, id: "excluded", title: "无关标题", tags: ["其他"] },
    { ...item, id: "skip", title: "无关标题", kind: "待办" },
    ...Array.from({ length: 14 }, (_, i) => ({
      ...item,
      id: "day-" + i,
      title: "日回顾 · 2027-01-" + String(i + 1).padStart(2, "0"),
      note: "观察 " + (i + 1),
    })),
  ];
  return { items, logs: [], timer: null, dark: true, pools: [], dirs: [] };
}

export async function reviewHistory(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 360, height: 800 },
    timezoneId: "Asia/Shanghai",
  });
  context.setDefaultTimeout(6000);
  try {
    const p = await context.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript((data) => {
      if (!sessionStorage.getItem("history-seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(data));
        sessionStorage.setItem("history-seeded", "yes");
      }
    }, fixture());
    if (new URL(url).protocol === "file:") await context.setOffline(true);
    await p.goto(url);
    await p.locator('html[data-theme="dark"]').waitFor();
    const button = (name, root = p) =>
      root
        .getByRole("button", { name, exact: true })
        .filter({ visible: true })
        .first();
    const history = p.locator(".review-history");
    const notes = history.locator(".rh-note");
    const search = history.getByLabel("搜索复盘标题和正文");
    const type = history.getByLabel("复盘类型");
    const month = history.getByLabel("复盘月份");
    const modal = p.locator("dialog[open]");
    const fits = async () =>
      assert.ok(
        await history.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    const enter = async () => {
      await button("菜单").click();
      await button("回顾", p.locator("aside")).click();
      await button("历史复盘").click();
      await history.waitFor();
    };
    await enter();
    await history.getByText("全部月份 · 18 篇", { exact: true }).waitFor();
    assert.equal(await notes.count(), 12);
    await notes.first().getByText(renamed, { exact: true }).waitFor();
    await fits();
    await button("下一页", history).press("Enter");
    assert.equal(await notes.count(), 6);
    await button("上一页", history).click();

    await type.selectOption("其他笔记");
    await history.getByText("2027-02-19", { exact: true }).waitFor();
    assert.equal(await notes.count(), 1);
    await button("清除筛选", history).click();
    await search.fill("无关标题");
    await history.getByText(/没有匹配的复盘/).waitFor();
    await button("清除筛选", history).click();
    await month.selectOption("2027-01");
    await history.getByText("2027-01 · 15 篇", { exact: true }).waitFor();
    await button("2027-01-01 · 2 篇复盘", history).press("Enter");
    assert.equal(await notes.count(), 2);
    await button("显示整月", history).click();
    await type.selectOption("月报");
    assert.equal(await notes.count(), 1);
    await notes.first().getByText("月报 · 2027-01", { exact: true }).waitFor();
    await fits();

    await type.selectOption("周报");
    assert.equal(await notes.count(), 0);
    await button("上一个有复盘的月份", history).click();
    assert.equal(await month.inputValue(), "2026-12");
    assert.equal(await notes.count(), 2);
    await search.fill("周报 写生");
    assert.equal(await notes.count(), 1);
    await notes.first().press("Enter");
    const editor = modal.getByLabel("Markdown 正文");
    assert.equal(await editor.inputValue(), "冬日写生");
    await editor.fill("冬日写生，已完成校色");
    await button("保存", modal).click();
    await modal.waitFor({ state: "hidden" });
    await p.locator('main[aria-busy="false"]').waitFor();
    await notes
      .first()
      .getByText(/已完成校色/)
      .waitFor();
    await button("返回回顾", history).click();
    await button("写周报").waitFor();
    await p.reload();
    await enter();
    await type.selectOption("周报");
    assert.equal(await notes.count(), 2);
    await notes.filter({ hasText: "已完成校色" }).click();
    assert.equal(await editor.inputValue(), "冬日写生，已完成校色");
    await button("取消", modal).click();
    await notes.filter({ hasText: "复习构图" }).click();
    assert.equal(await editor.inputValue(), "复习构图");
    assert.deepEqual(errors, []);
    console.log(
      "PASS history timeline, cross-year week, month/day filters, duplicates, search, keyboard edit, pagination, restart and narrow dark layout",
    );
  } finally {
    await context.close();
  }
}
