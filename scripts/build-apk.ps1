# 打包 Android APK（debug 簽章）：建置網頁 → 同步到 android/ → Gradle 打包 → 複製到 apk/。
# 一定要先建置與同步：APK 裡的網頁檔是 `npx cap sync` 當下從 dist/ 複製的，跳過這步會包到舊的網頁（例如舊的資料網址）。
# 用法（在 APP 根目錄）：npm run apk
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

npm run build
if ($LASTEXITCODE -ne 0) { throw "網頁建置失敗" }
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw "cap sync 失敗" }

Push-Location android
try {
  & .\gradlew.bat assembleDebug --console=plain
  if ($LASTEXITCODE -ne 0) { throw "Gradle 打包失敗" }
} finally {
  Pop-Location
}

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
New-Item -ItemType Directory -Force apk | Out-Null
$out = "apk\eqrisk-$version-debug.apk"
Copy-Item android\app\build\outputs\apk\debug\app-debug.apk $out -Force
Write-Host "APK：$out（$([math]::Round((Get-Item $out).Length / 1MB, 1)) MB）"
