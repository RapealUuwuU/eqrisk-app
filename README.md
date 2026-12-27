# 臺灣地震風險評估 APP（earthquake-risk-app）

國立高雄科技大學地震風險評估實務專題的手機 APP（網頁版 PWA ＋ Android APK）。**數字來自真資料**：Cloudflare 上的小程式（Worker）每 5 分鐘輪流抓中央氣象署有感地震報告與美國地質調查所（USGS）的最新地震，APP 下載這份地震清單後，**在手機上**用破專題（earthquake-risk-project）的統計模型算出「某地周圍、某段時間內、某規模以上至少發生一次地震」的機率，並和長期平常的機率比較。手機算的結果和 Python 版逐格比對一致（相對誤差 < 1e-9）。

> **這不是確定性的地震預報**，也不是預警。它給的是統計機率，大部分時間各地都接近平常；模型無法事先指出哪一次地震會是大地震。

**統計機率展示，不是地震預報。**

- 線上連結：<https://eqrisk-app.pages.dev/>
- 系統分析與設計作業 repo：<https://github.com/RapealUuwuU/eq-risk-app-sad-homework>
- 本地怎麼跑：`npm install` → `npm run dev`（開發）、`npm run build`（型別檢查＋建置＋檢查）。詳見下方「開發」。

網址：<https://eqrisk-app.pages.dev/>（Cloudflare Pages；部署方式見「部署」）。Android 安裝檔見「Android APP（APK）」。

目前的資料網址：主要 <https://eqrisk-events.i-can-predict-quakes.workers.dev/v1/events.json>（抓取狀態：[`/v1/status.json`](https://eqrisk-events.i-can-predict-quakes.workers.dev/v1/status.json)）、備援 <https://eqrisk-app.pages.dev/v1/events.json>。

- **大眾版**：自動定位、在手機上判斷所在鄉鎮區，看「周圍 50 km、3 天內、M5 以上」和平常比幾倍。
- **首頁其他卡片**：大地震後的餘震卡、全台排行、「幫我找」條件掃描、半徑／時間／規模滑桿、我的情境（只存本機）、分享網址（GPS 位置預設不附）。
- **專家版**：風險地圖（點地圖換圓心、半徑滑桿、全螢幕、五種免金鑰底圖＋CARTO、平滑化）、機率對規模、機率對時間、驗證與原理、資料下載。
- **最近的地震**：手機直接讀 ExpTech 地震報告，**只顯示、不進入風險計算**；發布時間之後的地震會標「還沒算進風險數字」。
- **歷史回放**（`#/history`）：用事後整理的目錄重算過去大地震前後的數字，**不是當時真的發布的預測**。
- **ⓘ 頁**：目前條件的提醒、使用前說明、資料狀態（含暫時資料從哪個網址取得、手機計算耗時）、位置與隱私、安裝與更新、CARTO 金鑰、資料來源與授權。
- **可安裝**：Android（Chrome 選單「安裝應用程式」或安裝 APK）、iPhone（Safari「分享 → 加入主畫面」）；安裝後沒網路也能開。

模型與資料管線在破專題 earthquake-risk-project（`app/hazard_core.py`、`app/live_update.py`、`app/export_base_model.py`）。設計與各項決定的理由見 [docs/DESIGN.md](docs/DESIGN.md)（資料線搬到 Cloudflare 的經過見 §17）。

**通知**：ⓘ 頁可以設定「我的情境」的門檻通知（狀態升到某個倍數、機率達到某個值、附近有新的地震報告）。不需要伺服器，APP 開著且資料更新時才會評估；**不是地震預警**。行為、平台限制與伺服器推播的設計見 [docs/NOTIFY.md](docs/NOTIFY.md)。APK 版目前不支援通知（Android 的 WebView 沒有網頁通知功能）。

## 資料狀態（要先知道的）

