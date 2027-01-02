# 私人同步服务 · 手动与前台自动同步

从 0.5.0 起，管理端可通过授权响应头 X-TimeIsle-Version 核对服务版本。0.5.1 只更新该版本标识，沿用 0.5.0 的同步和备份格式。升级前保留旧程序与数据库快照，同步更新备份校验工具，完成一次加密拉取和隔离恢复验证。

开发分支的扩展周期需要同时升级服务、校验备份的工具和客户端。请按 `X-TimeIsle-Plan-Extended` 判断服务能力，详见 [协议说明](../../docs/07-API接口设计.md)。保留当前版本号，不表示 0.5.1 已发布包支持新周期。

默认关闭。客户端在本机离线使用，首次配置需点「预览同步」和「确认同步」。服务端按空间保存工作区快照。适用于个人测试，未提供公网运维、防滥用、端到端加密或自动异地备份。请在可信的个人设备上使用。拥有设备令牌就能读写对应空间。

## 业务记录增量传输（开发分支）

服务器在授权响应中提供 X-TimeIsle-Records 等于 1 后，客户端可在已有版本上提交 records 等于 id-v1 的清单。items 和 logs 各自保持目标顺序。字符串引用该空间当前版本的同类行，完整对象是新增或改动后的整行，删除的行不再出现。其他工作区字段保持完整。清单和图片分片清单择小使用，不混用。原件传输和设备授权不变。

服务在写事务中先检查空间与版本，然后展开引用、校验整份工作区和写入上限，历史、备份和回执均为原有格式。初次提交、未声明支持或节省不了传输时使用已有方式。未改变离线冲突策略。

GET /api/v1/workspace 可用查询参数 `recordsFrom` 传入客户端在同一端点已确认的正整数版本号。查询参数不含空间名或记录内容。服务只从令牌所属空间读取对应历史。没有可用历史、未请求增量或节省不足时仍返回普通快照。增量响应含 `records=id-v1`、`baseRevision` 和 `sha256`，按当前顺序提供同类编号或记录对象。图片分片沿用 `parts=image-v1`，包含分片描述的行发送完整描述。

客户端在下载分片之前展开编号，核对空间、版本、唯一性和完整响应的摘要。摘要按展开后的 space、revision、data 和可选 parts 生成，对象键排序、数组保持顺序，紧凑 UTF-8 JSON，整值指标以整数编码。遇到引用错误、基准不同或数值编码差异等校验失败情况，会去掉版本提示再取一次普通快照。提交回执和历史版本不接受增量清单。用 `python -B apps/server/upgrade_smoke.py --record-delta` 在临时服务验证。

## 版本兼容与本地验收

0.5 增加 `Accept` 值 `application/vnd.timeisle.focus-v1+json` 和响应头 `X-TimeIsle-Focus: 1`。代理需保留此前各能力声明和新响应头。含 `timer.focus` 的当前版本、历史版本及覆盖请求对缺少该声明的客户端返回 426。普通正计时和已结束后的日志不依赖此声明。历史版本仍按各自内容校验。

上线前先保留可恢复的备份，同时更新服务、归档和恢复校验工具，再更新各端。回退前用新版结束限时会话、同步并导出。历史中若仍含新版字段，保留新版读取工具，旧环境从兼容快照另行恢复。构建客户端后运行 `python -B apps/server/upgrade_smoke.py --project-focus`，使用临时数据库验证项目移动和计时接续。

0.4 学习记录增加 `Accept` 值 `application/vnd.timeisle.study-v1+json` 和响应头 `X-TimeIsle-Study: 1`。代理需要同时保留下方已有声明。含 `position`、`study`、`studyMarks` 或 `readingCopies` 的版本拒绝未声明能力的客户端读取及覆盖，返回 426。正文副本保存在普通工作区快照内，与原件分开计量。先备份，升级服务、归档和异地备份验证工具，再更新各端。运行 `python -B apps/server/upgrade_smoke.py --study` 在本地验收。

0.3 开发分支在 `Accept` 中追加 `application/vnd.timeisle.plan-v1+json`，服务器响应 `X-TimeIsle-Planning: 1`。代理应保留这两项。含高级周期、跳过、仅本次改期、推迟提醒或习惯目标的版本拒绝旧端读写，返回 426。先备份，再一起更新 `workspace.py`、`image_parts.py`、依赖相同数据校验的备份工具和所有客户端。隔离验证可在项目根目录构建后运行 `python -B apps/server/upgrade_smoke.py --recurring`。

