# 產生 APK 正式簽章用的金鑰庫（只要做一次）。由使用者自己執行、自己輸入密碼；密碼不會顯示、不會寫進任何 log。
#
# 產生的兩個檔案（都在倉庫外面，不會進 git）：
#   %USERPROFILE%\.eqrisk-release\eqrisk-release.jks   金鑰庫
#   %USERPROFILE%\.eqrisk-release\key.properties       金鑰庫位置與密碼（android/app/build.gradle 讀這個）
#
# ⚠ 一定要另外備份這兩個檔案（例如隨身碟，或密碼管理器的安全附件）：遺失之後就沒辦法再更新同一個 APP，
#   手機上已經安裝的版本只能先解除安裝、再裝新簽章的版本（APP 裡存的設定會不見）。
#   也不要把它們傳到雲端硬碟的共用資料夾或傳給別人：拿到的人可以發布冒充這個 APP 的更新。
#
# 用法（在 APP 根目錄）：powershell -ExecutionPolicy Bypass -File scripts\make-release-key.ps1
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:USERPROFILE ".eqrisk-release"
$jks = Join-Path $dir "eqrisk-release.jks"
$props = Join-Path $dir "key.properties"
if (Test-Path $jks) { throw "已經有金鑰庫：$jks（不會覆蓋。真的要重做，先自己把舊的移走並保留備份）" }

if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\keytool.exe")) {
  $env:JAVA_HOME = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Directory -Filter "jdk-21*" -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"
if (-not (Test-Path $keytool)) { throw "找不到 keytool：請先安裝 JDK 21" }

function Read-Plain([string]$prompt) {
  $sec = Read-Host -AsSecureString $prompt
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
$p1 = Read-Plain "設定金鑰庫密碼（至少 8 個字元，輸入時不會顯示）"
if ($p1.Length -lt 8) { throw "密碼太短（至少 8 個字元）" }
$p2 = Read-Plain "再輸入一次"
if ($p1 -ne $p2) { throw "兩次輸入不一樣" }
if ($p1 -match '[\\\r\n]') { throw "密碼不能有反斜線或換行（key.properties 會讀錯）" }

New-Item -ItemType Directory -Force $dir | Out-Null
# 密碼只用環境變數傳給 keytool（:env），不放在命令列上（命令列在工作管理員裡看得到）
$env:EQRISK_STOREPASS = $p1
try {
  # 名稱只寫專題名稱，不放個人資料（簽章憑證裡的資料任何人都看得到）
  & $keytool -genkeypair -keystore $jks -storetype PKCS12 -alias eqrisk -keyalg RSA -keysize 3072 -validity 10000 `
    -dname "CN=EQRisk, O=Student Project, C=TW" -storepass:env EQRISK_STOREPASS -keypass:env EQRISK_STOREPASS | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "keytool 失敗" }
} finally {
  Remove-Item Env:\EQRISK_STOREPASS -ErrorAction SilentlyContinue
}
$store = ($jks -replace '\\', '/')
[IO.File]::WriteAllText($props, "storeFile=$store`nstorePassword=$p1`nkeyAlias=eqrisk`nkeyPassword=$p1`n", (New-Object Text.UTF8Encoding $false))
$p1 = $p2 = $null

# 只有自己（目前登入的帳號）能讀這個資料夾
icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

Write-Host "完成。金鑰庫：$jks"
Write-Host "      設定檔：$props"
Write-Host "⚠ 請現在就把整個資料夾 $dir 備份到隨身碟或密碼管理器。遺失就無法更新同一個 APP。" -ForegroundColor Yellow
Write-Host "下一步：npm run apk:release"