| 項目 | 內容 |
|---|---|
| 正式目錄 | 中央氣象署地震目錄（GDMS 正式目錄），通常比現在晚 1～2 個月；〈正式目錄〉截至 2026-09-29（文件撰寫時快照，實際以 APP 資料說明頁為準，暫時資料天數由 APP 依當日自動計算） |
| 暫時資料 | 正式目錄之後的空窗，用中央氣象署有感地震報告＋美國地質調查所（USGS）暫時補上；兩者都只收較大的地震，所以近期小地震會缺 |
| 缺口造成的低估 | 依空窗天數查表（破專題 `export_base_model.py` 預先算好），APP 的 ⓘ 頁會顯示。例：空窗 54 天時總數可能低估約 13～20%。這是缺口評估，不是誤差保證 |
| 更新 | Cloudflare Worker 每 5 分鐘輪流抓一個來源（USGS、CWA 顯著有感、CWA 小區域有感，每個來源 15 分鐘一次）；APP 開著時每 5 分鐘重新下載、在手機上重算。超過 1 小時沒有新資料，APP 標示「資料過期」；某個來源太久沒抓成功，ⓘ 頁會提醒 |
| 備援 | 主要網址（Worker）連不上，自動改讀備援網址（Pages，讀同一份資料）；都連不上就用上次成功的資料；連上次的都沒有，就只用正式目錄算，並在畫面最上方寫明「近期地震沒有算進去」 |
| 離線 | 模型檔隨網頁（或 APK）一起，沒網路也能用上次的資料開啟；從沒成功過才退回示意用假資料並明確標示 |
| 模型網格 | 0.2°，北緯 21–26°、東經 119–123°；金門、連江在範圍外 |

## 資料線（Cloudflare 免費方案）

```mermaid
flowchart LR
  subgraph Cloudflare
    W[Worker eqrisk-events<br>cron 每 5 分鐘輪流抓一個來源] --> KV[(KV：累積的暫時事件<br>＋各來源狀態)]
    KV --> E1[Worker<br>/v1/events.json<br>主要]
    KV --> E2[Pages Function<br>/v1/events.json<br>備援]
    P[Pages：網頁版<br>＋model/base_model.json]
  end
  CWA[中央氣象署<br>有感地震報告] --> W
  USGS[USGS FDSN] --> W
  E1 --> APP[手機：etas.ts 算每格期望數<br>→ hazard.ts 規模換算、範圍加總、機率]
  E2 --> APP
  P --> APP
  PY[破專題 Python<br>export_base_model.py] -. 模型更新時 .-> P
```

- **伺服器只抓資料，不算模型**：免費方案每次只有 10 ms CPU。Worker 一次只處理一個來源；大地震後 CWA 報告附幾百個測站，整份解析約 10 ms，所以大檔案用只取震央與規模的快速擷取（約 1 ms，結果和完整解析相同）。
- **手機算模型**：`src/core/etas.ts` 移植破專題 `hazard.py` 的背景發生率、大森定律近期加成、高斯平滑；`src/data/model.ts` 照 `live_update.py`＋`export_feed.py` 的步驟組出 Feed。桌機約 7 ms，手機約數十毫秒（ⓘ 頁顯示實際耗時）。
- **靜態模型檔** `public/model/base_model.json`（約 70 KB）：參數、校準倍率、正式目錄每格的事件數、最後一年的事件、缺口評估對照表。由破專題產生，隨網頁部署。
- **免費額度**（2026-11 查 Cloudflare 官方文件）：Workers 每天 10 萬次請求、每次 CPU 10 ms、每個帳號 5 個 cron（用 1 個）；KV 每天 10 萬次讀、1,000 次寫（用約 288 次）。回應快取 60 秒。

| 檔案 | 用途 |
|---|---|
| `worker/src/index.ts` | 排程（輪流抓）與 HTTP 入口 |
| `worker/src/sources.ts` | USGS CSV、CWA JSON 的抓取與解析（規則同 `live_update.py`） |
| `worker/src/state.ts` | KV 狀態：累積、各來源狀態、抓取紀錄、`/v1/events.json` 的內容 |
| `worker/src/seed.ts` | 第一次部署時的起點：搬家前在本機累積的暫時事件 |
| `worker/wrangler.toml` | Worker 設定（cron、KV、`CATALOG_END`） |
| `functions/v1/events.json.ts`、`wrangler.toml` | Pages 的備援網址與設定 |
| `src/data/endpoints.ts` | 主要＋備援網址 |

## 開發

需要 Node 24（Windows：`C:\Program Files\nodejs`）。

```bash
npm install
npm run dev      # http://localhost:5173 ，同網路的手機可用電腦 IP 開
npm test         # 單元測試（vitest，含 Worker 與手機計算的 TS／Python 對照）
npm run build    # 型別檢查 → 建置 → 產生 service worker → 建置檢查（scripts/check-dist.mjs）
npm run preview  # 用正式建置的結果開（service worker 只在這裡啟用）
npm run worker:dev   # 本機跑 Worker（wrangler dev；排程用 /__scheduled 觸發）
```

