# 打包 Android APK：建置網頁 → 同步到 android/ → Gradle 打包 → 複製到 apk/。
# 預設是 debug 簽章（測試用）；加 -Release 是正式簽章（要先用 scripts/make-release-key.ps1 產生金鑰庫，見 README）。
# 一定要先建置與同步：APK 裡的網頁檔是 `npx cap sync` 當下從 dist/ 複製的，跳過這步會包到舊的網頁（例如舊的資料網址）。
# 用法（在 APP 根目錄）：npm run apk（debug）／npm run apk:release（正式簽章）
param([switch]$Release)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# JDK 21 與 Android SDK 的位置（README「Android APP（APK）」）；已經設定 JAVA_HOME 時沿用
if (-not $env:JAVA_HOME -or -not (Test-Path "$env:JAVA_HOME\bin\java.exe")) {
  $env:JAVA_HOME = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Directory -Filter "jdk-21*" -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $env:JAVA_HOME) { throw "找不到 JDK 21：請安裝後設定 JAVA_HOME" }
$env:Path = "$env:JAVA_HOME\bin;$env:Path"

if ($Release) {
  # 正式簽章的設定檔在倉庫外面（android/app/build.gradle 讀同一個位置）
  $keyProps = if ($env:EQRISK_KEY_PROPERTIES) { $env:EQRISK_KEY_PROPERTIES } else { Join-Path $env:USERPROFILE ".eqrisk-release\key.properties" }
  if (-not (Test-Path $keyProps)) { throw "找不到正式簽章設定 $keyProps：先執行 scripts\make-release-key.ps1" }
}

npm run build
if ($LASTEXITCODE -ne 0) { throw "網頁建置失敗" }
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw "cap sync 失敗" }

Push-Location android
try {
  $task = if ($Release) { "assembleRelease" } else { "assembleDebug" }
  & .\gradlew.bat $task --console=plain
  if ($LASTEXITCODE -ne 0) { throw "Gradle 打包失敗" }
} finally {
  Pop-Location
}

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
New-Item -ItemType Directory -Force apk | Out-Null
if ($Release) {
  $src = "android\app\build\outputs\apk\release\app-release.apk"
  if (-not (Test-Path $src)) { throw "沒有產生已簽章的 release APK（$src）：檢查 key.properties" }
  $out = "apk\eqrisk-$version.apk"
} else {
  $src = "android\app\build\outputs\apk\debug\app-debug.apk"
  $out = "apk\eqrisk-$version-debug.apk"
}
Copy-Item $src $out -Force
if ($Release) {
  # 確認真的有簽章（apksigner 只印憑證摘要，不會印密碼）
  $bt = Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk\build-tools" -Directory | Sort-Object Name -Descending | Select-Object -First 1
  $info = & (Join-Path $bt.FullName "apksigner.bat") verify --print-certs $out
  if ($LASTEXITCODE -ne 0) { throw "簽章驗證失敗" }
  $info | Select-String "certificate DN|SHA-256" | ForEach-Object { Write-Host $_.Line }
}
Write-Host "APK：$out（$([math]::Round((Get-Item $out).Length / 1MB, 1)) MB）"
