// 事後對答案紀錄（#/log，P1，2026-11-24）：每一則氣象署地震報告發生前，模型對震央附近說了什麼。
//
// 資料由破專題 app/export_verify_log.py 產生，放在 public/verify-log/（點開 #/log 才下載）：
// - index.json：{ rule, summary, columns, rows }，rows 是欄位陣列（省檔案大小）
// - curves/<年>.json：M5 以上每一則的倍數／機率時間曲線（點開那一則才下載那一年）
// 和回放同一套模型與參數，用事後整理的目錄重算，不是當時真的發布的數字（畫面要寫）。

export interface LogRow {
  id: number;
  /** 發震時間 UTC ISO */
  t: string;
  lat: number;
  lon: number;
  ml: number;
  dep: number | null;
  /** 最大震度（"4"、"5弱"…），沒有就 null */
  int: string | null;
  /** 氣象署編號（有編號的報告）；小區域有感地震是「小區域有感地震」 */
  no: string | null;
  place: string | null;
  train: boolean;
  provisional: boolean;
  outside: boolean;
  hasCurve: boolean;
  /** 主震的 id（Gardner–Knopoff 時空窗內、之前有更大的地震）；不是餘震就是 null */
  parent: number | null;
  r7d: number | null;
  r1d: number | null;
  r1h: number | null;
  r10m: number | null;
  p1h: number | null;
  p10m: number | null;
  pbg1h: number | null;
  bg1h: number | null;
  /** 對照組：同一地點、隨機時間的倍數 */
  rc: number | null;
  /** 匯出之後的新地震，由手機現算（src/core/livelog.ts） */
  live?: boolean;
}

export interface LogRule {
  radius_km: number;
  horizon_days: number;
  hit_ratio: number;
  levels: number[];
  train_end: string;
  kappa: number;
}

export interface VerifyLog {
  generated_at: string;
  catalog_end: string;
  model_version: string | null;
  rule: LogRule;
  curveOffsetsH: number[];
  rows: LogRow[];
  byId: Map<number, LogRow>;
  /** 手機現算加進來的新地震筆數（src/core/livelog.ts） */
  liveCount?: number;
  /** 匯出紀錄的最後一筆地震時間（手機現算從這之後開始） */
  liveSince?: string;
}

/** 曲線上的一點：[相對發震時間（小時）, 倍數, 機率] */
export type CurvePoint = [number, number | null, number];

const TIMEOUT_MS = 15_000;
const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const numOrNull = (x: unknown): number | null => (fin(x) ? x : null);
const strOrNull = (x: unknown, max = 60): string | null => (typeof x === "string" && x.length > 0 && x.length <= max ? x : null);

