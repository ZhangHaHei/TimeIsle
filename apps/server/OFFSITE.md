# 工作区异地副本与恢复演练

这套工具在接收端运行。服务器继续用 `archive_workspace.py` 生成已校验的每日快照，无需修改公网服务、设备注册或同步接口。接收端使用 SSH 读取最新一份归档，不读取活动数据库。单机本地测试只能证明流程可用，必须将密文实际存到另一台机器才有异地副本。

## 范围与准备

使用独立附件前同步升级服务器归档与 Windows 接收端校验程序，确保新版 `originals.py` 随 `workspace.py` 和 `image_parts.py` 一起安装。校验程序按工作区和版本核对每一条引用、文件类型、大小与摘要。损坏、缺失或未被引用的原件会使校验失败。升级后先在空目录演练恢复并核对旧版本附件。

- 归档包含全部工作区、保留的历史版本、图片和独立附件原件。它不含设备授权库、原始令牌、代理配置、应用程序、尚未同步的条目或本机回收站。恢复后另行配置空间与设备。
- 接收端使用带 `sqlite3.Connection.deserialize` 的 Python 3.11 或更高版本，安装 `apps/server/requirements.txt` 和接收端专用的 `cryptography`。服务进程无需安装加密依赖。
- 使用受信任的 SSH 主机配置和已核对的主机密钥。专用账户需能列出并读取 `/var/backups/timeisle`，远端使用 Linux 的 `stat`、`cat` 及 POSIX shell。任务以非交互模式运行，不会自动接受新主机密钥。
- 建立只允许备份用户访问、支持硬链接的专用目录。每个目录只放同一服务器、同一密钥的副本，不要同时运行多个拉取任务。
- 从独立密钥保管工具取得 32 个随机原始字节，与密文分开留存可恢复的副本。更换密钥请改用新目录。密钥通过二进制标准输入传递，写入后关闭管道。不要附加换行、传递文本编码、写入命令行或日志。

## 调用与检查

下面的 Python 函数适用于外层计划任务已在内存中取得密钥的情况。工作目录为项目根目录。示例中的 `backup-host` 是 SSH 主机别名。

```python
import subprocess
import sys

def run_backup(key: bytes, *args: str):
    return subprocess.run(
        [sys.executable, "-B", "apps/server/offsite_backup.py", *args],
        input=key, check=True, timeout=900,
    )

run_backup(key, "pull", "--host", "backup-host", "--folder", "vault", "--keep", "14")
```

`pull` 按 UTC 文件名选取最新的 `daily-*.sqlite`。默认拒绝超过 36 小时、超前超过 5 分钟、版本数为零或超过 512 MiB 的快照。可用 `--max-age-hours` 调整时效限制。前台拉取和计划任务应分时运行。每天同名归档重复拉取时只校验，不重复占用保留名额。

1. SSH 输出直接流式加密到临时密文，使用 AES-256-GCM 和每份独立的随机数。文件名参与认证，迁移时保留原始文件名。
2. 传输长度、进程退出状态、密文回读认证、内存 SQLite 完整性与每个历史版本的数据模型全部检查通过后，才将副本发布到目标目录。普通拉取与校验不会主动写入明文数据库。校验需在内存保存完整副本，预留数倍于归档大小的可用内存。
3. 默认保留 14 份。旧密钥不匹配、上一份密文损坏、归档过期或比已有副本更旧时会停止。保留原目录排查，必要时另建目录重新拉取。
4. 任务返回非零时应告警。标准输出与目录中的 `status.json` 记录成功状态和校验时间，成功时包含归档文件名与版本数。若程序未启动或状态文件无法更新，请根据任务退出状态和上次成功时间判定。还需检查最新文件名的 UTC 时间，校验时间与服务器快照时间可能不同。

## 恢复到隔离目录

从成功报告取得文件名，先校验，再恢复到专用目录内全新的文件名。恢复会生成明文数据库，请限制该目录访问权限。

