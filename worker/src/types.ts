// Worker 執行環境用到的型別（只寫這裡用到的部分，不另外安裝 @cloudflare/workers-types）。

/** Cloudflare KV（只用 get／put） */
export interface KV {
  get(key: string): Promise<string | null>;
  /** expirationTtl：幾秒後自動刪除（原始回應的每日備份用） */
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

export interface Env {
  /** 累積的暫時事件與抓取狀態（wrangler.toml 的 kv_namespaces） */
  EVENTS: KV;
  /** 中央氣象署開放資料的授權碼（wrangler secret put CWA_API_KEY）；沒設時只抓 USGS */
  CWA_API_KEY?: string;
  /**
   * 正式目錄（GDMS）最後一筆的時間（ISO 8601，UTC）；USGS 從這裡開始抓（worker/wrangler.toml 的 vars）。
   * Pages Function 沒有這個設定，改用 Worker 存在 KV 狀態裡的值。
   */
  CATALOG_END?: string;
}

/** scheduled 事件（cron） */
export interface ScheduledLike {
  scheduledTime: number;
  cron: string;
}
