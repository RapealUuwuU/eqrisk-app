# AGENTS.md

沿用破專題（earthquake-risk-project）的 `AGENTS.md`：繁體中文（台灣用語）、先分析再動手、不虛構 API 與數據、區分事實／理論／推測。

本 repo 額外規則：

- **計算必須和破專題 Python 一致**：`src/core/hazard.ts` 對應 `app/hazard_core.py`（`parity.test.ts`）；`src/core/etas.ts`、`src/data/model.ts` 對應 `pipeline/src/eqforecast/hazard.py`＋`app/live_update.py`＋`app/export_feed.py`（`model.parity.test.ts`，答案由 `app/export_etas_parity.py` 產生）。改任一邊都要重新產生對照資料並跑 `npm test`。
- **伺服器不算模型**：Cloudflare Worker（`worker/`）在免費方案每次只有 10 ms CPU，只做抓取、解析、累積；KV 每天只能寫 1000 次（目前每 5 分鐘寫 1 次）。新增功能前先估 CPU 與 KV 寫入次數。
- **「平常」一律用「只有背景」模型自己的校準倍率**（`base_model.json` 的 `calibration_bg`，和 `background_rescale` 的新版快照相同）。
- **措辭**：不可讓人以為完全安全（不用「安全」「無需注意」、不用綠色）；每處都要能看出「不是地震預報」。
- **模型範圍外不給數字**：位置在網格外或範圍大半在外時，顯示「目前模型未涵蓋此區域」（`assessPoint().covered`）。
- **位置不得送出**：定位與鄉鎮區判斷只在手機端計算（`src/geo/towns.ts`），不呼叫任何「座標轉行政區」的 API。
- **地圖平滑化只是顯示效果**：不重算更細的網格、不重做回測；點選顯示的數字一律取原始格子。
- **service worker 不攔截其他網站的請求**（地圖圖磚）：OSM 禁止預抓與離線、CARTO 禁止長期快取與伺服器代理。
- **金鑰不進 git**：CARTO 金鑰由使用者在 ⓘ 頁輸入（只存裝置），或建置時的 `VITE_CARTO_KEY`；`.env*` 已列入 `.gitignore`。CWA 授權碼只放在 Worker 的 Secret（使用者自己用 `wrangler secret put` 設定），只放 `Authorization` 標頭、不放網址。APK 的 release 簽章金鑰不進 repo。
- **外部服務**：ExpTech 地震模擬器只放連結並標註「資料來源：ExpTech Studio 地震模擬器」與原始網址。**ExpTech 地震報告 API**（`/api/v2/eq/report`）已取得同意（2026-11 回信，紀錄在破專題 `docs/授權紀錄/ExpTech_地震報告API_2026-11.md`）：可當模型輸入、可由 Worker 定期讀取（**每小時一次**，使用者 2026-11-29 要求；帶 `If-None-Match`、參數依字母序、`minIntensity=0`），標示「資料來源：中央氣象署、ExpTech Studio（exptech.dev）」，以中央氣象署發布為準。其他 ExpTech API 仍要先查條款；**TREM 資料一律不用**。Worker 接 ExpTech 排在 12/9 之後（APP 12/6 起凍結）。
- **`npm test` 與 `npm run build`（含 `scripts/check-dist.mjs`）都要過**，才部署（`npm run pages:deploy` 會先建置與檢查）。
- **由模型代理決定是否確認執行**：日常開發操作由代理自行判斷是否先向使用者確認；部署（wrangler login、建立 KV、部署 Worker／Pages、寫入 KV）、推送、對外發送等高風險操作仍需先取得使用者同意。Cloudflare 帳號是使用者自己的，`wrangler login` 由使用者在瀏覽器完成。GitHub 帳號申訴期間不能 push：變更只在本機提交到分支。
- Windows 用 `C:\Program Files\nodejs` 的 Node 24；C 槽空間有限，不要裝大型相依套件（界線簡化工具 mapshaper 不放進專案）。打包 APK 用的 JDK 21 在 `%LOCALAPPDATA%\Programs\jdk-21.0.13.1+2`、Android SDK 在 `%LOCALAPPDATA%\Android\Sdk`。