工作区请求成功时返回 `X-TimeIsle-Schema: 2`，反向代理需要保留此响应头。未声明版本时新版客户端只允许上传旧字段。新服务仍接收旧格式。先备份工作区和设备注册库，再升级服务。已使用扩展字段的空间请同步更新客户端。

- `GET /api/v1/workspace/history` 仅返回本空间的版本号、保存时间（Unix 毫秒）和快照字节数。连续重复提交相同数据不会新增版本。
- `GET /api/v1/workspace/history/{number}` 只读取当前空间指定版本，过期或不存在返回 404。历史列表和快照使用工作区相同的身份验证。
- 旧库首次启动时自动新增 version_times 表，保留原 versions 表和原数据。旧版本时间为空。恢复在客户端执行，后续上传仍需单独预览、确认和版本校验。版本与工作区共用同一数据库，需另行备份。

完成依赖安装和 `npm run build` 后，在仓库根目录运行 `python -B apps/server/upgrade_smoke.py`。使用临时数据库、回环地址和两个 Chrome 独立上下文，关闭时释放临时服务。

同源部署的网页可以从 `/#devices` 管理配对。管理员使用该空间的原始设备令牌，扫码加入的设备仅可同步。请保留 `/api/` 的同源代理，不要将管理员令牌写入网页、链接或发布包。

## HTTPS 反向代理

使用路径白名单时，除已有的设备接口、工作区和 revision，还需允许 `GET /api/v1/workspace/history`、`GET /api/v1/workspace/history/{number}` 和 `POST /api/v1/workspace/parts`。保留 Authorization、Accept 和 OPTIONS 预检，首页每次重新验证。上线前备份程序、工作区、设备授权库和代理配置。升级后以隔离工作区验收，确认匿名工作区请求返回 401。

## 小文件附件与图片传输

升级前备份数据库、设备授权库和现有程序。一起更新服务端、服务端归档和校验程序、Windows 定时拉取工具和所有客户端。部署文件须包含 `workspace.py`、`image_parts.py`、`originals.py` 及既有依赖。先在隔离空间测试附件上传、下载、历史读取、归档和恢复，确认后再向日常空间写入独立原件。代理需保留请求头 `Accept`、响应头 `X-TimeIsle-Files: 1` 和 `X-TimeIsle-Originals: 1`。不要记录请求体或令牌。

- `files` 每条 1–8 项，无附件时省略。旧版的 `name`、`body` 仍可读取，单件 4 MiB，原文占用快照。新版原件以 `name`、`size`、`sha256` 引用，单件最多 64 MiB。每空间当前快照按内容去重后最多 128 MiB、8192 个独立原件。检查文件名、长度、摘要、文件头与文本编码。签名检查无法保证文档安全，请仅打开可信来源的附件。
- 新客户端同时声明 `application/vnd.timeisle.file-parts-v1+json` 与 `application/vnd.timeisle.originals-v1+json`。缺少原件支持时，读写含新引用的版本返回 426。新版客户端在能力不足的服务上会阻止上传。无附件的工作区可继续使用旧协议。
- 服务启动时自动增加 `incoming_parts`、`originals` 和 `version_originals` 表。原件按空间隔离，只有已提交版本可取回。最近十版共享原件，最后一个历史引用过期后回收。配图和笔记内嵌图片仍保存在快照。默认快照和单次工作区请求上限 32 MiB，超过 2048 个图片或内嵌附件分片时用原格式传输。
- `POST /api/v1/workspace/parts` 每片最多 256 KiB 编码字符，每批上传最多三片。独立原件按 768 KiB 原始字节分段下载。暂存按空间限制为 12288 片、224 MiB，过期时间为 24 小时。原件取回后校验完整性。仅上传的暂存分片不进备份。
- 服务在提交后计算所有空间的保留快照与原件总量，超过 480 MiB 时回滚本次写入并返回 413，以便给 512 MiB 异地备份上限预留空间。实际归档还包括索引和表结构，仍应监测成品大小和磁盘余量。复制、移除暂存和重建 SQLite 副本需要额外空间。服务端归档保留全部已提交的历史原件。
- 回退前用新版客户端导出完整 JSON、原件和未同步数据，核对备份可还原。移除当前版本的新引用并同步后方可切回支持剩余字段的客户端。只要历史或备份仍有新引用，保留兼容的服务和恢复程序。
- 本机验收先运行 `npm run build`，再分别执行 `python -B apps/server/upgrade_smoke.py` 的 `--images`、`--files` 和 `--originals` 测试。