- 手機透過區網 `http://` 開時，瀏覽器不允許定位（需要 HTTPS），會自動改成選縣市；部署到 Cloudflare Pages（HTTPS）後就能定位。
- 開發模式（`npm run dev`）**不註冊** service worker，避免快取讓「改了程式卻看到舊畫面」。
- 本機測試時可用 `VITE_EVENTS_URLS`（逗號分隔）換掉暫時資料的網址，例如 `wrangler dev` 的 `http://localhost:8787/v1/events.json`。

## 部署（第一次，約 15 分鐘）

Cloudflare 帳號由專案擁有者自己註冊（免費方案即可）。以下指令都在本 repo 根目錄執行。

1. 登入（會開瀏覽器，按同意）：`npx wrangler login`
2. 建立 KV：`npx wrangler kv namespace create EVENTS`。公開 repo 只附範例 `wrangler.example.toml` 與 `worker/wrangler.example.toml`：先複製成 `wrangler.toml`／`worker/wrangler.toml`（這兩個真值檔已列入 `.gitignore`，只留本機），再把輸出的 `id` 填進兩者（要相同）。
3. 設定 CWA 授權碼（**自己輸入，不要貼給別人**）：`npx wrangler secret put CWA_API_KEY -c worker/wrangler.toml`
4. 部署 Worker：`npm run worker:deploy`。輸出的網址（`https://eqrisk-events.<你的子網域>.workers.dev`）填進 `src/data/endpoints.ts` 的第一個網址。
5. 建立 Pages 專案（第一次）：`npx wrangler pages project create eqrisk-app --production-branch main`；名稱被用走時換一個，並同步改 `wrangler.toml` 的 `name` 與 `src/data/endpoints.ts` 的第二個網址。
6. 部署網頁：`npm run pages:deploy`（會先跑建置與檢查；固定部署到正式網址，不管目前在哪個 git 分支）。
7. 檢查：打開 `https://eqrisk-events.<子網域>.workers.dev/v1/status.json`，三個來源都要有 `last_ok_at`（第一輪最多要 15 分鐘）；再開網頁版，ⓘ 頁「暫時地震資料」應顯示「Cloudflare（主要網址）」。

## 日常維護

- **平常什麼都不用做**：Worker 自己每 5 分鐘跑。想確認時看 `/v1/status.json`（各來源最後成功時間、最近 24 次抓取紀錄），或 `npm run worker:tail` 看即時 log；Cloudflare 後台的 Workers → eqrisk-events → Logs 也看得到每次排程的 CPU 時間。
- **ⓘ 頁出現「某來源已經 N 小時沒有更新成功」**：先看 `/v1/status.json` 的 `error`。`HTTP 401／403` 多半是 CWA 授權碼失效，重新執行第 3 步；`連線逾時` 通常是對方暫時故障，會自己恢復。
- **正式目錄更新（GDMS 新的一批）**：
  1. 破專題：重新訓練／匯出快照（`scripts/export_app_snapshot.py`），再執行
     `python app/export_base_model.py --out ../earthquake-risk-app/public/model/base_model.json` 與
     `python app/export_etas_parity.py --model ../earthquake-risk-app/public/model/base_model.json --out ../earthquake-risk-app/src/core/__fixtures__/etas_parity.json`
  2. 本 repo：`npm test` 要全過。
  3. 把 `worker/wrangler.toml` 的 `CATALOG_END` 改成 `base_model.json` 的 `catalog_end`，執行 `npm run worker:deploy`。
  4. `npm run pages:deploy`；需要的話重新打包 APK。
