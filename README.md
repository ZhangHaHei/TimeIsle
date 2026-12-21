# 时光屿 · TimeIsle

把突然想到的一件事记下来，在有空时动手做，下次从上次停下的地方继续。

**V0.1 已提供 Windows 桌面体验版与 Web 原型。** 克隆仓库后，在项目根目录依次运行 `npm ci` 和 `npm run build`，再双击生成的 `TimeIsle.html` 即可离线体验。

![时光屿桌面端](docs/preview/1440.png)

[手机端](docs/preview/390.png) · [平板端](docs/preview/820.png) · [深色模式](docs/preview/dark-390.png)

## 三分钟体验

1. 在「此刻」点「记下此刻的想法」，输入“用 ESP32 做一个墨水屏天气站”，默认保存到收件箱。打开收件箱，点这条记录，选择「转为待办」，填写方向、任务池与时长并保存。原文保留在灵感中。
2. 在「项目」建立项目，点项目右侧加号加一项任务。也可以回到待办，把刚才的任务关联到该项目，选择今天作为计划日期。
3. 回到此刻，选 30 分钟、全部任务池、精力充沛，点「帮我选一件事」。换一个或开始专注。暂停后刷新，再从计时条返回。结束时填成果、下次行动，点「下次继续」。
4. 到「统计」选择今天，核对秒数和记录，再回首页续做。示例数据起始共 85 分钟，钢琴 18 分、Godot 37 分、读书 30 分。
5. 使用 Ctrl/⌘ K 搜索、Ctrl/⌘ Shift Space 应用内快记，顶栏切换深色。手机从「更多」进入完整导航。「设置」提供备份恢复、手动同步和确认重置。

## 安排行动

收件箱勾选后可批量归档、撤销或从已归档移回。打开一条灵感可多次转为待办，保留原文。待办支持子任务、优先级、计划日、截止日和应用内提醒。计划落后可在「待重排」查看，超过截止日进入「已逾期」。日历用绿、橙、蓝三种标记区分计划、截止和提醒。

选择每天、每周或每月并填写计划日，完成本期后生成下一期，跳过已错过的日期。月末自动适配短月。自由实践继续使用同一条待办。应用内提醒在前台触发，关闭时不发送系统通知，重开会显示尚未确认的提醒。

## 桌面快速记录

启动桌面版后按 Ctrl/⌘ + Shift + Space 快速记录。在「设置」可改为 Ctrl/⌘ + Alt + I，或关闭全局键。顶栏可隐藏到托盘，托盘菜单可新增待办、打开今天或返回专注。默认关闭即退出，开启「关闭窗口时在托盘继续运行」后可用托盘菜单退出。系统快捷键仅在进程运行时可用。

[移动分享构建与实机验收](mobile/README.md) · [平台验证范围](docs/17-跨平台能力矩阵.md)

在「设置 → 备份与恢复」导出和导入 JSON，可预览变更、合并或替换，再回退一次。支持原型快照与课余时光 V2。默认只保存在本机。需要跨设备使用时，可按[私人服务器设置](apps/server/README.md)配置独立设备令牌，再手动预览并确认同步。

## 实现状态

| 已实现的本地交互 | 对应正式能力仍需开发 |
|---|---|
| 自绘岛屿、三档响应布局、深浅色、收件、灵感、资料卡、基础 Markdown 编辑预览 | 文件上传、解析、完整富文本与双向链接 |
| 一次性与自由实践、计划日期、项目关联、日历、习惯勾选、方向与任务池 | 多池、子项看板、自定义周期、系统提醒和完整隐私管理 |
| 时长/精力/池筛选、按方向随机、计时、暂停、闪念、刷新、续做、滚动统计 | 区间拆分、补记纠错、后台实时同步。当前原型按开始日汇总 |
| 搜索和 AI 助手模板、JSON 备份、V2 迁移、手动同步 | 真实 AI、Hermes、附件分片同步和移动真机验收 |

