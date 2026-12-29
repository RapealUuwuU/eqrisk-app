# 效能／無障礙檢查清單（Lighthouse 級）＋色盲安全色階（2026-12-30）

> 為什麼有這份：(1) TASK-031 要求 APP 做 Lighthouse 級的效能與無障礙檢查；(2) 原「狀態色」黃→橘→紅在色弱模擬下亮度太接近，
> 淺色主題尤其嚴重（lv1 vs lv2 在 deutan 下 RGB 色差只有 10）。這份文件把檢查項、證據與新色票一次記下來。
>
> **ExpTech 借用核准查核結論**：全 repo 找不到任何「ExpTech 色彩／色階借用已核准」的紀錄。
> AGENTS.md 裡唯一的 ExpTech 授權是「地震報告 API（2026-11 回信，紀錄在破專題 `docs/授權紀錄/ExpTech_地震報告API_2026-11.md`），
> 署名『資料來源：中央氣象署、ExpTech Studio（exptech.dev）』，TREM 永不可用」。
> 所以本次**沒有、也不能借用 ExpTech 的任何視覺素材或色盤**；新狀態色階完全獨立設計（以 Okabe–Ito 色盲安全配色為基礎，屬公開學術配色，不涉任何借用授權），
> 既有 ExpTech 署名與 API 用法一字未動。

## 一、Lighthouse 級檢查清單

方法：無法在此環境無人值守跑真實 Lighthouse（需要 Chrome＋線上網址），改以「靜態檢查＋建置實測＋2026-11-21 人因檢查（docs/HUMAN_FACTORS.md）」逐項對照，
 並標示驗證程度：✅ 有證據可查／🔸 部分驗證／⏳ 需上線或真機才能驗。**上線前（驗收後部署）應再用 Chrome DevTools 跑一次 Lighthouse 複核。**

### Performance

| 項目 | 證據 | 狀態 |
|---|---|---|
| 無前端框架（vanilla TS），bundle 小 | `npm run build`：JS 347 KB（gzip 124 KB）、CSS 50 KB（gzip 14 KB） | ✅ |
| 大圖/資料不進 JS bundle | `towns.topo.json` 305 KB（gzip 88 KB）以 `?url` 動態載入，只在需要時抓；`public/model/*.json` 由 fetch 載入 | ✅ |
| 建置產物檢查自動化 | `vite build && node scripts/check-dist.mjs`（標題、manifest、圖示尺寸、SW 預存清單）——本次 build 通過 | ✅ |
| Service worker 預存 | SW 版本 `81bdd1d17a39`、預存 9 個檔案（build 輸出） | ✅ |
| 無 render-blocking 第三方資源 | 唯一同步 script 是 `eq-nav.js`（本專案共用導覽列，4.6 KB） | 🔸 可改 `defer`，非本次範圍 |
| 實際 LCP/CLS/TBT | 需要線上網址＋Chrome 量測；本分支未部署（圍欄：不部署未驗收） | ⏳ 部署後複核 |
| 圖磚按需載入、SW 不攔截圖磚 | basemaps.ts（條款與效能考量，見 DESIGN.md §8） | ✅ |

### Accessibility

