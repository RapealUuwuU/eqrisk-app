# 一鍵部署：依序建置並上傳 APP 網頁版、「我也會地震預測」、展示站，部署後檢查線上的 JS 和本機建置的一模一樣。
#
# 為什麼要這支：GitHub 停權期間不能用 Git 觸發的自動部署，每次都要手動上傳，容易忘記某個網站（2026-11-23 發現
# 「我也會地震預測」線上是舊版）。GitHub 恢復後改成自動部署，這支仍可當手動備案。
#
# 用法（PowerShell，在 APP 根目錄）：
#   npm run deploy:all                         # 全部建置＋部署＋檢查
#   npm run deploy:all -- -Only app,icp        # 只做其中幾個（app／icp／demo／worker）
#   npm run deploy:all -- -CheckOnly           # 不建置、不部署，只檢查線上和本機 dist 是否一致
#   npm run deploy:all -- -Worker              # 另外也部署資料伺服器（Worker；平常不用，改了 worker/ 才需要）
#
# 「我也會地震預測」一律用該倉庫 HEAD 的乾淨副本建置（暫時的 git worktree），工作資料夾裡別人還沒提交的修改不會被上傳。
# 前提：已經 `npx wrangler login`（Cloudflare 帳號）。這支程式不讀、不印任何金鑰。
param(
  [string[]]$Only = @("app", "icp", "demo"),
  [switch]$CheckOnly,
  [switch]$Worker
)
$ErrorActionPreference = "Stop"
$appRoot = Split-Path -Parent $PSScriptRoot
$courseRoot = Resolve-Path (Join-Path $appRoot "..\..\..\..")   # ...\115-1（APP 在 worktree 裡時）
if (-not (Test-Path (Join-Path $courseRoot "i-can-predict-quakes"))) { $courseRoot = Resolve-Path (Join-Path $appRoot "..") }
if ($Only.Count -eq 1 -and $Only[0] -like "*,*") { $Only = $Only[0].Split(",") }

# 網站清單。資料夾或 package.json 還沒有時自動略過（展示站 eq-showcase 2026-11-23 還沒有程式）。
$sites = @(
  @{ Key = "app"; Name = "APP 網頁版"; Repo = $appRoot; Clean = $false; Url = "https://eqrisk-app.pages.dev/";
     Build = { npm run build }; Deploy = { npx wrangler pages deploy --branch main --commit-dirty=true } },
  @{ Key = "icp"; Name = "我也會地震預測"; Repo = (Join-Path $courseRoot "i-can-predict-quakes"); Clean = $true;
     Url = "https://i-can-predict-quakes.i-can-predict-quakes.workers.dev/";
     Build = { npm run build }; Deploy = { npx wrangler@4 deploy --assets=./dist --name i-can-predict-quakes --compatibility-date 2026-11-19 } },
  # 展示站：和「我也會地震預測」一樣用 Workers 靜態資源（不是 Pages）
  @{ Key = "demo"; Name = "展示站（台灣地震預測：真的假的？）"; Repo = (Join-Path $courseRoot "eq-showcase"); Clean = $true;
     Url = "https://eq-showcase.i-can-predict-quakes.workers.dev/";
     Build = { npm run build }; Deploy = { npx wrangler@4 deploy --assets=./dist --name eq-showcase --compatibility-date 2026-11-19 } }
)

function Get-Sha256([byte[]]$bytes) {
  $h = [System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($h.ComputeHash($bytes)) -replace "-", "").ToLower() } finally { $h.Dispose() }
}

function Get-Bytes([string]$url) {
  # 加上隨機參數避開快取（只用在 index.html；JS 檔名本身就含雜湊）
  $wc = New-Object System.Net.WebClient
  $wc.Headers.Add("User-Agent", "eqrisk-deploy-check/1.0")
  $wc.Headers.Add("Cache-Control", "no-cache")
  try { return $wc.DownloadData($url) } finally { $wc.Dispose() }
}

function Get-Scripts([string]$html) {
  [regex]::Matches($html, '<script[^>]+src="([^"]+\.js)"') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
}

