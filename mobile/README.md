# 原生收件开发与验收

在仓库根目录先运行 `npm ci`。生成工程放在忽略的 gen 目录。请在干净的生成工程执行脚本，重新初始化后需重新执行。脚本只针对当前应用标识。

## Android

GitHub Actions 的 Verify mobile capture 成功后在 Artifacts 中保留 ARM64 调试 APK 七天，供验证使用。CI 调试签名可能随构建改变，不能保证覆盖升级，请使用测试设备和样例数据。

安装 Android SDK、NDK、JDK 与 Rust Android 目标，并配置 ANDROID_HOME、NDK_HOME、JAVA_HOME。

```sh
rustup target add aarch64-linux-android
npm run native -- android init --ci --skip-targets-install
node scripts/android.mjs
npm run native -- android build --debug --apk --target aarch64
```

从系统分享一段文字、链接或单张 JPEG、PNG、WebP 到时光屿，确认后在私有 files/incoming 写入，返回原应用。取消不留记录。文本最多 32000 个 UTF-16 代码单元。仅从 content URI 读取单张 4 MiB 以内图片，不申请相册权限。

## iPhone

macOS 需 Xcode、XcodeGen、Ruby、iOS Rust 工具链和开发团队。初始化后运行以下命令生成含 Share 扩展的工程。

```sh
npm run native -- ios init
ruby scripts/ios.rb
npm run native -- ios open
```

主程序与扩展都要选择同一开发团队，注册 com.zhanghahei.timeisle 和 com.zhanghahei.timeisle.Share，两个目标均授权 group.com.zhanghahei.timeisle。扩展读取单个分享项目，优先取图片，其次取网址或文本，不拼接多个附件。文本上限 32000 UTF-8 字节。图片转 JPEG，限制约 1600 万像素与 4 MiB，透明度和部分元数据可能丢失。CI 检查 Swift、Objective-C、工程生成与未签名模拟器扩展构建。完整宿主应用、签名及设备权限需要另验。

## P02 实机清单

1. 关闭主程序，离线分享网址和图片，下一次打开收件箱各有一条。打开详情，看原链接或图片。原文默认不转为待办、不联网抓取。
2. 让主程序退到后台，重复以上操作再回前台，确认收件成功。测试取消、超限图片、磁盘写满和重启。
3. 在队列文件落盘后、工作区写入后分别杀进程。重新打开，按文件 UUID 去重，SQLite 确认后才移除队列文件。同一内容主动分享两次仍算两项。
4. 目前图片随快照保存，大量图片会放大内存和导出体积。尚未提供多文件收件、附件独立存储或跨设备上传。