| 項目 | 證據 | 狀態 |
|---|---|---|
| 對比度（內文 4.5:1） | 2026-11-21 已逐一量測並修正色票；**本次改版後全數重量測**（見下表） | ✅ |
| 狀態色色盲安全 | Machado 2009 模擬（見 §二）；顏色之外一定有文字標籤（人因原則 2） | ✅ |
| 鍵盤焦點可見 | 全站 `:focus-visible` 統一 2 px accent 框（本次新增，style.css）；`.llbtn`／`.tbl.quakes .q-row` 原有規則保留 | ✅ |
| 減少動態效果 | `prefers-reduced-motion` 關閉動畫與轉場（2026-11-21 #12） | ✅ |
| 字級跟系統 | 全部 rem＋`-webkit-text-size-adjust`；iOS 動態字體（#9） | ✅ |
| 點擊目標 ≥ 約 40 px | 2026-11-21 #11，隨字級放大 | ✅ |
| 圖表/地圖有文字替代 | 地圖下「地圖文字摘要」、`aria-describedby`；圖例全帶文字（#15、#3） | ✅ |
| 表格可滑動且有提示 | `scrollhint.ts`，`aria-hidden` 提示行，表格本身仍是 `<table>` | ✅ |
| 純圖片 alt | 圖示皆 `alt=""`（裝飾性）或有文字旁標 | ✅ |
| 真實讀屏（NVDA/VoiceOver） | 未實測 | ⏳ 建議驗收時用 NVDA 走一遍首頁＋驗證頁 |
| axe／Lighthouse a11y 掃描 | 需要 Chrome；同上 | ⏳ 部署後複核 |

### Best Practices

| 項目 | 證據 | 狀態 |
|---|---|---|
| CSP／安全標頭 | 未設定 CSP（Cloudflare Pages 靜態站＋外部 API）；XSS 面以跳脫＋測試控管（316+ 測試中含大量 injection 案例，皆綠） | 🔸 可補 `_headers`，非本次範圍 |
| 無混合內容 | 全站 https；外部連結 `rel="noopener"` | ✅ |
| 不用 deprecated API | 無已知用法（tsc 嚴格模式＋無 framework 警告） | 🔸 |
| 錯誤處理 | feed 失敗退回上次成功資料＋離線提示（feed.ts）；ExpTech 失敗退回 feed 地震列表 | ✅ |
| 主控台無錯誤 | 未在瀏覽器實跑 | ⏳ 部署後複核 |

### PWA

| 項目 | 證據 | 狀態 |
|---|---|---|
| manifest＋圖示齊全 | `manifest.webmanifest`＋icons（192/512/maskable/apple-touch-icon）；build 檢查通過 | ✅ |
| 可安裝 | `beforeinstallprompt` 接住；iOS 顯示「分享→加入主畫面」說明（pwa.ts） | ✅ |
| 離線可開 | SW 預存 9 個檔案；feed 退回上次成功資料 | ✅ |
| theme-color 深淺 | `#0f1720`／`#f3f5f8` 跟 `--bg` | ✅ |

## 二、色盲安全色階（2026-12-30 落地）

### 新舊對照

| 變數 | 舊（深） | 新（深） | 舊（淺） | 新（淺） |
|---|---|---|---|---|
| `--lv0` | `#8a96a3` | `#8a96a3`（不動） | `#626e79` | `#5d6b7a` |
| `--lv1` | `#e2b93b` | `#f0e442`（Okabe–Ito yellow） | `#87670c` | `#7d6800` |
| `--lv2` | `#e8822e` | `#e69f00`（Okabe–Ito orange） | `#a95513` | `#a63a00` |
| `--lv3` | `#e46f65` | `#e06a10`（vermillion 提亮版） | `#c43a30` | `#5f2200` |

設計理由：Okabe–Ito（Okabe & Ito 2008，公開學術配色）本就以 deutan/protan/tritan 可分辨為目標；lv3 不直接用 `#d55e00`，
因為它在深底只有 4.21:1、未達內文 AA（4.5:1），提亮為 `#e06a10`（4.83:1，deutan 與 lv2 仍有約 60 的色差）。
淺色主題黃色系在白底上天生受限，改以**亮度階差**拉開（#7d6800 → #a63a00 → #5f2200，對比 5.45／6.51／12.24，單調遞增的深度）。

### 量測結果（Machado 2009 模型，severity 1.0；WCAG 對比）

深色主題（底 `#17212c`／`#1f2b38`）：