```python
from pathlib import Path
import json

archive = Path("vault") / json.loads(Path("vault/status.json").read_text())["archive"]
run_backup(key, "verify", "--archive", str(archive))
run_backup(key, "restore", "--archive", str(archive), "--dest", "isolated/restored.sqlite")
```

已有目标、遗留的 WAL、共享内存或回滚日志都会阻止恢复。恢复后可执行 `python -B apps/server/verify_backup.py isolated/restored.sqlite` 再核对版本。恢复演练应另起隔离实例，检查历史、图片与计时，确保没有连接真实设备。整机切换前还需单独准备服务程序、设备配置、访问权限及回退方案。

## 验收

执行 `python -B apps/server/test_offsite_backup.py -v`。用临时库演练每日归档、加密、独立恢复、重复拉取、轮换和失败保护。缺少接收端依赖时跳过本组测试，缺少 `sh` 时跳过远程命令的本地模拟。测试不连接线上。

## Windows 登录账户自动拉取

在已能无交互 SSH 登录的个人 Windows 账户下运行，先安装接收端依赖和 pywin32。执行 `./scripts/install-windows-backup.ps1 -Server 用户名@服务器 -Python python.exe的完整路径`。首次成功拉取后创建 `TimeIsle-EncryptedBackup`，使用当前账户和 pythonw.exe，登录时与每天 04:15 运行，错过后补跑。失败后每 30 分钟重试，最多三次。使用服务器归档时间之后的本地时刻，电脑长期离线或一直未登录会中断拉取。单次拉取只取最新一份。

备份目录为个人文件夹下的 TimeIsleBackups，包含 runner 运行副本、最多 14 份 .tib、状态文件 status.json 和当前 Windows 用户保护的 key.dpapi。运行副本独立于开发目录，升级快照模型时同步维护。不要重置密钥或删除账户。仅复制密文和 key.dpapi 到新电脑不保证能恢复，需在原用户仍可用时规划迁移。本方案覆盖服务器丢失、电脑与原 Windows 账户仍可用的场景。不会向外部发送通知，可核对状态文件更新时间及任务退出码。

在 PowerShell 中可验证最近一份，或显式恢复到新的文件。恢复结果是明文，须选择私有位置。

```powershell
$root = Join-Path $env:USERPROFILE 'TimeIsleBackups'
Get-ScheduledTaskInfo -TaskName TimeIsle-EncryptedBackup
Get-Content "$root/status.json"
$file = (Get-ChildItem $root -Filter '*.tib' | Sort-Object Name | Select-Object -Last 1).FullName
python -E -s -B "$root/runner/windows_backup.py" verify --archive $file
# 需要离线恢复时再运行下一行
# python -E -s -B "$root/runner/windows_backup.py" restore --archive $file --dest "$root/restored.sqlite"
```

停止定时拉取可用 `Disable-ScheduledTask -TaskName TimeIsle-EncryptedBackup`。保留现有目录与原账户，仍可离线回读。

## 独立离线恢复包

用于原 Windows 账户或电脑丢失后读取 **另行保留的服务器归档**。需要同时拥有一个匹配的 `.tib` 文件、一个 `.tik` 恢复包和独立口令。只有恢复包无法还原工作区。工具不会自动生成恢复包，不会将密钥或口令发送到服务器。只有导出步骤需要原 Windows 用户和 pywin32。

1. 在原 Windows 账户中打开可信的本机终端，进入仓库根目录。准备独立介质，确认盘符，将下方示例中的 `U:\TimeIsle.tik` 改为未占用的文件名。不要把恢复包放在备份目录内。
2. 在终端提示时输入至少 16 个字符的独立长口令并重复一次。建议用密码管理器生成，和恢复包分开保管。不要通过聊天、命令行参数、环境变量、脚本或管道传入口令。
3. 运行校验并重新输入口令。校验成功后安全移除介质。另行保存需要恢复的加密归档，保持其原文件名。更换备份密钥后需要新的恢复包，旧归档仍需对应的旧包。

