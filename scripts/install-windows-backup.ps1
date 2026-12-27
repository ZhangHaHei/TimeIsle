# Run as the Windows user who already has non-interactive SSH access.
param(
  [Parameter(Mandatory)][ValidatePattern('^[\w.-]+@[\w.-]+$')][string]$Server,
  [string]$Python = (Get-Command python.exe).Source
)
$ErrorActionPreference = "Stop"
$name = "TimeIsle-EncryptedBackup"
$root = Join-Path $env:USERPROFILE "TimeIsleBackups"
$bin = Join-Path $root "runner"
$runner = Join-Path $bin "windows_backup.py"
if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { throw "Task already exists" }
& $Python -E -s -B -c 'import win32crypt, cryptography, fastapi, sqlite3; assert sqlite3.Connection.deserialize'
if ($LASTEXITCODE) { throw "Missing dependencies" }
if (!(Test-Path -LiteralPath $root)) {
  New-Item -ItemType Directory -Path $root | Out-Null
}
if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected backup directory" }
$src = Join-Path $PSScriptRoot "..\apps\server"
if (!(Test-Path -LiteralPath $bin)) { New-Item -ItemType Directory -Path $bin | Out-Null }
if ((Get-Item -LiteralPath $bin).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected runner directory" }
foreach ($file in "windows_backup.py","offsite_backup.py","workspace.py","pairing.py","image_parts.py","originals.py") {
  $existing = Join-Path $bin $file
  $from = Join-Path $src $file
  if (Test-Path -LiteralPath $existing) {
    if ((Get-FileHash $existing).Hash -ne (Get-FileHash $from).Hash) { throw "Runner already exists with different contents" }
  } else {
    Copy-Item -LiteralPath $from -Destination $bin
  }
}
if (!(Test-Path -LiteralPath (Join-Path $root "key.dpapi"))) {
  & $Python -E -s -B $runner init
  if ($LASTEXITCODE) { throw "Could not initialize local key" }
}
& $Python -E -s -B $runner pull --host $Server
if ($LASTEXITCODE) { throw "Initial verified backup failed" }
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
$triggers = @(
  New-ScheduledTaskTrigger -Daily -At "04:15:00"
  New-ScheduledTaskTrigger -AtLogOn -User $account
)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30)
$arguments = '-E -s -B "' + $runner + '" pull --host ' + $Server
$windowless = Join-Path (Split-Path $Python) "pythonw.exe"
if (!(Test-Path -LiteralPath $windowless)) { throw "Missing pythonw.exe" }
$action = New-ScheduledTaskAction -Execute $windowless -Argument $arguments
Register-ScheduledTask -TaskName $name -Principal $principal -Action $action -Trigger $triggers -Settings $settings -Description "Pull and verify the latest encrypted TimeIsle workspace backup" | Select-Object TaskName,State