/** 檢查並轉換；壞掉的列丟掉，全部壞掉才丟出錯誤 */
export function validateVerifyLog(raw: unknown): VerifyLog {
  if (!raw || typeof raw !== "object") throw new Error("對答案紀錄格式不對");
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) throw new Error("對答案紀錄的版本不對");
  const cols = Array.isArray(r.columns) ? (r.columns as unknown[]).map(String) : [];
  const at = (name: string) => cols.indexOf(name);
  const need = ["id", "t", "lat", "lon", "ml", "flags"];
  if (need.some((n) => at(n) < 0)) throw new Error("對答案紀錄缺少欄位");
  const ix = Object.fromEntries(["id", "t", "lat", "lon", "ml", "dep", "int", "no", "place", "flags", "parent",
    "r7d", "r1d", "r1h", "r10m", "p1h", "p10m", "pbg1h", "bg1h", "rc"].map((n) => [n, at(n)]));
  const get = (row: unknown[], n: string) => (ix[n] >= 0 ? row[ix[n]] : undefined);
  const rows: LogRow[] = [];
  for (const x of Array.isArray(r.rows) ? r.rows : []) {
    if (!Array.isArray(x)) continue;
    const id = get(x, "id"), t = get(x, "t"), lat = get(x, "lat"), lon = get(x, "lon"), ml = get(x, "ml");
    if (!fin(id) || typeof t !== "string" || Number.isNaN(Date.parse(t)) || !fin(lat) || !fin(lon) || !fin(ml)) continue;
    const flags = typeof get(x, "flags") === "string" ? (get(x, "flags") as string) : "";
    rows.push({
      id, t, lat, lon, ml, dep: numOrNull(get(x, "dep")), int: strOrNull(get(x, "int"), 4), no: strOrNull(get(x, "no"), 12),
      place: strOrNull(get(x, "place"), 60), train: flags.includes("T"), provisional: flags.includes("P"),
      outside: flags.includes("X"), hasCurve: flags.includes("C"), parent: numOrNull(get(x, "parent")),
      r7d: numOrNull(get(x, "r7d")), r1d: numOrNull(get(x, "r1d")), r1h: numOrNull(get(x, "r1h")), r10m: numOrNull(get(x, "r10m")),
      p1h: numOrNull(get(x, "p1h")), p10m: numOrNull(get(x, "p10m")), pbg1h: numOrNull(get(x, "pbg1h")),
      bg1h: numOrNull(get(x, "bg1h")), rc: numOrNull(get(x, "rc")),
    });
  }
  if (!rows.length) throw new Error("對答案紀錄是空的");
  rows.sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
  const rule = (r.rule ?? {}) as Record<string, unknown>;
  const offs = Array.isArray(r.curve_offsets_h) ? (r.curve_offsets_h as unknown[]).filter(fin) : [];
  return {
    generated_at: typeof r.generated_at === "string" ? r.generated_at : "",
    catalog_end: typeof r.catalog_end === "string" ? r.catalog_end : "",
    model_version: typeof r.model_version === "string" ? r.model_version : null,
    rule: {
      radius_km: fin(rule.radius_km) ? rule.radius_km : 50, horizon_days: fin(rule.horizon_days) ? rule.horizon_days : 3,
      hit_ratio: fin(rule.hit_ratio) ? rule.hit_ratio : 1.5,
      levels: Array.isArray(rule.levels) ? (rule.levels as unknown[]).filter(fin) : [1.5, 3, 10],
      train_end: typeof rule.train_end === "string" ? rule.train_end : "2015-01-01", kappa: fin(rule.kappa) ? rule.kappa : 1,
    },
    curveOffsetsH: offs,
    rows,
    byId: new Map(rows.map((x) => [x.id, x])),
  };
}

/**
 * 這一則「判定用」的倍數：主震看 1 小時前；餘震看 10 分鐘前（1 小時前主震常常還沒發生，
 * 10 分鐘前＝即時 APP 最近一次更新，才是「主震後模型有沒有跟上」）。
 */
export function verdictRatio(r: LogRow): number | null {
  return r.parent !== null ? r.r10m : r.r1h;
}

async function getJson(url: string, fetchFn: typeof fetch): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { signal: ctrl.signal, cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function loadVerifyLog(fetchFn: typeof fetch = fetch): Promise<VerifyLog> {
  return validateVerifyLog(await getJson("./verify-log/index.json", fetchFn));
}

const curveCache = new Map<string, Promise<Record<string, CurvePoint[]>>>();

/** 某一則的時間曲線（同一年的一起下載、快取） */
export async function loadCurve(row: LogRow, fetchFn: typeof fetch = fetch): Promise<CurvePoint[] | null> {
  if (!row.hasCurve) return null;
  const y = String(new Date(row.t).getUTCFullYear());
  if (!/^\d{4}$/.test(y)) return null;
  let p = curveCache.get(y);
  if (!p) {
    p = getJson(`./verify-log/curves/${y}.json`, fetchFn) as Promise<Record<string, CurvePoint[]>>;
    curveCache.set(y, p);
    p.catch(() => curveCache.delete(y));
  }
  const all = await p;
  const pts = all?.[String(row.id)];
  if (!Array.isArray(pts)) return null;
  return pts.filter((q): q is CurvePoint => Array.isArray(q) && fin(q[0]) && (q[1] === null || fin(q[1])) && fin(q[2]));
}
