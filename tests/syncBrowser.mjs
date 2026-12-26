import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
  headless: true,
});
const errors = [];
const url = process.env.SMOKE_URL;
const click = (p, name) =>
  p.getByRole("button", { name, exact: true }).first().click();
async function device(width) {
  const p = await browser.newPage({ viewport: { width, height: 900 } });
  p.setDefaultTimeout(5500);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url);
  return p;
}
async function nav(p, name) {
  if ((p.viewportSize()?.width ?? (await p.evaluate(() => innerWidth))) < 900)
    await click(p, "菜单");
  await click(p.locator("aside"), name);
}
async function preview(p, key) {
  await nav(p, "设置");
  const detail = p.locator(".syncbox");
  if (!(await detail.evaluate((x) => x.open)))
    await detail.locator("summary").click();
  await detail.getByLabel("服务器地址").fill(url);
  await detail.getByLabel("设备令牌").fill(key);
  await click(p, "预览同步");
  await p.getByText("同步预览", { exact: true }).waitFor();
}
async function confirm(p, automatic = false) {
  const choice = p.getByLabel("自动同步并记住此设备");
  if (automatic) assert.ok(await choice.isChecked());
  else await choice.uncheck();
  await click(p, "确认同步");
  await p.getByText("同步完成，已保存到本机", { exact: true }).waitFor();
}
async function shots(p, selector, name) {
  const original = p.viewportSize();
  await p.locator(".toast").waitFor({ state: "hidden" });
  await p.locator(selector).first().waitFor();
  for (const width of [390, 1280]) {
    await p.setViewportSize({ width, height: width === 390 ? 920 : 960 });
    await p
      .locator(selector)
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await p.mouse.move(1, 1);
    await p.waitForTimeout(400);
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.screenshot({
      path: "test-output/" + name + "-" + width + ".png",
      mask: [p.getByLabel("设备令牌")],
      maskColor: "#e3ebe6",
    });
  }
  await p.setViewportSize(original);
}

export { browser, errors, url, click, device, nav, preview, confirm, shots };
