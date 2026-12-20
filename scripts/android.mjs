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
