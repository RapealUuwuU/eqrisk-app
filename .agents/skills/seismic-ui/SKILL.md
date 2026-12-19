---
name: seismic-ui
description: Rules for any UI change in earthquake-risk-app (copy, colours, legends, layout). Use before editing src/ui/*, src/format.ts or src/style.css.
---

# 臺灣地震風險評估 APP 的介面規範

依據 `docs/HUMAN_FACTORS.md`（2026-11-21 人因檢查）與 `docs/DESIGN.md` 的定案決策。改介面前先照這幾條檢查。

1. **數字和文字說同一件事**：「約 X 倍」必須是實際值四捨五入（`ratioText`）；不為了好看改寫。小於 1/1.5 標「低於平常」並說明不代表比較安全。
2. **顏色之外一定有文字**：狀態、圖例都要有文字與門檻（色弱、黑白列印都看得懂）。
3. **不說「安全」、不用綠色**；首頁不放醒目警示（事實性的資料時間可以用淡色一行字）。
4. **時間分清楚**：「更新時間」和「資料時間（正式目錄到哪天）」分開寫。
5. **使用者不用調設定**：字級一律 rem（跟系統／iOS 動態字體），最小 12 px；深淺色跟 `prefers-color-scheme`；尊重 `prefers-reduced-motion`；375 px 與 130% 字級不能水平溢出；點擊目標約 40–44 px。
6. **色階**：不用彩虹（jet）色階；機率用單色漸層（目前藍→深紫，對數刻度）、狀態用既有 `--lv0..--lv3`；圖例端點與倍率要從色階計算，不要手寫。
7. **數字欄**用 `font-variant-numeric: tabular-nums`，避免切換時跳動。
8. **不要**把 Vite＋TypeScript 專案改成 index.html／css／js 的扁平結構（會壞建置與部署）；12/6 凍結後只修錯，不改會影響數字的東西。

改完：`npx vitest run`、`npm run build`，並在 375 px、深淺色、130% 字級下看過畫面。
