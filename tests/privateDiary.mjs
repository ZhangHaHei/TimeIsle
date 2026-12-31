import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const day = "2028-02-29";
const password = "Fixture-日记本-2028";
const wrong = "Fixture-日记本-错误输入";
const entry = "合成日记 · 水边的白鹭";
const draft = "未保存的草稿 · 栈道上的风";
const winner = "已提交的修订 · 灯塔旁的沙丘";
const loser = "另一页草稿 · 海岸边的雨";
const options = {
  viewport: { width: 360, height: 780 },
  timezoneId: "Asia/Shanghai",
  acceptDownloads: true,
};

async function records(page) {
  return page.evaluate(async () => {
    const get = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await get(indexedDB.open("timeisle", 1));
    try {
      const store = db.transaction("workspace").objectStore("workspace");
      const [workspace, diary] = await Promise.all([
        get(store.get(1)),
        get(store.get("private-diary-v1")),
      ]);
      return { workspace, diary };
    } finally {
      db.close();
    }
  });
}

function encrypted(raw) {
  assert.equal(typeof raw, "string");
  assert.ok(raw.length > 0);
  for (const value of [day, password, entry, draft, winner, loser])
    assert.ok(
      !raw.includes(value),
      "Unexpected plaintext in the encrypted diary",
    );
}

const panel = (p) => p.locator("dialog[open]");
const button = (parent, name) =>
  parent.getByRole("button", { name, exact: true });
const body = (p) => panel(p).getByLabel("日记正文");
const secret = (p) => panel(p).getByLabel("日记密码", { exact: true });
const press = (p, name) => button(panel(p), name).click();

async function open(page) {
  await button(page, "菜单").click();
  await button(page.locator("aside"), "回顾").click();
  await button(page, "私人日记").click();
  await panel(page).waitFor();
}

async function start(context, url, errors, virtual = false) {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const at = new Date(day + "T15:00:00+08:00");
  if (virtual) await page.clock.install({ time: at });
  else await page.clock.setFixedTime(at);
  await page.goto(url);
  await page.locator('main[aria-busy="false"]').waitFor();
  await open(page);
  return page;
}

async function locked(page) {
  await button(panel(page), "解锁").waitFor();
  assert.equal(await secret(page).inputValue(), "");
  assert.ok(!(await body(page).isVisible()));
  assert.ok(
    await page.evaluate(
      (markers) => {
        const text = document.body.textContent;
        const values = Array.from(
          document.querySelectorAll("input,textarea"),
          (el) => el.value,
        );
        return markers.every(
          (s) => !text.includes(s) && !values.some((v) => v.includes(s)),
        );
      },
      [password, entry, draft, winner, loser],
    ),
  );
}

async function unlock(page, expected) {
  await secret(page).fill(password);
  await press(page, "解锁");
  await body(page).waitFor();
  assert.equal(await body(page).inputValue(), expected);
}

