import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readReport } from "../apps/client/src/reminderReport.ts";
import { observeConnectivity } from "../apps/client/src/connectivity.ts";

test("native route wins over stale online signals, reconnects once, unsubscribes", () => {
  const host = new EventTarget();
  host.navigator = { onLine: true };
  const requests = [];
  const bridge = (host.TimeIsleNetwork = {
    postMessage: (v) => requests.push(v),
  });
  const changes = [];
  const stop = observeConnectivity((online) => changes.push(online), host);
  bridge.onmessage({ data: "offline" });
  host.dispatchEvent(new Event("online"));
  host.dispatchEvent(new Event("focus"));
  bridge.onmessage({ data: "unknown" });
  bridge.onmessage({ data: "offline" });
  assert.deepEqual(changes, [true, false]);
  bridge.onmessage({ data: "online" });
  bridge.onmessage({ data: "online" });
  stop();
  host.dispatchEvent(new Event("focus"));
  assert.equal(bridge.onmessage, null);
  assert.deepEqual(requests, ["status", "status", "status"]);
  assert.deepEqual(changes, [true, false, true]);
});

test("browser without Android bridge tracks network after an offline launch", () => {
  const host = new EventTarget();
  host.navigator = { onLine: false };
  const changes = [];
  const stop = observeConnectivity((online) => changes.push(online), host);
  host.navigator.onLine = true;
  host.dispatchEvent(new Event("online"));
  host.navigator.onLine = false;
  host.dispatchEvent(new Event("offline"));
  stop();
  host.navigator.onLine = true;
  host.dispatchEvent(new Event("online"));
  assert.deepEqual(changes, [false, true, false]);
});

test("a browser online event wakes sync even when its old state was online", () => {
  const host = new EventTarget();
  host.navigator = { onLine: true };
  const changes = [];
  const stop = observeConnectivity((online) => changes.push(online), host);
  host.dispatchEvent(new Event("focus"));
  host.dispatchEvent(new Event("online"));
  stop();
  assert.deepEqual(changes, [true, true]);
});

test("Android generation adds optional exact alarm permission once, including existing receivers", (t) => {
  const root = mkdtempSync(join(tmpdir(), "timeisle-android-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tauri = join(root, "apps/client/src-tauri");
  const main = join(tauri, "gen/android/app/src/main");
  const java = join(main, "java/test/app");
  const manifest = join(main, "AndroidManifest.xml");
  mkdirSync(java, { recursive: true });
  mkdirSync(join(root, "mobile/android"), { recursive: true });
  for (const file of ["ShareActivity", "ShareBatch", "TimeIsleAlerts"])
    writeFileSync(join(root, "mobile/android", file + ".kt"), "");
  writeFileSync(join(tauri, "tauri.conf.json"), '{"identifier":"test.app"}');
  writeFileSync(
    join(java, "MainActivity.kt"),
    "class MainActivity : TauriActivity() {}",
  );
  const generate = () => {
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL("../scripts/android.mjs", import.meta.url))],
      { cwd: root },
    );
    return readFileSync(manifest, "utf8");
  };
  for (const previous of [
    "",
    '<receiver android:name="com.zhanghahei.timeisle.ReminderReceiver" android:exported="false" />',
  ]) {
    writeFileSync(
      manifest,
      "<manifest><application>" + previous + "</application></manifest>",
    );
    const result = generate();
    assert.equal(generate(), result);
    assert.equal(result.match(/ShareActivity"/g)?.length, 1);
    assert.equal(
      result.match(/android.intent.action.SEND_MULTIPLE"/g)?.length,
      1,
    );
    assert.match(result, /application\/pdf/);
    assert.match(
      result,
      /application\/vnd.openxmlformats-officedocument.wordprocessingml.document/,
    );
    assert.doesNotMatch(
      result,
      /READ_EXTERNAL_STORAGE|READ_MEDIA_|MANAGE_EXTERNAL_STORAGE/,
    );
    writeFileSync(
      manifest,
      result.replace(
        /<activity [\s\S]*?<\/activity>/,
        '<activity android:name="com.zhanghahei.timeisle.ShareActivity"><intent-filter/></activity>',
      ),
    );
    assert.equal(generate(), result);
    assert.equal(
      result.match(/android\.permission\.SCHEDULE_EXACT_ALARM"/g)?.length,
      1,
    );
    assert.equal(result.match(/ReminderReceiver"/g)?.length, 1);
    assert.match(result, /SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED/);
    assert.equal(
      result.match(/android\.permission\.RECEIVE_BOOT_COMPLETED"/g)?.length,
      1,
    );
    assert.equal(
      result.match(/android\.intent\.action\.BOOT_COMPLETED"/g)?.length,
      1,
    );
    writeFileSync(
      manifest,
      result.replace(
        '<action android:name="android.intent.action.BOOT_COMPLETED" />',
        "",
      ),
    );
    assert.match(generate(), /android\.intent\.action\.BOOT_COMPLETED/);
    assert.doesNotMatch(result, /USE_EXACT_ALARM/);
  }
});

test("Android 时间报告只接受完整时间对与通知类别状态，不接收待办内容", () => {
  const r = {
    type: "reminder",
    next: 0,
    due: 1798275180000,
    submitted: 1798275214921,
    channelBlocked: true,
    channelSettings: true,
  };
  const result = readReport(JSON.stringify({ ...r, title: "private" }));
  assert.deepEqual(result, {
    next: 0,
    due: r.due,
    submitted: r.submitted,
    channelBlocked: true,
    channelSettings: true,
  });
  assert.equal(Math.round((result.submitted - result.due) / 1000), 35);
  assert.equal(readReport("exact"), null);
  assert.ok(readReport(JSON.stringify({ ...r, due: 0, submitted: 0 })));
  for (const fields of [
    { type: "other" },
    { due: 0 },
    { next: -1 },
    { submitted: r.due - 1 },
    { channelBlocked: "true" },
    { submitted: 8.65e15 },
  ]) {
    assert.equal(readReport(JSON.stringify({ ...r, ...fields })), null);
  }
});
