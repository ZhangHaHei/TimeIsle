import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({
    viewport: { width: 369, height: 821 },
    hasTouch: true,
    isMobile: true,
  });
  await p.goto(pathToFileURL(resolve("TimeIsle.html")).href);
  await p.getByText("记下此刻的想法…", { exact: true }).first().click();
  const dialog = p.locator("dialog");
  await dialog.locator("input").first().fill("手机输入框回归");
  // Android WebView can resize and pan the visual viewport without changing innerHeight.
  for (const [height, offsetTop] of [
    [527, 73],
    [335, 110],
    [821, 0],
  ]) {
    await p.evaluate(
      ([height, offsetTop]) => {
        for (const [k, value] of Object.entries({ height, offsetTop }))
          Object.defineProperty(visualViewport, k, {
            value,
            configurable: true,
          });
        visualViewport.dispatchEvent(new Event("resize"));
      },
      [height, offsetTop],
    );
    await p.waitForFunction(
      ([height, top]) => {
        const save = document.querySelector("dialog footer .primary");
        if (!save) return false;
        const box = save.getBoundingClientRect();
        return (
          box.top >= top &&
          box.bottom <= height + top - 6 &&
          save.contains(
            document.elementFromPoint(
              box.x + box.width / 2,
              box.y + box.height / 2,
            ),
          )
        );
      },
      [height, offsetTop],
      { timeout: 3500 },
    );
  }
  await dialog.getByRole("button", { name: "保存", exact: true }).tap();
  assert.equal(await p.locator("dialog[open]").count(), 0);
  console.log("PASS: keyboard and viewport offsets 527/73, 335/110, 821/0");
} finally {
  await browser.close();
}
