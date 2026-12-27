// 暫時地震資料的網址（依序嘗試，一個失敗就換下一個）。兩個都讀同一份 Cloudflare KV：
//   主要：Cloudflare Worker（worker/，每 5 分鐘輪流抓 USGS 與 CWA 兩種有感報告）
//   備援：Cloudflare Pages 上的 Pages Function（functions/v1/events.json.ts），和網頁同一個網域
// 建置時可用 VITE_EVENTS_URLS（逗號分隔）換掉，例如本機測試 `wrangler dev` 時。
// 部署到別的帳號（workers.dev 子網域或 Pages 專案名稱不同）時，改這裡並重新建置。
export const DEFAULT_EVENTS_URLS = [
  "https://eqrisk-events.i-can-predict-quakes.workers.dev/v1/events.json",
  "https://eqrisk-app.pages.dev/v1/events.json",
];

export const EVENTS_URLS: string[] = (import.meta.env.VITE_EVENTS_URLS || DEFAULT_EVENTS_URLS.join(","))
  .split(",")
  .map((s: string) => s.trim())
  .filter(Boolean);

/** 靜態模型檔（破專題 app/export_base_model.py 產生，隨網頁部署、由 service worker 預存） */
export const MODEL_URL = `${import.meta.env.BASE_URL}model/base_model.json`;