# 線上 index.html 引用的 JS 和本機 dist 相同，而且每個 JS 的內容（SHA-256）也相同，才算部署成功
function Test-Online($site, [string]$dist) {
  $local = Get-Content (Join-Path $dist "index.html") -Raw -Encoding UTF8
  $online = [Text.Encoding]::UTF8.GetString((Get-Bytes ("{0}?nocache={1}" -f $site.Url, [guid]::NewGuid().ToString("N"))))
  $ls, $os = @(Get-Scripts $local), @(Get-Scripts $online)
  if (-not $ls.Count) { throw "$($site.Name)：本機 index.html 找不到 JS" }
  if (($ls -join "|") -ne ($os -join "|")) {
    Write-Host "  ✗ JS 檔名不同：本機 $($ls -join ', ')；線上 $($os -join ', ')" -ForegroundColor Red
    return $false
  }
  $ok = $true
  foreach ($src in $ls) {
    $rel = $src.TrimStart("/") -replace "^\./", ""
    $localHash = Get-Sha256 ([IO.File]::ReadAllBytes((Join-Path $dist $rel)))
    $onlineHash = Get-Sha256 (Get-Bytes ([Uri]::new([Uri]$site.Url, $src).AbsoluteUri))
    $mark = if ($localHash -eq $onlineHash) { "✓" } else { $ok = $false; "✗" }
    Write-Host ("  {0} {1}  {2}" -f $mark, $rel, $localHash.Substring(0, 16))
  }
  return $ok
}

$results = @()
foreach ($site in $sites | Where-Object { $Only -contains $_.Key }) {
  Write-Host "`n=== $($site.Name) ===" -ForegroundColor Cyan
  if (-not (Test-Path (Join-Path $site.Repo "package.json"))) {
    Write-Host "  略過：$($site.Repo) 還沒有 package.json"; $results += "$($site.Name)：略過（還沒有程式）"; continue
  }
  $work = $site.Repo
  $tmp = $null
  try {
    if ($site.Clean -and -not $CheckOnly) {
      # 乾淨副本：HEAD 的內容＋原本資料夾的 node_modules（junction，不重新安裝）
      $tmp = Join-Path ([IO.Path]::GetTempPath()) ("deploy-" + $site.Key + "-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
      git -C $site.Repo worktree add --detach $tmp HEAD | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "建立乾淨副本失敗" }
      New-Item -ItemType Junction -Path (Join-Path $tmp "node_modules") -Target (Join-Path $site.Repo "node_modules") | Out-Null
      $work = $tmp
      Write-Host "  用 HEAD $(git -C $site.Repo rev-parse --short HEAD) 的乾淨副本建置"
    }
    Push-Location $work
    try {
      if (-not $CheckOnly) {
        & $site.Build
        if ($LASTEXITCODE -ne 0) { throw "建置失敗" }
        & $site.Deploy
        if ($LASTEXITCODE -ne 0) { throw "部署失敗" }
        Start-Sleep -Seconds 5      # 等 Cloudflare 把新版本推到邊緣節點
      }
      $ok = $false
      for ($i = 0; $i -lt 4 -and -not $ok; $i++) {
        if ($i) { Write-Host "  線上還不一致，10 秒後再查一次…"; Start-Sleep -Seconds 10 }
        $ok = Test-Online $site (Join-Path $work "dist")
      }
      $results += "$($site.Name)：" + $(if ($ok) { "線上與本機一致" } else { "線上與本機不一致！" })
    } finally { Pop-Location }
  } catch {
    $results += "$($site.Name)：失敗（$($_.Exception.Message)）"
  } finally {
    if ($tmp) {
      # 只拆掉 junction，不刪原本的 node_modules（Windows PowerShell 5.1 的 Remove-Item 對 junction 會出錯，改用 rmdir）
      cmd /c rmdir "$(Join-Path $tmp "node_modules")" | Out-Null
      git -C $site.Repo worktree remove --force $tmp | Out-Null
    }
  }
}

if ($Worker -and -not $CheckOnly) {
  Write-Host "`n=== 資料伺服器（Worker） ===" -ForegroundColor Cyan
  Push-Location $appRoot
  try {
    npx wrangler deploy -c worker/wrangler.toml
    $results += "Worker：" + $(if ($LASTEXITCODE -eq 0) { "已部署" } else { "部署失敗" })
  } finally { Pop-Location }
}

Write-Host "`n=== 結果 ===" -ForegroundColor Cyan
$results | ForEach-Object { Write-Host "  $_" }
if ($results | Where-Object { $_ -match "失敗|不一致" }) { exit 1 }
