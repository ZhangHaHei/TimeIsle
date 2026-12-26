import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
const root = "apps/client/src-tauri/gen/android/app/src/main";
const dir = root + "/java/com/zhanghahei/timeisle";
const path = root + "/AndroidManifest.xml";
const manifest = readFileSync(path, "utf8");
const activity = "com.zhanghahei.timeisle.ShareActivity";
if (!manifest.includes("</application>"))
  throw Error("未找到 Android application");
if (!manifest.includes(activity))
  writeFileSync(
    path,
    manifest.replace(
      "</application>",
      `
    <activity android:name="${activity}" android:exported="true"
              android:excludeFromRecents="true" android:taskAffinity=""
              android:configChanges="orientation|screenSize|keyboardHidden"
              android:theme="@android:style/Theme.Material.Light.Dialog.NoActionBar">
      <intent-filter>
        <action android:name="android.intent.action.SEND"/>
        <category android:name="android.intent.category.DEFAULT"/>
        <data android:mimeType="text/plain"/>
        <data android:mimeType="image/*"/>
      </intent-filter>
    </activity>
  </application>`,
    ),
  );
mkdirSync(dir, { recursive: true });
copyFileSync("mobile/android/ShareActivity.kt", dir + "/ShareActivity.kt");

copyFileSync("mobile/android/TimeIsleAlerts.kt", dir + "/TimeIsleAlerts.kt");
let current = readFileSync(path, "utf8");
for (const permission of [
  "ACCESS_NETWORK_STATE",
  "POST_NOTIFICATIONS",
  "RECEIVE_BOOT_COMPLETED",
  "SCHEDULE_EXACT_ALARM",
]) {
  const name = "android.permission." + permission;
  if (!current.includes(name))
    current = current.replace(
      "<application",
      '<uses-permission android:name="' + name + '" />\n    <application',
    );
}
const receiver = "com.zhanghahei.timeisle.ReminderReceiver";
const declaration =
  '<receiver android:name="' + receiver + '" android:exported="false">';
const tag = declaration.replace(">", " />");
if (!current.includes(receiver))
  current = current.replace("</application>", tag + "\n    </application>");
// Upgrade previously generated projects as well as fresh ones.
current = current.replace(
  tag,
  declaration +
    '\n      <intent-filter>\n        <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />\n      </intent-filter>\n    </receiver>',
);
const exactAction =
  '<action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />';
const bootAction =
  '<action android:name="android.intent.action.BOOT_COMPLETED" />';
if (!current.includes(bootAction))
  current = current.replace(
    exactAction,
    exactAction + "\n        " + bootAction,
  );
writeFileSync(path, current);
const { identifier } = JSON.parse(
  readFileSync("apps/client/src-tauri/tauri.conf.json", "utf8"),
);
const main =
  root + "/java/" + identifier.replaceAll(".", "/") + "/MainActivity.kt";
const entry = readFileSync(main, "utf8");
if (!entry.includes("TimeIsleAlerts.attach")) {
  const marker = "class MainActivity : TauriActivity() {";
  if (!entry.includes(marker)) throw Error("无法接入 Android 提醒");
  writeFileSync(
    main,
    entry.replace(
      marker,
      marker +
        "\n  override fun onWebViewCreate(webView: android.webkit.WebView) {\n    super.onWebViewCreate(webView)\n    com.zhanghahei.timeisle.TimeIsleAlerts.attach(this, webView)\n  }",
    ),
  );
}
