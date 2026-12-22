# A release check for two APKs on the same signing track. Never installs an APK.
param(
  [Parameter(Mandatory)][string]$Previous,
  [Parameter(Mandatory)][string]$Candidate,
  [Parameter(Mandatory)][string]$BuildTools
)
$ErrorActionPreference = 'Stop'
function Read-TimeIsleApk([string]$Path) {
  $apk = (Get-Item -LiteralPath $Path).FullName
  $cert = & "$BuildTools\apksigner.bat" verify --print-certs "$apk"
  if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed" }
  $digest = @($cert | Where-Object { $_ -match 'certificate SHA-256 digest:' } |
    ForEach-Object { ($_ -split 'digest: ')[-1].Trim() } | Sort-Object -Unique)
  if ($digest.Count -ne 1 -or $digest[0] -notmatch '^[a-fA-F0-9]{64}$') { throw 'Expected one verified signing certificate' }
  $info = & "$BuildTools\aapt.exe" dump badging "$apk"
  if ($LASTEXITCODE -ne 0) { throw "Cannot read APK metadata" }
  $packageLine = $info | Where-Object { $_ -match '^package:' } | Select-Object -First 1
  if ($packageLine -notmatch "^package: name='([^']+)' versionCode='(\d+)'") { throw 'Missing package name or version' }
  $id = $Matches[1]
  $number = [long]$Matches[2]
  if (!($info -match "^native-code: .*'arm64-v8a'")) { throw 'Missing ARM64 support' }
  [pscustomobject]@{ Id=$id; Code=$number; Digest=$digest[0] }
}
$from = Read-TimeIsleApk $Previous
$to = Read-TimeIsleApk $Candidate
if ($from.Id -ne $to.Id) { throw 'Different package. Keep the previous app installed.' }
if ($from.Digest -ne $to.Digest) { throw 'Signer changed. Keep the previous app installed.' }
if ($to.Code -le $from.Code) { throw 'Increment the Android version before updating.' }
Write-Output "Upgrade check passed for $($to.Id) $($from.Code) -> $($to.Code)"
