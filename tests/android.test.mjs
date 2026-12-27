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
import { saveAndroid, SaveError } from "../apps/client/src/downloadFile.ts";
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
  for (const file of [
    "ShareActivity",
    "ShareBatch",
    "TimeIsleAlerts",
    "TimeIsleFiles",
  ])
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

test("Android 另存附件等用户选址，再依次写入并等待最终确认", async () => {
  const bytes = Buffer.alloc(455001);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const parts = [];
  let position = 0;
  let opened;
  const bridge = {
    onmessage: null,
    postMessage(raw) {
      const cmd = JSON.parse(raw);
      const ok = () =>
        bridge.onmessage({
          data: JSON.stringify({ status: "ok", id: cmd.id, offset: position }),
        });
      if (cmd.action === "choose") {
        assert.equal(cmd.name, "附件.pdf");
        assert.equal(cmd.size, bytes.length);
        assert.ok(!cmd.bytes);
        bridge.onmessage({
          data: JSON.stringify({ id: "old", status: "cancel" }),
        });
        opened = ok;
      } else {
        assert.equal(cmd.action, "write");
        assert.equal(cmd.offset, position);
        const part = Buffer.from(cmd.bytes, "base64");
        assert.ok(part.length <= 192 * 1024);
        position += part.length;
        parts.push(part);
        queueMicrotask(ok);
      }
    },
  };
  const blob = new Blob([bytes]);
  const writing = saveAndroid(bridge, "附件.pdf", blob);
  await assert.rejects(saveAndroid(bridge, "附件.pdf", blob), /上一份/);
  assert.equal(position, 0);
  opened();
  assert.equal(await writing, "saved");
  assert.equal(parts.length, 3);
  assert.deepEqual(Buffer.concat(parts), bytes);
  assert.equal(bridge.onmessage, null);
});

test("Android 取消选址不发文件内容，写入失败或返回错误偏移可重新另存", async () => {
  for (const mode of ["cancel", "error", "wrong", "throw"]) {
    const actions = [];
    const bridge = {
      onmessage: null,
      postMessage(raw) {
        const cmd = JSON.parse(raw);
        actions.push(cmd.action);
        if (cmd.action === "abort") return;
        const choosing = cmd.action === "choose";
        if (mode === "throw" && !choosing) throw Error("disconnected");
        const status =
          choosing && mode === "cancel"
            ? "cancel"
            : !choosing && mode === "error"
              ? "error"
              : "ok";
        bridge.onmessage({
          data: JSON.stringify({
            id: cmd.id,
            status,
            offset: choosing ? 0 : 100,
          }),
        });
      },
    };
    const result = saveAndroid(bridge, "图纸.txt", new Blob(["test"]));
    if (mode === "cancel") {
      assert.equal(await result, "cancel");
      assert.deepEqual(actions, ["choose"]);
    } else {
      await assert.rejects(result, SaveError);
      assert.deepEqual(actions, ["choose", "write", "abort"]);
    }
    assert.equal(bridge.onmessage, null);
  }
});
