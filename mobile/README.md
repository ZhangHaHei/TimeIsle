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

在系统分享页选择时光屿，勾选要保留的文件，可补充或修改文字，确认后返回来源应用。一次分享最多 8 个文件，支持 PDF、DOCX、XLSX、PPTX、UTF-8 TXT 与 Markdown、JPEG、PNG、WebP。单件 64 MiB，去重后合计 128 MiB。文本最多 32000 个 UTF-16 代码单元。支持 SEND、SEND_MULTIPLE 和 ClipData。仅打开 content URI，不请求相册或全盘访问权限。来源应用必须提供可用的读取权限。

在临时授权有效时复制原件并校验文件名、格式、大小和摘要，读取异常会显示失败项，可取消勾选后重试。每次确认写进应用私有 files/incoming 目录，整批准备好后才发布为独立的 UUID.share 文件夹。主应用忽略未完成的 .tmp，下次分享时清理 24 小时以前的临时目录。旧版 UUID.json 仍可收件。

回到主应用后，原件随收件箱条目在同一 SQLite 事务中提交。原件留在本机，已开启自动同步时按常规流程上传。未完成收件的批次不进入导出备份。空间不足可整理后重试，也可以确认放弃该批。升级或切回旧版本前先处理未收件的批次。

有 JDK 和 Kotlin 编译器时，可从仓库根目录用合成数据单独验证文件处理逻辑。

```sh
kotlinc mobile/android/ShareBatch.kt tests/ShareBatchTest.kt -include-runtime -d test-output/share-fixture.jar
java -jar test-output/share-fixture.jar
```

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
4. 旧版图片分享和 iPhone 扩展仍按单张配图验证。Android 新分享的图片按独立附件验证。

### P02a / S04e · Android 多文件与另存验收

使用独立的 TimeIsle Share Test 和测试文件，不使用个人工作区。Android 17 已测范围见[验收记录](../docs/15-测试与验收标准.md)。相册、微信、旋转与真实空间耗尽另测。

1. 从文件管理器、相册和微信分别尝试单文件、同类多文件、混合文件。记录来源应用是否在分享菜单中列出测试包，以及是否授予读取权限。来源不支持的场景单独标明。
2. 主应用关闭、离线时分享 PDF 和两张图片，取消勾选一张，添加说明，点保存。返回来源应用，关闭来源再启动时光屿。收件箱只有一条，原文件名、说明和两个原件可核对。将它转成待办后从来源打开文件。
3. 应用在后台时再分享。切回前台、旋转屏幕、杀进程后重开，已确认批次只交付一次。主动再次分享同样内容应产生第二条。拒绝读取、撤销授权、取消和超限时不能产生半条收件。
4. 验证大文件的内存占用、空间不足后的重试和确认放弃。联网后在支持新原件的隔离服务验证网页自动收到资料、原件摘要及备份恢复。不要把未升级的日常空间当作测试环境。
5. S04d · 打开「设置 → 附件、图片与存储」。离线筛选本次分享的 PDF，核验原件。先取消排序，再调整并保存。重启后按来源内顺序检查，恢复联网并同步后在网页核对顺序和文件内容。
6. 从待办的来源下载合成 PDF，取消系统「另存为」后应仍可重试。选择一个空闲文件名保存，检查系统文件管理器中生成的文件与原件摘要一致。再从附件中心另存 33 MiB 合成文件和网页同步来的 Markdown。记录选址、实际大小与内容核对结果，不能只以 WebView 下载事件判定成功。
7. I01a、S04f · 在独立测试版收件箱混合粘贴文字、网址和重复项，确认预览、编辑、勾选及撤销。第一次同步前打开「按需下载新附件」。从网页上传合成 PDF，手机应显示「未下载」。联网取回后断网重启并核对文件。断网释放应保留本机副本，联网确认释放后网页仍能下载。关闭按需下载，检查再次同步是否补齐文件。
8. S04g · 真机分别取消和重试另存完整 JSON、含图 Markdown 笔记和内嵌原图。到系统文件管理器检查实际文件。JSON 在空白隔离工作区导入并核验独立原件，Markdown 与原图逐个对照源文件。另测超过 64 MiB 的完整备份、空间不足和写入时退出。电脑模拟接口的结果单独登记。