## 在本机启动

从仓库根目录运行，使用 Python 3.11。先用密码管理器生成两串独立随机令牌，每串至少 32 个 ASCII 字符，不含空格。以下 PowerShell 示例从隐藏输入读取令牌，不要把实际值写入脚本、仓库或日志。

~~~powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r apps/server/requirements.txt
npm ci
npm run build
$env:TIMEISLE_DB = Join-Path $env:LOCALAPPDATA 'TimeIsleServer\workspace.sqlite'
$env:TIMEISLE_SERVE_WEB = '1'
$env:TIMEISLE_DEVICES = @{ personal = @((Read-Host '桌面令牌' -MaskInput), (Read-Host '第二设备令牌' -MaskInput)) } | ConvertTo-Json -Compress
try {
    .\.venv\Scripts\python.exe -m uvicorn workspace:factory --factory --app-dir apps/server --host 127.0.0.1 --port 8765
} finally {
    Remove-Item Env:TIMEISLE_DEVICES
}
~~~

请用 PowerShell 7。浏览器打开 http://127.0.0.1:8765，客户端设置中填同一地址及各自的令牌。只需要 API 时可省略 npm 命令和 TIMEISLE_SERVE_WEB。单文件网页的来源可能为 null，请用服务自带网页测试同步。上面命令只监听本机，手机上的 127.0.0.1 指向手机自己。

## Docker Compose

也可以在仓库根目录使用 Docker Compose。沿用上面的 TIMEISLE_DEVICES 环境变量，执行 docker compose up -d --build --wait。网页和 API 共用本机 8765 端口，数据保存在命名卷 workspace。服务只绑定主机回环地址。命令 docker compose down 停止服务并保留该卷。请限制对 Docker 守护进程、环境变量及配置输出的访问。变更令牌后使用 docker compose up -d --force-recreate --wait。

## 数据库备份

在 Python 环境执行 python apps/server/copy_workspace.py 原库路径 新备份路径。容器环境例如以下命令，每次请更换文件名。

~~~sh
docker compose exec -T timeisle python apps/server/copy_workspace.py /data/workspace.sqlite /data/backup-001.sqlite
docker compose cp timeisle:/data/backup-001.sqlite ./backup-001.sqlite
~~~

将备份转存到独立的受保护目录。备份包含所有账号的原文与图片，没有加密。复制命令使用 SQLite 在线备份，做完整性和基本字段检查，目的目录要存在且支持硬链接。不会覆盖已有文件。恢复时将备份作为源，复制到全新路径，另起隔离实例核对内容、计时与版本，停写后才切换。设备配置另存。异地存储与定时执行需单独配置。

## 第二台设备

在自有主机上配置同样的环境变量，使用可由设备访问的 HTTPS 根地址。以反向代理转发到回环服务，限制请求体并关闭带令牌的请求头日志。数据库和凭据只允许服务账号访问。网页可与 API 同源，跨源时 TIMEISLE_ORIGINS 用逗号列出完整来源，保留所需的 Tauri 来源。客户端拒绝非本机明文 HTTP、含口令的 URL 和重定向。

TIMEISLE_DEVICES 的结构为 JSON 对象，键为稳定空间名，值为该空间各设备令牌的数组。设备撤销时移除该令牌并重启所有实例。不同空间用独立本机用户或浏览器配置，服务器撤销不会远程清除已下载的数据。服务端按工作区保留最近十版完整快照，持有效设备令牌可浏览对应空间的历史。停服后备份数据库与配置，并分开保管。回退数据库时使用新空间或新地址，避免旧设备沿用过时基线。

首次将已有内容的设备同步到空空间，再在空白设备选择「采用服务器版本」。两端有独立内容时选合并并核对变更，相同标题和不同 ID 会同时保留。预览只读取，确认才写入，手动模式下令牌只留在当前设置页。跨端计时请先确认接收端已看到同一计时。未联网的两台设备独立开始计时仍可能重叠。

客户端首次确认后默认在本机保存同步登录，在应用运行期间自动提交已保存的修改，重启后恢复。共用设备在预览时取消勾选即可只同步一次。出现同一条内容的冲突时，重新预览并逐项选择。服务升级后再更新客户端，旧服务缺少版本查询接口。