桌面使用 SQLite，网页使用 IndexedDB。同一浏览器来源首次启动会读取旧版 timeisle-prototype-v1 并保留原始数据。应用与网页各有独立空间。多个窗口修改同一个版本时，冲突窗口会保留内存草稿并提示导出。更换文件路径、浏览器、启动方式或清除站点数据会影响可见性。导出的 JSON 含个人原文和图片，请妥善保存。重置会替换当前工作区，保留一份本机恢复点。PersonBlog 数据未自动导入。

## 开发与验证

使用 Node.js 24、npm 和本地 Chrome。运行位置为仓库根目录。

```sh
npm ci
npm run dev
```

```sh
npm test
npm run build
npm run smoke
node --import tsx tests/planning.mjs
```

- build 先做严格类型检查，构建 apps/client/dist，再生成可独立使用的 TimeIsle.html。
- test 校验筛选、方向抽取、计时、日历与种子数据。smoke 通过 Playwright Core 驱动本机 Chrome，可用 BROWSER_CHANNEL 选择已安装的其他兼容通道。截图写到 test-output。
- 通过 npm workspaces 管理 React 客户端。领域逻辑在 [model.ts](apps/client/src/model.ts)，入口在 [main.tsx](apps/client/src/main.tsx)，插画在 [Island.tsx](apps/client/src/Island.tsx)。

## 桌面开发与验证

从根目录运行。Windows 需要 MSVC、Windows SDK、WebView2 和 Rust stable。macOS 构建需要 Apple 工具链。

```sh
npm ci
npm run desktop:dev
```

退出开发窗口后可以构建内嵌前端的程序并验证。

```sh
npm run desktop:build
npm run test:native
npm run smoke:windows
```

默认 Windows 输出为 `apps/client/src-tauri/target/release/timeisle.exe`。自定义 CARGO_TARGET_DIR 时按对应目录查找。无需另启 Web 服务。桌面版数据库位于 `%APPDATA%\com.zhanghahei.timeisle\timeisle.sqlite3`。当前用一个有版本号的工作区快照实现断电重启验证，后续按领域拆表。首次启动带示例，重置会覆盖当前空间。

Windows 烟测构建独立的隐藏调试窗口，使用 com.zhanghahei.timeisle.smoketest 和临时本机调试端口。测试两次启动间的收件、暂停及结束。该测试会在测试空间留下样本。应用常规发布构建不使用此配置。CI 仅做编译和验证，不发布安装包。

## 工程文档

- [00-项目总览](docs/00-项目总览.md)
- [01-产品需求文档-PRD](docs/01-产品需求文档-PRD.md)
- [02-业务规则与状态机](docs/02-业务规则与状态机.md)
- [03-信息架构与用户流程](docs/03-信息架构与用户流程.md)
- [04-UI与UX设计规范](docs/04-UI与UX设计规范.md)
- [05-跨平台技术架构](docs/05-跨平台技术架构.md)
- [06-数据库设计](docs/06-数据库设计.md)
- [07-API接口设计](docs/07-API接口设计.md)
- [08-离线同步与冲突处理](docs/08-离线同步与冲突处理.md)
- [09-AI与个人知识库](docs/09-AI与个人知识库.md)
- [10-Hermes与MCP集成](docs/10-Hermes与MCP集成.md)
- [11-权限隐私与数据安全](docs/11-权限隐私与数据安全.md)
- [12-部署备份与恢复](docs/12-部署备份与恢复.md)
- [13-开发路线图](docs/13-开发路线图.md)
- [14-MVP开发任务清单](docs/14-MVP开发任务清单.md)
- [15-测试与验收标准](docs/15-测试与验收标准.md)
- [16-V2数据迁移方案](docs/16-V2数据迁移方案.md)
- [17-跨平台能力矩阵](docs/17-跨平台能力矩阵.md)
- [18-需求决策记录](docs/18-需求决策记录.md)

[开发看板](TASKS.md) · [版本目标](ROADMAP.md) · [变更记录](CHANGELOG.md) · [协作规范](AGENTS.md)