- **一鍵部署網站**：`npm run deploy:all`（`scripts/deploy-all.ps1`）依序建置並上傳 APP 網頁版、「我也會地震預測」（用該倉庫 HEAD 的乾淨副本，不會帶到沒提交的修改）、展示站（資料夾建好後），最後檢查線上 `index.html` 引用的 JS 和本機建置的一樣（檔名與 SHA-256）。`-Only app,icp` 只做其中幾個；`-Worker` 另外部署 Worker；`-CheckOnly` 只檢查（每次建置都會寫入建置時間，所以重新建置過的 dist 一定和線上不同）。
- **每日備份（給預報卡速判）**：Worker 每天第一次排程把整個狀態存成 `/v1/archive/<YYYY-MM-DD>.json`（永久保留），各來源當天第一次的原始回應存成 `/v1/raw/<YYYY-MM-DD>/<usgs|cwa_a0015|cwa_a0016>`（120 天後自動刪除）；目前完整狀態在 `/v1/archive/current.json`。破專題的 `app/worker_feed.py` 讀這些。用 KV 不用 R2：R2 要先加付款方式才能啟用。
- **預報卡與謠言計分（唯讀）**：`/v1/forecasts/`（本機 `E:\eq-forecast-local\upload_forecasts.py`，每小時排程後呼叫，內容沒變不寫）與 `/v1/rumors/`（`upload_rumors.py`，謠言收集的 `pipeline.py` 每週呼叫一次，只送 `scores.json`、`stats.json`）。
- **KV 寫入次數（免費方案每天 1,000 次，2026-11-24 記錄）**：Worker 排程每天約 292 次（state 288＋每日備份 4）；預報卡上傳每天最多 24 次（每小時一次、內容沒變不寫）；謠言計分每週最多 1 次。合計每天最多約 317 次。讀取每天上限 10 萬次，回應有 60–300 秒快取。
- **會讓更新停掉的事**：Cloudflare 帳號或 Worker 被停用、KV 被刪除、CWA 授權碼失效（只剩 USGS，ⓘ 頁會提醒）。發生時 APP 一小時後顯示「資料已過期」，數字仍用上次的資料。

## Android APP（APK）

用 Capacitor 8 把同一份網頁包成 Android APP（`android/`）。需要 JDK 21（`%LOCALAPPDATA%\Programs\jdk-21.0.13.1+2`）與 Android SDK（`%LOCALAPPDATA%\Android\Sdk`：platform 36、build-tools 35）。

```powershell
npm run apk
```

- `npm run apk`（`scripts/build-apk.ps1`）會依序：建置網頁 → `npx cap sync android` → Gradle 打包 → 複製成 `apk/eqrisk-<版本>-debug.apk`。**不要跳過前兩步**：APK 裡的網頁檔是同步當下從 `dist/` 複製的，跳過會包到舊的網頁（例如舊的資料網址）。
- 第一次打包要下載 Gradle 與 Android 套件（約 600 MB，放在 `%USERPROFILE%\.gradle`），之後約 1–3 分鐘。
- 專案路徑有中文，`android/gradle.properties` 設了 `android.overridePathCheck=true`。
- 安裝：把 APK 傳到手機後點開（需要允許「安裝不明來源的應用程式」）。
- 這是 debug 簽章的安裝檔，適合課堂展示與自己安裝；換一台電腦建置的版本，要先移除舊版才能安裝。
- **正式簽章（release）**：
  1. 只做一次：`powershell -ExecutionPolicy Bypass -File scripts\make-release-key.ps1`，自己輸入密碼（不會顯示、不會寫進 log）。金鑰庫與設定檔放在 `%USERPROFILE%\.eqrisk-release\`（`eqrisk-release.jks`、`key.properties`），在 repo 外面，不會進 git。
  2. **立刻把 `%USERPROFILE%\.eqrisk-release\` 整個資料夾備份**到隨身碟或密碼管理器。遺失就無法再更新同一個 APP（手機要先解除安裝舊版）；也不要放到共用的雲端資料夾。
  3. 打包：`npm run apk:release` → `apk/eqrisk-<版本>.apk`，最後會用 `apksigner` 驗證並印出憑證摘要。
  4. 之後每次發新版，`android/app/build.gradle` 的 `versionCode` 要加 1（手機才會當成更新）。
  - 從 debug 版換到正式版時，手機要先移除 debug 版（兩者簽章不同）。
- 圖示與啟動畫面由 `python scripts/make_android_icons.py` 從 `public/icons/` 產生。
- APK 裡不註冊 service worker（檔案都在安裝檔裡）；程式更新要裝新版 APK，地震資料則和網頁版一樣自動更新。

### 重新產生的資料檔（平常不必跑）

| 檔案 | 產生方式 | 什麼時候要重跑 |
|---|---|---|
| `public/model/base_model.json`、`src/core/__fixtures__/etas_parity.json` | 破專題 `app/export_base_model.py`、`app/export_etas_parity.py`（見「日常維護」） | 正式目錄或模型更新 |
| `public/icons/*.png` | `python scripts/make_icons.py`（需要 Pillow） | 改了圖示設計 |
| `android/app/src/main/res/**/ic_launcher*.png`、`splash.png` | `python scripts/make_android_icons.py`（需要 Pillow） | 改了圖示設計 |
| `src/data/towns.topo.json`、`src/geo/towns.fixture.json` | `node scripts/build-towns.mjs <TOWN_MOI_xxxxxxx.shp>`（用 mapshaper，不放進專案相依） | 國土測繪中心發布新版鄉鎮市區界線 |

### CARTO 底圖金鑰

CARTO 底圖需要金鑰。**金鑰不進 git**：使用者在 APP 的 ⓘ 頁貼上自己的金鑰（只存在那支裝置）。
也可以在建置時用環境變數 `VITE_CARTO_KEY`（例如 `.env.local`）內建，但金鑰會出現在公開網站的 JS 裡，
啟用前務必在 CARTO 後台把金鑰限制在網站的網域。

## 結構

```
src/
  main.ts             進入點：路由、事件、定位、啟動流程
  state.ts            位置、條件、縣市清單、本機儲存（存檔前降低座標精度）
  format.ts           狀態門檻、數字與距離格式
  pwa.ts              service worker 註冊、安裝、更新（APK 裡不註冊）
  core/etas.ts        模型計算（對應破專題 hazard.py、live_update.compute_hazard）
  core/events.ts      暫時地震的格式（Worker 與 APP 共用）、CWA／USGS 去重
  core/hazard.ts      機率計算（對應 hazard_core.py）、模型網格涵蓋判斷
  data/model.ts       靜態模型＋暫時地震 → Feed（對應 live_update.update＋export_feed.build_feed）
  data/feed.ts        下載（主要→備援）、驗證、快取、退回
  data/endpoints.ts   暫時資料的網址
  data/schema.ts      Feed 格式
  data/mock.ts        示意用假資料（測試，以及從沒連上過時的退路）
  data/towns.topo.json 鄉鎮市區界線（簡化）
  geo/towns.ts        鄉鎮區本機判斷（誤差上限、「附近」）
  ui/                 各頁面與元件（public、info、expert、map、chart…）