## 新设备配对与撤销

1. 在原设备填入服务器 HTTPS 根地址和原始设备令牌。管理配对不要求先同步工作区。点击「生成配对二维码」。反向代理需开放 POST、OPTIONS 到 /api/v1/devices/ 下的配对接口，限制请求大小和频率。请勿记录请求体和认证头。
2. 在手机应用中选择「扫码加入」，可拍照、选图或粘贴配对链接。用系统相机打开链接时，登录的是网页。请确认服务器地址与原设备一致。点击「获取确认码」，在原设备输入手机显示的六位数字后授权。邀请三分钟有效，只允许一台设备认领。重新生成会替换同一原始令牌的上一份邀请。
3. 新设备预览内容并确认同步。刚初始化且未编辑的工作区默认采用服务器版本，其他情况默认合并。确认后默认启用自动同步并记住设备，保留手动模式供选择。
4. 在原设备点「管理配对设备 → 撤销授权」。已配对设备不能继续签发邀请。撤销会阻止后续服务请求，本地已有副本仍在。仅在本机退出可点「停止同步并忘记此设备」。丢失原设备时，移除相应的原始令牌并重启服务。该令牌签发的配对也会停用，不要再启用旧令牌。

选择记住后，应用通过 Web Crypto 生成不可导出的密钥，按服务器和空间绑定加密凭据，保存于独立的 IndexedDB。密钥与密文在同一浏览器或 WebView 配置中，不能防范同源恶意脚本或已解锁设备被他人操作。清除站点数据可能使登录丢失。存储失败时仍可以只用本次同步。

服务端使用工作区数据库同目录下的同名 .devices.sqlite 文件，权限应与工作区一致。该库保存设备标识、名称、授权时间、令牌摘要和临时邀请状态。工作区备份不含设备授权，恢复工作区时不会恢复旧授权。迁移服务器时若不保留设备库，需重新配对。新服务需要一并部署 pairing.py。回退前停用配对路由并保留两份数据库与原配置。

## Linux 单机常驻

使用 [systemd 模板](systemd)，将 Python 环境准备在 /opt/timeisle/py311，安装 requirements.txt。将 apps/server 与构建后的 apps/client/dist 放在 /opt/timeisle/app 下并允许服务用户读取。创建仅 root 可访问的 /etc/timeisle 和 /var/backups/timeisle 两个目录。将 TIMEISLE_DEVICES 放在权限 0600 的 /etc/timeisle/devices.env 中，JSON 整体用单引号括起，每台设备独立随机令牌。不要将文件提交到仓库。

把模板中的三个单元文件装到 /etc/systemd/system 后执行 systemctl daemon-reload 和 systemctl enable --now timeisle.service timeisle-backup.timer。服务只监听 127.0.0.1:8765。用 ssh -N -L 127.0.0.1:18765:127.0.0.1:8765 用户@服务器 建立隧道，客户端填 http://127.0.0.1:18765。两台设备尽量用相同的固定本机端口，改变地址会触发重新绑定保护。

每天服务器本地时间 03:15 执行在线备份，源文件为 /var/lib/timeisle/workspace.sqlite。归档后自动在临时目录恢复副本，核对记录、版本时间与数据模型。手动演练可在服务目录运行 `python -B verify_backup.py <备份路径>`，只输出已核验的版本数。校验成功后仅轮换 /var/backups/timeisle 中由计划任务按时间命名的最近 14 份。首次可运行 systemctl start timeisle-backup.service，检查 systemctl status timeisle-backup.service。对照前文恢复至独立目录。备份仍在同一台机器，设备配置需另存。

### 管理中心与校验报告

管理员向 `/api/v1/devices/list` 提交 `{"overview":"1"}` 可获取本空间最新版本汇总及服务器整库校验摘要。旧请求格式不变。设备最近请求按秒记录，15 秒内合并，撤销时清理。版本写入时间为毫秒。读取概览不写工作区版本。

已批准的扫码设备可携带自己的配对凭证向 `POST /api/v1/devices/status` 报告 `{"state":"pending","pending":2}`。仅接受 `synced`、`pending`、`retry` 或 `paused` 和非负整数待传数。已同步要求零项，待同步至少一项。不能指定设备、工作区、时间或附带其他信息。原始管理凭证无法代替配对设备写入。反向代理如按路径放行，需同时允许该接口和预检。

