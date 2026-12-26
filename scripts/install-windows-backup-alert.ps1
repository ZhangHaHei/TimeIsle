# Install a separate per-user monitor. Never change the pull task or read a key.
[CmdletBinding(SupportsShouldProcess)]
param()
$ErrorActionPreference = "Stop"
$name = "TimeIsle-BackupAlert"
$pull = Get-ScheduledTask -TaskName "TimeIsle-EncryptedBackup" -TaskPath "\"
$account = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($pull.Principal.UserId -notin @($account.Name, $account.User.Value, $env:USERNAME)) {
    throw "Run as the Windows user who installed the backup task."
}
if (Get-ScheduledTask -TaskName $name -TaskPath "\" -ErrorAction SilentlyContinue) {
    throw "Alert task already exists."
}
$windowless = $pull.Actions[0].Execute
if (!(Test-Path -LiteralPath $windowless -PathType Leaf) -or
    (Split-Path $windowless -Leaf) -ne "pythonw.exe") {
    throw "Expected the existing TimeIsle pythonw.exe runtime."
}
$python = Join-Path (Split-Path $windowless) "python.exe"
& $python -I -B -c 'import win32gui, win32con, win32com.client.dynamic'
if ($LASTEXITCODE) { throw "The backup runtime needs pywin32." }
$folder = Join-Path $env:USERPROFILE "TimeIsleBackupAlert"
$runner = Join-Path $folder "windows_backup_alert.py"
$source = Join-Path $PSScriptRoot "..\apps\server\windows_backup_alert.py"
if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing alert script." }
if (!$PSCmdlet.ShouldProcess($name, "Install login and hourly notifications for the current account")) { return }
if (!(Test-Path -LiteralPath $folder)) {
    New-Item -ItemType Directory -Path $folder | Out-Null
}
if ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Unexpected monitor directory."
}
if (Test-Path -LiteralPath $runner) {
    if (((Get-Item -LiteralPath $runner).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $runner).Hash -ne (Get-FileHash -LiteralPath $source).Hash) {
        throw "Existing monitor differs. Review it before replacing it."
    }
} else {
    Copy-Item -LiteralPath $source -Destination $runner
}
$principal = New-ScheduledTaskPrincipal -UserId $account.Name -LogonType Interactive -RunLevel Limited
$login = New-ScheduledTaskTrigger -AtLogOn -User $account.Name
$login.Delay = "PT10M"
$hourly = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(15)) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
$arguments = '-I -B "' + $runner + '" --check-task --notify'
$action = New-ScheduledTaskAction -Execute $windowless -Argument $arguments
Register-ScheduledTask -TaskName $name -Principal $principal -Action $action -Trigger @($login, $hourly) -Settings $settings -Description "Check local TimeIsle backup receipts and notify the signed-in user" | Select-Object TaskName,State
