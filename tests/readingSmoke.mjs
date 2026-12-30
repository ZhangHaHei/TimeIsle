import assert from "node:assert/strict";
import { docx, pptx, xlsx } from "./officeSamples.mjs";

export async function readingSmoke(browser, url) {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(4500);
  const calls = [],
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const href = "https://reading.example/article";
  await p.route(/^https?:/, async (route) => {
    const request = route.request();
    calls.push(request.url());
    if (request.url() !== href) return route.abort();
    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: '<nav>不要提取导航</nav><article><h1>纯文字示例</h1><script>window.executed=true</script><p>观星日志</p><img src="https://reading.example/image" onerror="window.executed=true"><iframe src="https://reading.example/frame"></iframe><p hidden>隐藏内容</p><style>@import "https://reading.example/theme";</style></article>',
    });
  });
  const base = {
    kind: "资料库",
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
  const doc = {
    ...base,
    id: "source",
    title: "夜读",
    url: href,
    tags: ["天文"],
    files: [
      { name: "观测计划.docx", body: docx.toString("base64") },
      { name: "课件.pptx", body: pptx.toString("base64") },
      { name: "资料.xlsx", body: xlsx.toString("base64") },
      { name: "notes.md", body: Buffer.from("蓝色星团").toString("base64") },
      { name: "guide.pdf", body: Buffer.from("%PDF-1.7").toString("base64") },
    ],
  };
  const pdf = {
    ...base,
    id: "pdf",
    title: "教材",
    url: href + ".pdf?edition=3",
  };
  await p.addInitScript(
    (snapshot) => {
      if (!localStorage.getItem("seeded")) {
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(snapshot));
        localStorage.setItem("seeded", "yes");
      }
    },
    {
      items: [doc, pdf],
      logs: [],
      timer: null,
      dark: false,
      pools: [],
      dirs: [],
    },
  );
  await p.goto(url);
  const dialog = p.locator("dialog");
  const press = (name, where = dialog) =>
    where.getByRole("button", { name, exact: true }).click();
  const open = (name) =>
    p
      .locator(".shelf-entry")
      .filter({ hasText: name })
      .locator(".progress-line")
      .click();
  await press("菜单", p);
  await press("资料库", p.locator("aside"));
  await open("教材");
  await dialog.getByLabel("当前位置").fill("12");
  assert.equal(
    await dialog.locator(".open-position").getAttribute("href"),
    pdf.url + "#page=12",
  );
  await press("保存学习记录");
  await open("夜读");
  await press("阅读副本");
  await dialog.locator(".web-preview summary").click();
  assert.deepEqual(calls, []);
  await press("允许本次读取");
  const preview = dialog.locator(".web-preview pre");
  await preview.waitFor();
  assert.equal(await preview.innerText(), "纯文字示例\n观星日志");
  const field = dialog.getByLabel("新增文字副本");
  assert.equal(await field.inputValue(), "");
  await press("丢弃预览");
  await press("保存学习记录");
  await open("夜读");
  await press("阅读副本");
  assert.equal(await dialog.locator(".study-copy").count(), 0);
  await dialog.locator(".web-preview summary").click();
  await field.fill("不可覆盖的草稿");
  await press("允许本次读取");
  await preview.waitFor();
  assert.ok(
    await dialog.getByRole("button", { name: "采用预览文字" }).isDisabled(),
  );
  await field.fill("");
  await press("采用预览文字");
  assert.equal(await field.inputValue(), "纯文字示例\n观星日志");
  await press("保存学习记录");
  await p.locator('main[aria-busy="false"]').waitFor();
  assert.equal(await p.evaluate(() => window.executed), undefined);
  await p.reload();
  await p.locator("h1").waitFor();
  await p.keyboard.press("Control+k");
  const search = dialog.getByLabel("全局搜索");
  await search.fill("观星日志 #天文");
  await dialog.locator(".find-results b").getByText("夜读").waitFor();
  await search.fill("星团 #天文");
  assert.equal(await dialog.locator(".find-results b").count(), 0);
  await press("搜索本机附件正文");
  await dialog.locator(".find-results b").getByText("夜读").waitFor();
  await dialog.getByText("正文命中 · notes.md", { exact: true }).waitFor();
  await search.fill("极光 上弦月 日食 #天文");
  await dialog
    .getByText("正文命中 · 观测计划.docx、课件.pptx、资料.xlsx", {
      exact: true,
    })
    .waitFor();
  await dialog.locator(".find-results b").getByText("夜读").waitFor();
  await dialog.getByText("已读 4 个").waitFor();
  await dialog.getByText("跳过 1 个").click();
  await dialog.getByText("guide.pdf · 不支持").waitFor();
  assert.ok(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
  await press("关闭附件正文搜索");
  assert.equal(await dialog.locator(".find-results b").count(), 0);
  // New originals are kept in IndexedDB separately from the legacy inline bytes.
  await press("关闭");
  await p.keyboard.press("Control+k");
  await press("快速记录");
  await dialog.getByLabel("标题或想法").fill("本机独立课件");
  await dialog.getByLabel("选择附件").setInputFiles({
    name: "月相.pptx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    buffer: pptx,
  });
  await dialog.locator(".file-list li").first().waitFor();
  await press("保存");
  await p.locator('main[aria-busy="false"]').waitFor();
  await p.reload();
  await p.locator("h1").waitFor();
  await p.keyboard.press("Control+k");
  await search.fill("下弦月");
  assert.equal(await dialog.locator(".find-results b").count(), 0);
  await press("搜索本机附件正文");
  await dialog.getByText("正文命中 · 月相.pptx", { exact: true }).waitFor();
  await dialog.locator(".find-results b").getByText("本机独立课件").waitFor();
  await press("关闭");
  await p.keyboard.press("Control+k");
  await search.fill("下弦月");
  assert.equal(await dialog.locator(".find-results b").count(), 0);
  assert.deepEqual(calls, [href, href]);
  assert.deepEqual(errors, []);
  await p.close();
  console.log(
    "PASS opt-in text preview, no subresource requests, discard, draft protection, PDF location, reload, Office body matches and scoped file search",
  );
}