注册库启动时增加 `device_sync` 表和撤销清理触发器，每台设备只存一条，撤销时清除。该写入不影响工作区版本和最近请求时间。只有管理员查询列表并请求概览时才包含各设备的 `sync`，其中 `receivedAt` 是服务器 Unix 秒数，距查询时间满 300 秒或时间倒退时 `stale` 为真。尚无上报时返回 null，旧服务可缺省此字段。确认同步的前台客户端在状态变化时发送，状态相同且继续成功核对时最多每两分钟发送一次。报告失败不阻断工作区同步，过期报告不能判断设备当前是否在线。升级前按原流程备份注册库与工作区。

升级时同时安装两个 service 文件，重载单元并重启 timeisle，手动启动一次 timeisle-backup.service。备份服务独占写入 `/var/lib/timeisle-backup-status/last.json`，应用通过 `TIMEISLE_BACKUP_REPORT` 只读获取校验结果和完成时间。无需开放备份目录。未配置、报告损坏或时间异常时不展示成功状态，超过 36 小时提示检查。回退时还原网页入口、服务脚本及两个单元，重载并重启。旧版可忽略设备库中的 activity 表和独立状态文件。

### 标签兼容

工作区接口继续使用版本 2，可选的条目字段 `tags` 由响应头 `X-TimeIsle-Tags: 1` 声明。反向代理需透传该响应头。先更新 workspace.py 并重启服务，再发布网页。旧服务未声明支持时，新版客户端会拦截含标签的上传。已写入标签后，回退网页时仍须保留新版服务和备份校验代码。用 `python -B apps/server/upgrade_smoke.py --search` 验证双端搜索和同步。

## 复测

在构建网页并安装 Python 依赖后运行 python -B apps/server/browser_smoke.py。使用临时回环端口、随机测试令牌和独立浏览器。Windows 开发机先执行 npm run smoke:windows，再设置 TEST_WINDOWS=1 可追加 WebView2 联测，仅重置隔离测试标识的样例数据。

## TASK-004 · 双客户端离线同步试验

独立测试样本。测试在本机随机回环端口启动单空间 FastAPI，建两份设备 SQLite 和一份服务端 SQLite，结束后释放临时目录。只使用生成的练习文本，不读应用数据库，不向外部地址发送记录。没有身份认证、鉴权、加密传输、限流或生产部署入口，请勿接入个人数据或暴露到局域网。

用 Python 3.11 虚拟环境在仓库根目录运行以下命令。

```sh
python -m pip install -r apps/server/requirements.txt
python -B -m unittest discover -s apps/server -v
```

| 用例 | 验证要点 |
|---|---|
| S01 | 两个独立待发队列离线积累 10 和 5 条。模拟丢失响应，重建手机客户端并重发，再逐页拉取，双方均 15 条 |
| S02 | 不同字段合并，同段与删改冲突保存基线、当前值和提交副本。用小窗口模拟游标失效，恢复快照时仍可提交本地草稿 |
| S03 | 相对开始时间 0、1200、1800、3600 秒，两个并发 HTTP 结束请求只有一个推进版本，最终投入 3000 秒 |
| S03 补充 | 离线补记落在暂停间隔可以入账，覆盖有效区间则保留候选。重用操作编号篡改请求返回 409，反向时间不推进状态 |

## 试验边界

- 每条变更与回执同事务，单空间串行提交。增量游标和副本同事务。完整批次如中途失败，可逐条用原操作编号重试。线上需引入用户边界和实际的版本清理策略。
- 计时事件用单调递增的测试秒数。逻辑会话终态用来计算唯一投入，历史版本不参与累加。正式 API 还需带偏移的时间戳、时间校准、冲突解决界面和统计表写入。此处按字段比对，未做正文段落三方合并。
- Windows 本机一次小样本测量（Python 3.11，排除服务启动）中，S01 约 175 ms、S02 约 205 ms、S03 并发结束约 122 ms。两份设备数据库各 20 KiB，服务端分别 32、36、24 KiB。数值仅用于复测参照，未测公网延迟、移动设备或负载上限。
- 试验保留完整事件与冲突副本，需要控制日志增长。还需用同样用例实测 PowerSync 等候选再定型。业务应用保持本地独立，删除试验代码对正式数据库没有影响。
