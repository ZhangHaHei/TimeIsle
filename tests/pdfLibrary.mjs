import assert from "node:assert/strict";
import { samplePdf } from "./pdfSmoke.mjs";

const copy = Buffer.from(samplePdf(), "base64")
  .toString("ascii")
  .replace("Release check", "Version check");
const sample = (id, title, files) => ({
  id,
  title,
  kind: "资料库",
  files,
  created: "2025-01-01",
  date: "",
  note: "",
  min: 0,
  dir: "",
  pool: "",
  done: false,
  repeat: false,
  energy: 1,
  project: "",
});

export async function pdfLibrary(browser, url, many = false) {
  const hosted = url === "https://preview.invalid/";
  const p = await browser.newPage({ viewport: { width: 375, height: 820 } });
  const errors = [],
    calls = [],
    engines = [];
  try {
    p.setDefaultTimeout(12000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route(/^https?:/, (route) => {
      const resource = new URL(route.request().url());
      if (
        hosted &&
        resource.origin === new URL(url).origin &&
        (resource.pathname === "/" ||
          /^\/assets\/[\w-]+\.(js|css)$/.test(resource.pathname))
      ) {
        if (resource.pathname.startsWith("/assets/pdfEngine-"))
          engines.push(resource.pathname);
        return route.fulfill({
          path:
            "apps/client/dist" +
            (resource.pathname === "/" ? "/index.html" : resource.pathname),
        });
      }
      calls.push(resource.href);
      return route.abort();
    });
    if (!hosted) await p.context().setOffline(true);
    const items = [
      sample("doc1", "设计入门", [{ name: "A.PDF", body: samplePdf() }]),
      sample("err", "损坏的资料", [
        { name: "bad.pdf", body: Buffer.from("%PDF-1.7").toString("base64") },
      ]),
      sample("doc2", "设计进阶", [
        { name: "B.pdf", body: Buffer.from(copy).toString("base64") },
      ]),
    ];
    if (many) {
      items.push(
        ...Array.from({ length: 19 }, (_, i) =>
          sample("more" + i, "补充资料" + i, [
            {
              name: "第" + i + "份长文件名".repeat(5) + ".pdf",
              body: samplePdf(),
            },
          ]),
        ),
      );
    }
    await p.addInitScript(
      (snapshot) =>
        localStorage.setItem("timeisle-prototype-v1", JSON.stringify(snapshot)),
      { items, logs: [], timer: null, dark: true, pools: [], dirs: [] },
    );
    await p.goto(url);
    await p.locator('main[aria-busy="false"]').waitFor();
    const persisted = () =>
      p.evaluate(async () => {
        const get = (req) =>
          new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        const db = await get(indexedDB.open("timeisle", 1));
        try {
          return await get(
            db.transaction("workspace").objectStore("workspace").getAll(),
          );
        } finally {
          db.close();
        }
      });
    const initial = await persisted();
    assert.ok(initial.length);
    const dialog = p.locator("dialog[open]");
    const press = (name) =>
      dialog.getByRole("button", { name, exact: true }).click();
    await p.keyboard.press("Control+k");
    const main = dialog.getByLabel("全局搜索");
    await main.fill("阻抗匹配");
    await press("搜索本机 PDF 正文");
    const query = dialog.getByLabel("跨 PDF 查找");
    assert.equal(await query.inputValue(), "阻抗匹配");
    assert.deepEqual(engines, []);
    await press("开始检索");
    if (many) {
      await dialog.getByText("已检索 19 份 · 19 份命中，共 19 页").waitFor();
      await press("继续检索 · 剩余 2 份");
      await dialog.getByText("已检索 21 份 · 21 份命中，共 21 页").waitFor();
      await press("显示更多检索结果");
      const docs = dialog.locator(".pdf-library-results section");
      assert.equal(await docs.count(), 21);
      await docs
        .filter({ hasText: "补充资料18" })
        .getByRole("button", { name: /第 2 页/ })
        .click();
      await dialog.locator(".pdf-reader .pdf-text mark").waitFor();
      assert.equal(await dialog.getByLabel("PDF 页码").inputValue(), "2");
      assert.ok(
        await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      await press("返回检索结果");
      await press("返回全局搜索");
      assert.deepEqual(await persisted(), initial);
      assert.deepEqual(errors, []);
      assert.deepEqual(calls, []);
      console.log(
        "PASS PDF batches: 22 files, 1 skipped, 21 matches and last document page 2",
      );
      return;
    }
    await dialog
      .getByText("已检索 2 份 · 2 份命中，共 2 页", { exact: true })
      .waitFor();
    assert.equal(engines.length, hosted ? 1 : 0);
    const docs = dialog.locator(".pdf-library-results section");
    assert.equal(await docs.count(), 2);
    await dialog.getByText(/1 份未检索/).click();
    await dialog.getByText(/bad\.pdf.*无法读取/).waitFor();
    if (!hosted)
      await dialog.screenshot({ path: "test-output/pdf-search-375.png" });
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await docs
      .filter({ hasText: "设计进阶" })
      .getByRole("button", { name: /第 2 页/ })
      .click();
    const reader = dialog.locator(".pdf-reader");
    await reader.locator(".pdf-text mark").waitFor();
    assert.equal(await reader.locator("bdi").innerText(), "B.pdf");
    assert.equal(await reader.getByLabel("PDF 页码").inputValue(), "2");
    assert.equal(
      await reader.locator(".pdf-text mark").innerText(),
      "阻抗匹配",
    );
    assert.equal(await reader.locator("img").count(), 0);
    assert.equal(await reader.getByText(/填入.*进度/).count(), 0);
    await press("返回检索结果");
    await query.fill("Release");
    assert.equal(await docs.count(), 0);
    await query.press("Enter");
    await dialog
      .getByText("已检索 2 份 · 1 份命中，共 1 页", { exact: true })
      .waitFor();
    await docs.getByRole("button", { name: /第 1 页/ }).click();
    await reader.locator(".pdf-text mark").waitFor();
    assert.equal(await reader.getByLabel("PDF 页码").inputValue(), "1");
    await press("返回检索结果");
    await press("返回全局搜索");
    assert.equal(await main.inputValue(), "阻抗匹配");
    assert.equal(await dialog.locator(".find-results b").count(), 0);
    await press("搜索本机 PDF 正文");
    assert.equal(await docs.count(), 0);
    await press("返回全局搜索");
    assert.deepEqual(await persisted(), initial);
    assert.deepEqual(errors, []);
    assert.deepEqual(calls, []);
    console.log(
      "PASS " +
        (hosted ? "hosted" : "offline") +
        " local multi-PDF search, skipped file, page navigation, no network or storage changes",
    );
  } finally {
    await p.close();
  }
}