worker/               Cloudflare Worker（暫時地震資料）
functions/            Cloudflare Pages Function（備援網址）
android/              Capacitor 產生的 Android 專案
public/model/         靜態模型檔
pwa/sw.js             service worker 樣板（建置時填入檔案清單與版本）
scripts/              圖示、界線檔、建置檢查
```

## 資料來源與授權

- **行政區界線**：內政部國土測繪中心「鄉鎮市區界線(TWD97經緯度)」1140318 版，經簡化（[data.gov.tw/dataset/7441](https://data.gov.tw/dataset/7441)）。此開放資料依政府資料開放授權條款 (Open Government Data License) 進行公眾釋出，使用者於遵守本條款各項規定之前提下，得利用之。政府資料開放授權條款：<https://data.gov.tw/license>
- **地圖底圖**：© OpenStreetMap contributors；OpenTopoMap（CC-BY-SA）；圖資來源：內政部國土測繪中心；© CARTO。各自的條款整理在 [docs/DESIGN.md §8](docs/DESIGN.md)。
- **地震資料**：風險計算用中央氣象署（正式目錄與有感地震報告）與美國地質調查所（USGS）；「最近的地震」列表用 ExpTech 地震報告（只顯示）。

## 限制

- 不是地震預報；算的是全部地震（含餘震）的統計機率。
- **大地震剛發生後的幾個小時不確定性大**：v1.2 起依規模先估計餘震（v1.1 的 alpha＝0 讓主震後 2 分鐘只剩實際的約 8%）；回測中 1 天內約高估 1.6 倍、7 天大致相符，參數受少數大序列影響。深度 > 40 km 的地震不加這一項。
- **機率用複合卜瓦松換算**：P = 1 − exp(−N/κ)，κ 約 1.77（地震成群發生，原本的卜瓦松換算會高估「至少一次」約 1.4–1.9 倍）；κ 只用 1995–2014 年估，2015 年後檢驗 36 組條件中 35 組變準。M6 仍偏高約 1.1–1.3 倍。
- **「回測涵蓋範圍」不等於「可信度高」**：AUC 只代表分辨得出哪裡比較可能發生，機率準不準要看「預測÷實際」；最接近的回測組地震數少於 20 個時，APP 改標「回測樣本有限」。
- **缺口評估用查表**：每天一個值、中間線性內插，和逐次重算差不到 0.3 個百分點；空窗超過 365 天時不評估（請先更新正式目錄）。
- 模型網格只涵蓋北緯 21–26°、東經 119–123°；範圍外顯示「目前模型未涵蓋此區域」。
- 地磁前兆經置換檢定沒有證據，不使用。
- 鄉鎮區界線簡化後最多差 61 公尺；交界附近只顯示「XX區附近」。