```powershell
$vault = Join-Path $env:USERPROFILE 'TimeIsleBackups'
$file = (Get-ChildItem $vault -Filter 'daily-*.tib' | Sort-Object Name | Select-Object -Last 1).FullName
$kit = 'U:\TimeIsle.tik'
python -E -s -B apps/server/recovery_kit.py export --archive $file --kit $kit
python -E -s -B apps/server/recovery_kit.py verify --archive $file --kit $kit
```

恢复时使用可信的代码副本和接收端依赖。在新环境中将 `$file` 与 `$kit` 设为实际文件路径，再执行校验。以下命令将明文写到当前目录下的新文件，请提前选择私有目录作为目标。不会覆盖已有文件、重置密钥、恢复设备授权或重建拉取任务。

```powershell
python -E -s -B apps/server/recovery_kit.py verify --archive $file --kit $kit
if ($LASTEXITCODE -eq 0) {
    python -E -s -B apps/server/recovery_kit.py restore --archive $file --kit $kit --dest ./restored.sqlite
}
```

请勿在导出或验证失败时删除原备份。副本和恢复包只保存在同一台电脑，仍有整机丢失风险。工具不会找回遗忘的口令。测试只使用临时密钥、模拟终端输入和合成快照，不代表个人密钥已经另存。

## 在 Windows 演练恢复

已安装 pywin32 和接收端依赖时运行 `python -B apps/server/test_offsite_backup.py OffsiteTest.test_windows_restored_workspace_serves_with_fresh_credentials -v`。测试只用临时密钥和合成快照，另起回环服务，验证写入和重启。真实故障时须保留原密文、原 Windows 账户和密钥，将恢复文件放入空目录。设备凭据需另行配置，核对版本和内容后再开放访问。本次演练不会操作正在运行的服务。

## Windows 本机备份提醒

已有 `TimeIsle-EncryptedBackup` 的用户可以另外安装提醒，无需重建拉取任务。以同一 Windows 账户在项目根目录运行。安装器会沿用原任务的 Python 环境并检查 pywin32。它不改拉取时间或密钥。

```powershell
# 查看报告、对应密文是否存在及任务状态，不发送提醒
python -I -B apps/server/windows_backup_alert.py --check-task
# 可选演练。仅向当前用户提交一条固定内容的测试通知
python -I -B apps/server/windows_backup_alert.py --test-notification
# 预览后安装独立任务
./scripts/install-windows-backup-alert.ps1 -WhatIf
./scripts/install-windows-backup-alert.ps1
Get-ScheduledTaskInfo -TaskName TimeIsle-BackupAlert
```

`TimeIsle-BackupAlert` 在登录约 10 分钟后检查一次，另从安装约 15 分钟后开始每小时检查。检查只在当前用户登录时运行。任务读取本机 `status.json`，核对快照文件名、存在性、最小长度、上次拉取结果和时间。报告损坏、拉取失败、任务停用，或校验时间和服务器快照时间任意一项超过 36 小时，都可能触发提醒。它不解密备份，不替代 `verify` 和定期恢复演练。

通知仅在本机显示固定文字，不发送到外部服务。持续故障每 24 小时最多通知一次。检测到恢复后，下一次故障可重新通知。检查结果和上次提交时间记录在 `%USERPROFILE%\TimeIsleBackupAlert\state.json`。退出码 0 表示检查正常或演练已提交，1 表示存在问题，2 表示监控执行异常。演练不读取备份，不改去重记录。系统勿扰设置可能隐藏通知，演练时请同时检查屏幕或通知中心。

使用 `Disable-ScheduledTask -TaskName TimeIsle-BackupAlert` 可单独停用提醒。用 `python -B apps/server/test_windows_backup_alert.py -v` 验证失效、过期、故障去重、恢复和通知重试。测试使用临时报告和模拟通知，不触碰已安装任务。
