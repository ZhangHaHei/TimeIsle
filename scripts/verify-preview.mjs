// P01a. Run from a checkout with npm ci and a local Chrome installation.
// Only run trusted local builds. A checksum matches bytes, not a publisher.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import ts from "typescript";

const { version } = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
);
const title = "时光屿 · 开发预览";

// Inspect the original markup before its scripts can replace the document.
// Parsing the DOM avoids treating URLs in license comments or JS strings as assets.
function inspectMarkup(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  if (!doc.doctype || doc.querySelectorAll("#root").length !== 1)
    throw Error("缺少 HTML 文档声明或唯一的 #root");
  if (doc.querySelector("base,meta[http-equiv=refresh i]"))
    throw Error("离线预览不应设置 base 或自动跳转");
  const unsupported = doc.querySelector(
    "script[src],iframe,object[data],embed[src],[srcset]",
  );
  if (unsupported)
    throw Error("存在非内联资源 <" + unsupported.localName + ">");
  const inline = (url) => /^(?:data:|#)/i.test(url.trim());
  for (const el of doc.querySelectorAll("[src],[poster],link,image,use")) {
    for (const name of ["src", "href", "xlink:href", "poster"]) {
      if (el.hasAttribute(name) && !inline(el.getAttribute(name)))
        throw Error("存在外部资源 <" + el.localName + "> " + name);
    }
  }
  const styles = [...doc.querySelectorAll("style")].map((s) => s.textContent);
  if (!styles.some((text) => text.trim())) throw Error("缺少内联样式");
  for (const el of doc.querySelectorAll("[style]"))
    styles.push(el.getAttribute("style"));
  for (const css of styles) {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    if (/@import\b/i.test(text)) throw Error("样式依赖 @import");
    for (const [, url] of text.matchAll(
      /\burl\(\s*['"]?([^'")]+)['"]?\s*\)/gi,
    )) {
      if (!inline(url)) throw Error("样式依赖外部 url()");
    }
  }
  if (!doc.querySelector("script[type=module]")?.textContent.trim())
    throw Error("缺少内联入口脚本");
  return [...doc.scripts].map((s) => s.textContent);
}

export async function verifyPreview(browser, file, expected) {
  const bytes = await readFile(file);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (expected !== undefined) {
    if (!/^[0-9a-f]{64}$/i.test(expected))
      throw Error("预期 SHA-256 需为 64 位十六进制");
    if (expected.toLowerCase() !== sha256)
      throw Error("SHA-256 不匹配，实际为 " + sha256);
  }
  const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (!/<\/html>\s*$/i.test(html)) throw Error("文件不完整，缺少 </html>");
  const folder = await mkdtemp(join(tmpdir(), "timeisle-preview-"));
  const copy = join(folder, "TimeIsle.html");
  const url = pathToFileURL(copy).href;
  let context;
  try {
    // Only the exact bytes we hashed go into the otherwise empty folder.
    await writeFile(copy, bytes, { flag: "wx" });
    context = await browser.newContext({
      offline: true,
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const problems = new Set();
    context.on("request", (req) => {
      if (req.url() !== url) problems.add("额外请求 " + req.resourceType());
    });
    await context.route("**/*", (route) =>
      route.request().url() === url ? route.continue() : route.abort(),
    );
    page.on("pageerror", (err) => problems.add("脚本异常 " + err.name));
    const scripts = await page.evaluate(inspectMarkup, html);
    for (const code of scripts) {
      // Detect literal module dependencies even when the branch isn't taken at startup.
      if (ts.preProcessFile(code, true, true).importedFiles.length)
        throw Error("脚本仍引用非内联模块");
    }
    let step = "离线启动";
    try {
      for (let pass = 0; pass < 2; pass++) {
        if (pass === 0) await page.goto(url);
        else {
          step = "离线刷新";
          await page.reload();
        }
        await page.locator('main[aria-busy="false"] .cover').waitFor();
        if ((await page.title()) !== title) throw Error("预览标题不匹配");
        if (
          !(await page.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue("--paper")
              .trim(),
          ))
        )
          throw Error("主题样式未生效");
        step = "设置中的预览版本";
        await page
          .locator("aside")
          .getByRole("button", { name: "设置", exact: true })
          .click();
        const label = page.locator("article").getByText(/^时光屿 · 开发预览/);
        await label.waitFor();
        if (
          (await label.innerText()).trim() !==
          title + "（基于 v" + version + "）"
        )
          throw Error("与 package.json 的 v" + version + " 不一致");
      }
    } catch (error) {
      problems.add(
        step +
          " · " +
          (error.name === "TimeoutError" ? "等待超时" : error.message),
      );
    }
    if (problems.size) throw Error([...problems].join("、"));
    return { file: basename(file), version, bytes: bytes.length, sha256 };
  } finally {
    try {
      await context?.close();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  let browser;
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: { sha256: { type: "string" } },
    });
    if (positionals.length > 1)
      throw Error(
        "用法 node scripts/verify-preview.mjs [TimeIsle.html] [--sha256 摘要]",
      );
    browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || "chrome",
      headless: true,
    });
    const result = await verifyPreview(
      browser,
      positionals[0] ?? "TimeIsle.html",
      values.sha256,
    );
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error("离线预览验收失败 · " + error.message.split("\n", 1)[0]);
    process.exitCode = 1;
  } finally {
    await browser?.close();
  }
}