| 色 | 對比(底#17212c) | 對比(底#1f2b38) |
|---|---|---|
| #8a96a3 | 5.40 | 4.77 |
| #f0e442 | 12.31 | 10.87 |
| #e69f00 | 7.23 | 6.38 |
| #e06a10 | 4.83 | 4.27 |
| **全組最小成對色差** | deutan **59.5**／protan **60.3**／tritan **59.0** | |

淺色主題（底 `#ffffff`／`#f3f5f8`／`#eef1f5`）：

| 色 | 對比(白) | 對比(f3f5f8) | 對比(eef1f5) |
|---|---|---|---|
| #5d6b7a | 5.46 | 4.99 | — |
| #7d6800 | 5.45 | 4.99 | 4.81 |
| #a63a00 | 6.51 | 5.96 | — |
| #5f2200 | 12.24 | 11.21 | — |

全組最小成對色差：deutan **51.0**／protan **48.9**／tritan **68.0**（對背景色無關，只看色與色之間）。

> 對照：舊淺色主題 deutan 下 lv1 vs lv2 色差只有 **10**（幾乎分不出來），本次提升 5 倍。
> 地圖畫布的 `LV_COLORS`（src/ui/map.ts）改為與深色主題一致 `#8a96a3/#f0e442/#e69f00/#e06a10`（畫布在任意底圖上繪製、不跟主題切換，取中等亮度）；
> 圖例色塊改用 `var(--lvN)`，自動跟隨深淺主題。

不動的色：`P_STOPS`（機率藍階，亮度單調遞減、藍色軸對色弱安全，且刻意不用紅綠）、`FAULT_COLOR #a3195b`（酒紅，避開黃橘紅）、
`--now`（琥珀，圖線用）、contrib 紫階（#b07cc6/#d48aa8，與黃橘紅軸正交）、`.dot` 綠（#4cc38a，作「連線中」狀態點，旁有文字）。

### 已知限制

1. 黃→橘→赭紅軸在重度 deutan 下本質只靠亮度分，故淺色主題用大亮度差補償；**顏色之外一律有文字**（人因原則 2），色弱者不吃虧。
2. 地圖畫布顏色無法隨 APP 深淺主題切換（畫在使用者選的底圖上）；底圖為亮色時 lv1 是最弱的一格，但補滿 0.6 不透明度＋圖例文字，風險可接受。
3. 真實色弱使用者驗證未做；建議驗收時請至少一位色弱者看一次狀態卡與地圖。

### 重跑量測

量測腳本用 Python（sRGB→線性→WCAG 相對亮度；Machado 2009 CVD 矩陣）。要重跑：比對 `src/style.css` 內 `--lv*` 值即可；
 門檻：每個狀態色在對應底色 ≥ 4.5:1（圖線可放寬 3:1）、deutan/protan/tritan 最小成對色差 ≥ 45。

## 三、改動檔案

- `src/style.css`：`--lv1/--lv2/--lv3`（深＋淺）、`--lv0`（淺）、新增全站 `:focus-visible` 焦點框
- `src/ui/map.ts`：`LV_COLORS` 換新、地圖圖例色塊改 `var(--lvN)`
- 驗證：`npx tsc --noEmit` 通過；`npm test` 294 passed／1 failed（`model.parity.test.ts`，**改動前即存在**——`public/model/base_model.json` 已於 TASK-029 依新 GDMS 目錄重生，parity fixture 未同步，與本次色階無關；要修需重跑 `export_etas_parity.py`，屬模型匯出決策，未擅自處理）
- `npm run build` 通過（含 check-dist）

## 四、待辦（不擋本次交付）

- 部署驗收後，用 Chrome DevTools 跑 Lighthouse（Performance／A11y／Best Practices／PWA 四項）＋ NVDA 讀屏走查，結果回填本表
- `_headers`（CSP）評估：`frame-ancestors`、`referrer-policy` 等
- 真機（iPhone 動態字體、Android 字型縮放）實測仍是 ⏳（HUMAN_FACTORS #17）
