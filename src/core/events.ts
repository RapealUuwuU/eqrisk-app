// 暫時地震資料（正式目錄之後的 CWA 有感報告＋USGS）：Worker 的輸出格式，以及手機端的去重。
// Worker（worker/src/）與 APP 共用這個檔案，格式只有這一份。
//
// 去重的規則和破專題 app/live_update.py 的 merge_sources 相同：USGS 與 CWA 相差 ≤ 10 秒且距離 ≤ 75 km
// 視為同一個地震，只留 CWA（規模尺度和正式目錄一致）。

export type ProvSource = "CWA" | "USGS";

/** Worker 累積的一筆暫時事件。time 為 UTC 的 ISO 8601（到毫秒），深度缺值為 null（當成淺層） */
export interface StoredEvent {
  /** CWA：「資料集:地震編號」（例 E-A0015-001:115080）；USGS：事件編號（例 us7000tva4） */
  id: string;
  source: ProvSource;
  time: string;
  lat: number;
  lon: number;
  depth: number | null;
  ml: number;
  /** 最後一次被抓到的時間 */
  fetched_at: string;
}

/** 單一資料來源的抓取狀態 */
export interface SourceStatus {
  /** false＝沒有設定（例如沒有 CWA 金鑰），不抓 */
  enabled: boolean;
  label: string;
  last_try_at: string | null;
  last_ok_at: string | null;
  /** 最近一次失敗的原因；成功時為 null */
  error: string | null;
  /** 最近一次成功時回傳的筆數 */
  n_last: number;
  /** CWA 每個資料集只回傳最新 16 筆：回滿 16 筆、而且全都比上次成功抓取還新時，中間可能有報告來不及抓到 */
  cap_hit: boolean;
}

/** GET /v1/events.json 的內容 */
export interface EventsDoc {
  version: 1;
  /** 這份回應產生的時間 */
  generated_at: string;
  /** 所有啟用的資料來源中，最近一次抓取成功的時間；從沒成功過為 null */
  updated_at: string | null;
  /** Worker 設定的正式目錄結束時間（USGS 從這裡開始抓） */
  catalog_end: string;
  sources: Record<string, SourceStatus>;
  events: StoredEvent[];
}

export const MATCH_S = 10.0;
export const MATCH_KM = 75.0;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const p1 = lat1 * r, p2 = lat2 * r;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371.0 * Math.asin(Math.sqrt(Math.min(Math.max(a, 0), 1)));
}

/** 把 ISO 時間換成 1970 起算的微秒（毫秒精度） */
export const isoToUs = (s: string) => Date.parse(s) * 1000;

/**
 * live_update.merge_sources：USGS 與 CWA 重複的事件只留 CWA。回傳 CWA 在前、依時間排序（同時間保持原順序）。
 * 時間比較用到毫秒（和 Python 的 datetime64[ms] 相同）。
 */
export function mergeSources<T extends { source: ProvSource; t: number; lat: number; lon: number }>(prov: T[]): T[] {
  const cwa = prov.filter((e) => e.source === "CWA");
  let usgs = prov.filter((e) => e.source === "USGS");
  if (cwa.length && usgs.length) {
    const ms = (us: number) => Math.floor(us / 1000) / 1000; // 秒（取到毫秒）
    usgs = usgs.filter((u) => {
      const tu = ms(u.t);
      return !cwa.some((c) => Math.abs(ms(c.t) - tu) <= MATCH_S && haversineKm(u.lat, u.lon, c.lat, c.lon) <= MATCH_KM);
    });
  }
  return [...cwa, ...usgs].sort((a, b) => a.t - b.t);
}