async function save(page, text) {
  await body(page).fill(text);
  await press(page, "保存日记");
  await panel(page)
    .getByText(/已保存到本机/)
    .first()
    .waitFor();
  assert.equal(await body(page).inputValue(), text);
  assert.ok(
    await panel(page).evaluate(
      (d) =>
        d.scrollWidth <= d.clientWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  const rows = await records(page);
  encrypted(rows.diary);
  return rows;
}

export async function privateDiary(browser, url) {
  const profile = await browser.newContext(options);
  const second = await browser.newContext(options);
  const errors = [];
  try {
    for (const context of [profile, second]) {
      context.setDefaultTimeout(12000);
      if (new URL(url).protocol === "file:") await context.setOffline(true);
    }
    const page = await start(profile, url, errors);
    const initial = await records(page);
    assert.ok(initial.workspace);
    assert.equal(initial.diary, undefined);
    await secret(page).fill(password);
    await panel(page).getByLabel("再次输入密码").fill(password);
    await press(page, "创建日记本");
    const first = await save(page, entry);
    assert.deepEqual(first.workspace, initial.workspace);

    await press(page, "锁定");
    await locked(page);
    await secret(page).fill(wrong);
    await press(page, "解锁");
    await panel(page).getByRole("alert").waitFor();
    assert.ok(!(await body(page).isVisible()));
    assert.deepEqual(await records(page), first);
    await unlock(page, entry);
    await page.reload();
    await open(page);
    await locked(page);
    await unlock(page, entry);

    const download = page.waitForEvent("download");
    await press(page, "导出加密备份");
    const file = await download;
    assert.match(file.suggestedFilename(), /\.json$/i);
    const bytes = await readFile(await file.path());
    const raw = bytes.toString("utf8");
    encrypted(raw);
    encrypted(JSON.stringify(JSON.parse(raw)));

    // pagehide must obscure the text without saving or dropping the in-memory draft.
    await body(page).fill(draft);
    await page.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent("pagehide", { persisted: true }),
      ),
    );
    await locked(page);
    assert.deepEqual(await records(page), first);
    await unlock(page, draft);
    assert.deepEqual(await records(page), first);

    // The second tab edits the same version. A stale write must not replace the winner.
    const other = await start(profile, url, errors);
    await unlock(other, entry);
    await body(other).fill(loser);
    const updated = await save(page, winner);
    assert.deepEqual(updated.workspace, initial.workspace);
    assert.ok(updated.diary !== first.diary);
    await press(other, "保存日记");
    await panel(other).getByRole("alert").waitFor();
    assert.deepEqual(await records(other), updated);
    await other.close();
    await page.reload();
    await open(page);
    await unlock(page, winner);

    // Restore the actual downloaded bytes into a distinct empty profile.
    const target = await start(second, url, errors, true);
    const blank = await records(target);
    assert.equal(blank.diary, undefined);
    await press(target, "从备份恢复");
    const picker = panel(target).locator('input[type="file"]');
    const backup = {
      name: file.suggestedFilename(),
      mimeType: "application/json",
      buffer: bytes,
    };
    await picker.setInputFiles(backup);
    await secret(target).fill(wrong);
    await press(target, "恢复日记本");
    await panel(target).getByRole("alert").waitFor();
    assert.deepEqual(await records(target), blank);
    if (!(await picker.evaluate((el) => el.files.length)))
      await picker.setInputFiles(backup);
    await secret(target).fill(password);
    await press(target, "恢复日记本");
    const unlockButton = button(panel(target), "解锁");
    await body(target).or(unlockButton).first().waitFor();
    if (await unlockButton.isVisible()) await unlock(target, entry);
    assert.equal(await body(target).inputValue(), entry);
    const restored = await records(target);
    encrypted(restored.diary);
    assert.deepEqual(restored.workspace, blank.workspace);
    await press(target, "后一天");
    assert.equal(
      await panel(target).getByLabel("日记日期").inputValue(),
      "2028-03-01",
    );
    await press(target, "查看当天汇总");
    assert.equal(await body(target).inputValue(), "");
    await press(target, "加入日记");
    assert.match(await body(target).inputValue(), /当天投入/);
    await save(target, "三月第一天");
    await press(target, "锁定");
    await locked(target);
    assert.ok(!(await button(panel(target), "从备份恢复").isVisible()));
    await unlock(target, "三月第一天");
    await target.clock.fastForward(290000);
    assert.equal(await body(target).inputValue(), "三月第一天");
    await target.clock.fastForward(12000);
    await locked(target);
    await unlock(target, "三月第一天");
    await panel(target).locator(".diary-list summary").click();
    await panel(target).getByLabel("仅搜索本机日记").fill("白鹭");
    const matches = panel(target).locator(".diary-list button");
    assert.equal(await matches.count(), 1);
    await matches.click();
    assert.equal(await body(target).inputValue(), entry);
    target.once("dialog", (d) => d.accept());
    await press(target, "删除当天");
    await panel(target).getByText("已删除当天日记").waitFor();
    assert.equal(await body(target).inputValue(), "");
    await press(target, "后一天");
    assert.equal(await body(target).inputValue(), "三月第一天");
    await panel(target).locator(".diary-manage summary").click();
    const phrase = panel(target).getByLabel(/输入「删除日记本」/);
    await phrase.fill("删除");
    await press(target, "永久删除本机日记本");
    await panel(target).getByRole("alert").waitFor();
    assert.ok((await records(target)).diary);
    await phrase.fill("删除日记本");
    target.once("dialog", (d) => d.accept());
    await press(target, "永久删除本机日记本");
    await button(panel(target), "创建日记本").waitFor();
    assert.deepEqual(await records(target), blank);
    assert.deepEqual(errors, []);
    console.log(
      "PASS private diary: offline save, idle lock, failed password, refresh, pagehide draft, stale tab, isolated encrypted backup, restore, date search and delete",
    );
  } finally {
    await Promise.all([profile.close(), second.close()]);
  }
}
