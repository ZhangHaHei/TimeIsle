import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({ channel: "chrome" });
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
try {
  await mkdir("test-output", { recursive: true });
  for (const width of [390, 1280]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 390 ? 926 : 1060 },
      timezoneId: "Asia/Shanghai",
    });
    const errors = [],
      requests = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route(/^https?:/, (r) => {
      requests.push(r.request().url());
      return r.abort();
    });
    p.setDefaultTimeout(4500);
    await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
    const click = (name, root = p) =>
      root
        .getByRole("button", { name, exact: true })
        .filter({ visible: true })
        .first()
        .click();
    const nav = async (name) => {
      if (width < 900) await click("菜单");
      await click(name, p.locator("aside"));
    };
    const reload = async () => {
      await p.locator('main[aria-busy="false"]').waitFor();
      await p.reload();
    };
    const fits = async () =>
      assert.ok(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll("dialog[open]")].every(
              (d) => d.scrollWidth <= d.clientWidth + 1,
            ),
        ),
      );
    const shot = async (name) => {
      await p.locator(".toast").waitFor({ state: "hidden" });
      await p.screenshot({
        path: "test-output/" + name + "-" + width + ".png",
      });
    };
    const f = p.locator("dialog"),
      title = "水彩入门 · 光与色",
      url = "https://example.org/watercolor";
    const card = p.locator(".shelf-entry").filter({ hasText: title }).first();
    await nav("资料库");
    await click("新增资料");
    await f.getByLabel("标题或想法").fill(title);
    await f.getByLabel("原始链接").fill(url);
    await f.getByLabel("批注").fill("先看湿画法与叠色示例");
    await f.getByLabel("分类", { exact: true }).fill("水彩");
    await f.getByLabel("阅读状态").selectOption("在读");
    await f
      .getByLabel("关联内容")
      .selectOption({ label: "灵感 · 做一个像素风天气时钟" });
    await f.getByLabel("所属项目").selectOption({ label: "像素咖啡馆" });
    await click("保存", f);
    await click("新增资料");
    await f.getByLabel("原始链接").fill("https://EXAMPLE.org:443/watercolor");
    await f.getByLabel("批注").fill("复习渐变");
    await f.getByText("已收藏 · " + title).waitFor();
    await click("将批注追加到已有资料", f);
    await reload();
    await nav("资料库");
    assert.equal(await p.locator(".shelf-entry").count(), 3);
    await fits();
    await shot("library");
    assert.equal(await card.locator("a").getAttribute("href"), url);
    await p.getByLabel("资料库全文搜索").fill("水彩 渐变");
    assert.equal(await p.locator(".shelf-entry").count(), 1);
    await p.getByLabel("筛选分类").selectOption("水彩");
    await click("在读 · 1");
    await p.getByLabel("展示方式").selectOption("列表");
    await fits();
    await p.getByLabel("展示方式").selectOption("瀑布流");
    await fits();
    await card.getByLabel("阅读状态 " + title).selectOption("已读");
    assert.equal(await p.locator(".shelf-entry").count(), 0);
    await click("已读 · 1");
    await click("写笔记", card);
    const md =
      "## 光与色\n\n- 蓝色\n- **透明水彩**\n\n| 颜料 | 比例 |\n| --- | --- |\n| 群青 | 2 |\n\n~~~ts\nconst pigment = 2;\n~~~\n\n> 半干时叠加第二层，留出高光。\n";
    const input = f.getByLabel("Markdown 正文");
    await input.fill(
      "<script>window.fail=1</script>\n\n![外部](https://example.org/remote.png)",
    );
    await click("预览 Markdown", f);
    assert.equal(await f.locator(".md script,.md img").count(), 0);
    await click("返回编辑", f);
    await input.fill(md);
    await input.press("Control+End");
    await input.evaluate((el, b64) => {
      const data = new DataTransfer();
      data.items.add(
        new File(
          [Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))],
          "paste.png",
          { type: "image/png" },
        ),
      );
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, png);
    await f.getByText(/已嵌入图片/).waitFor();
    await click("预览 Markdown", f);
    await f.locator(".md td").first().waitFor();
    assert.equal(await f.getByLabel("分类", { exact: true }).count(), 1);
    assert.equal(await f.getByLabel("关联内容").count(), 1);
    assert.equal(await f.locator(".md img").count(), 1);
    assert.ok(await f.locator(".md img").evaluate((el) => el.naturalWidth > 0));
    assert.equal(await f.locator(".md script").count(), 0);
    assert.equal(
      await f.locator(".md pre code").textContent(),
      "const pigment = 2;",
    );
    await fits();
    await click("保存", f);
    await nav("笔记");
    await p.getByLabel("笔记全文搜索").fill("群青 PIGMENT");
    await card.locator(".title").click();
    await f.getByText("已保存到本机", { exact: true }).waitFor();
    await click("预览 Markdown", f);
    await f.locator(".md").scrollIntoViewIfNeeded();
    await shot("markdown");
    await click("返回编辑", f);
    await click("预览 Markdown", f);
    assert.equal(await f.getByLabel("分类", { exact: true }).count(), 1);
    const download = p.waitForEvent("download");
    await click("导出 .md", f);
    const file = await download;
    const raw = await readFile(await file.path(), "utf8");
    assert.ok(raw.startsWith(md));
    assert.ok(raw.includes(png));
    await click("取消", f);
    await p.getByLabel("选择 Markdown 文件").setInputFiles({
      name: "导入水彩.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(raw),
    });
    await click("预览 Markdown", f);
    assert.equal(await f.locator(".md img").count(), 1);
    const next = p.waitForEvent("download");
    await click("导出 .md", f);
    assert.equal(await readFile(await (await next).path(), "utf8"), raw);
    await click("保存", f);
    await reload();
    await nav("资料库");
    await card.locator(".title").click();
    await f
      .locator(".triage-source summary")
      .filter({ hasText: "关联内容" })
      .click();
    await f.getByText("笔记 · " + title + " · 阅读笔记").waitFor();
    await click("取消", f);
    await click("转为待办", card);
    await click("保存", f);
    await nav("待办");
    await p.getByText(title, { exact: true }).first().click();
    await f
      .locator(".triage-source summary")
      .filter({ hasText: "来源" })
      .click();
    assert.equal(await f.getByText("打开来源链接 ↗").getAttribute("href"), url);
    await click("取消", f);
    await p.keyboard.press("Control+k");
    await f.locator("input").first().fill("群青");
    await f.getByText("导入水彩", { exact: true }).waitFor();
    await click("关闭", f);
    await click("切换主题");
    await nav("笔记");
    await fits();
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log(
      "Library filtering, duplicate merge, links, Markdown paste and .md roundtrip passed",
      width,
    );
    await p.close();
  }
} finally {
  await browser.close();
}
