// 取得最新的 Feed：下載暫時地震資料（Cloudflare Worker，失敗就換備援網址）→ 在手機上算出每格期望數
// （src/data/model.ts）→ 驗證 → 存一份在本機。失敗時依序退回「上次成功的資料」、「只用正式目錄算」、「示意用假資料」。
//
// 為什麼要在執行時驗證：TypeScript 的型別只在編譯時檢查。暫時資料與模型檔都是外部檔案，欄位缺少或型別錯誤時，
// 畫面會在任意位置丟出例外；字串欄位若被塞進 HTML，還可能變成 XSS。所以載入時先檢查一遍，不合格就不用（審查 H1、H2）。
import type { BacktestRow, DataStatus, Feed, RecentEvent } from "./schema";
import { makeMockFeed } from "./mock";
import { buildFeed, ModelError, validateEventsDoc, validateModel, type BaseModel, type Built } from "./model";
import type { HazardInput } from "../core/etas";
import type { EventsDoc } from "../core/events";
import { EVENTS_URLS, MODEL_URL } from "./endpoints";

const CACHE_KEY = "eqrisk.feed";
const FETCH_TIMEOUT_MS = 10_000;
/** 超過這麼久沒更新就標成「已過期」：Worker 每 5 分鐘輪流抓一個來源（每個來源 15 分鐘一次），留約三次失敗的餘裕 */
export const STALE_HOURS = 1;

/** network＝剛下載並算好；cache＝上次成功的資料；base＝暫時資料取不到，只用正式目錄算；mock＝假資料 */
export type FeedOrigin = "network" | "cache" | "base" | "mock";
export interface LoadedFeed {
  feed: Feed;
  origin: FeedOrigin;
  /** 無法取得最新資料的原因（給 ⓘ 頁顯示）；成功時為 null（主要網址失敗、備援成功時寫主要網址的原因） */
  error: string | null;
  /** 這次在手機上計算花的時間（毫秒）；沒有計算時為 null */
  computeMs: number | null;
  /** 暫時資料是從哪個網址取得的（"主要"、"備援"）；沒有取得時為 null */
  via: string | null;
}

export class FeedError extends Error {}
class HttpError extends Error {}

const SOURCES: readonly RecentEvent["source"][] = ["GDMS", "CWA", "USGS"];
const fail = (msg: string): never => {
  throw new FeedError(msg);
};
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === "string";
const isTime = (x: unknown): x is string => isStr(x) && !Number.isNaN(Date.parse(x));
const obj = (x: unknown, where: string): Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : fail(`${where} 不是物件`);
const arr = (x: unknown, where: string): unknown[] => (Array.isArray(x) ? x : fail(`${where} 不是陣列`));
const num = (x: unknown, where: string, min = -Infinity, max = Infinity): number =>
  isNum(x) && x >= min && x <= max ? x : fail(`${where} 不是 ${min}～${max} 之間的數字`);
const nums = (x: unknown, where: string, len: number, min = -Infinity) => {
  const a = arr(x, where);
  if (a.length !== len) fail(`${where} 長度應為 ${len}，實際 ${a.length}`);
  return a.map((v, i) => num(v, `${where}[${i}]`, min));
};

/** 檢查 feed 的格式與數值範圍，回傳只含已知欄位的乾淨物件；不合格就丟出 FeedError */
export function validateFeed(raw: unknown): Feed {
  const f = obj(raw, "feed");
  if (f.version !== 1) fail(`不支援的版本 ${String(f.version)}`);
  if (typeof f.mock !== "boolean") fail("mock 不是布林值");
  if (!isTime(f.issued_at)) fail("issued_at 不是時間");
  const g = obj(f.grid, "grid");
  const grid = {
    lat_min: num(g.lat_min, "grid.lat_min", -90, 90), lat_max: num(g.lat_max, "grid.lat_max", -90, 90),
    lon_min: num(g.lon_min, "grid.lon_min", -180, 180), lon_max: num(g.lon_max, "grid.lon_max", -180, 180),
    deg: num(g.deg, "grid.deg", 1e-3, 10),
  };
  if (grid.lat_max <= grid.lat_min || grid.lon_max <= grid.lon_min) fail("grid 範圍不合理");
  const p = obj(f.params, "params");
  const params = {
    b: num(p.b, "params.b", 0.3, 2),
    m_ref: num(p.m_ref, "params.m_ref", 0, 9),
    kappa: p.kappa === undefined ? 1 : num(p.kappa, "params.kappa", 1, 20),
  };
  const horizons = arr(f.horizons_days, "horizons_days").map((v, i) => num(v, `horizons_days[${i}]`, 1e-6));
  if (horizons.length < 2 || horizons.some((h, i) => i > 0 && h <= horizons[i - 1])) fail("horizons_days 必須遞增");
  const c = obj(f.cells, "cells");
  const lat = arr(c.lat, "cells.lat").map((v, i) => num(v, `cells.lat[${i}]`, grid.lat_min, grid.lat_max));
  const lon = nums(c.lon, "cells.lon", lat.length).map((v, i) => num(v, `cells.lon[${i}]`, grid.lon_min, grid.lon_max));
  if (lat.length === 0) fail("cells 是空的");
  const matrix = (x: unknown, name: string) => {
    const rows = arr(x, name);
    if (rows.length !== lat.length) fail(`${name} 列數應為 ${lat.length}`);
    return rows.map((r, i) => nums(r, `${name}[${i}]`, horizons.length, 0));
  };
  const ds = obj(f.data_status, "data_status");
  const under = obj(ds.undercount_by_horizon, "data_status.undercount_by_horizon");
  const data_status: DataStatus = {
    catalog_end: isTime(ds.catalog_end) ? ds.catalog_end : fail("data_status.catalog_end 不是時間"),
    gap_days: num(ds.gap_days, "data_status.gap_days", 0),
    n_provisional: num(ds.n_provisional, "data_status.n_provisional", 0),
    sources: arr(ds.sources, "data_status.sources").map((s, i) => (isStr(s) ? s : fail(`data_status.sources[${i}] 不是字串`))),
    undercount_by_horizon: Object.fromEntries(
      Object.entries(under).map(([k, v]) => [isNum(+k) ? k : fail(`undercount 的鍵 ${k} 不是數字`), num(v, `undercount[${k}]`, 0, 1)]),
    ),
  };
  // 資料來源的提醒（手機端計算時產生；舊 feed、歷史回放沒有）。只當純文字顯示，限制長度與筆數
  if (ds.warnings !== undefined)
    data_status.warnings = arr(ds.warnings, "data_status.warnings").slice(0, 12)
      .map((w, i) => (isStr(w) ? w.slice(0, 300) : fail(`data_status.warnings[${i}] 不是字串`)));
  const recent: RecentEvent[] = arr(f.recent, "recent").map((x, i) => {
    const e = obj(x, `recent[${i}]`);
    const source = SOURCES.find((s) => s === e.source) ?? fail(`recent[${i}].source 不在允許的清單內`);
    return {
      time: isTime(e.time) ? e.time : fail(`recent[${i}].time 不是時間`),
      lat: num(e.lat, `recent[${i}].lat`, -90, 90), lon: num(e.lon, `recent[${i}].lon`, -180, 180),
      depth_km: num(e.depth_km, `recent[${i}].depth_km`, -10, 1000), ml: num(e.ml, `recent[${i}].ml`, -2, 10), source,
    };
  });
  const backtest: BacktestRow[] = arr(f.backtest, "backtest").map((x, i) => {
    const r = obj(x, `backtest[${i}]`);
    return {
      m: num(r.m, `backtest[${i}].m`, 0, 10), horizon_days: num(r.horizon_days, `backtest[${i}].horizon_days`, 0),
      auc: num(r.auc, `backtest[${i}].auc`, 0, 1), ratio: num(r.ratio, `backtest[${i}].ratio`, 0),
      n_events: num(r.n_events, `backtest[${i}].n_events`, 0),
    };
  });
  return {
    version: 1, mock: f.mock as boolean, issued_at: f.issued_at as string, grid, params, horizons_days: horizons,
    cells: { lat, lon }, n_full: matrix(f.n_full, "n_full"), n_bg: matrix(f.n_bg, "n_bg"), data_status, recent, backtest,
  };
}

/** 發布時間距今超過 STALE_HOURS 就算過期（假資料不算） */
export function staleHours(feed: Feed, now = Date.now()): number | null {
  if (feed.mock) return null;
  const h = (now - Date.parse(feed.issued_at)) / 36e5;
  return h > STALE_HOURS ? h : null;
}

/** 上次成功下載的資料（沒有或格式不對就回傳 null） */
export function cachedFeed(storage: Pick<Storage, "getItem"> | null = safeStorage()): Feed | null {
  try {
    const text = storage?.getItem(CACHE_KEY);
    return text ? validateFeed(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

function safeStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

async function getJson(fetchFn: typeof fetch, url: string, cache: RequestCache): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { cache, signal: ctrl.signal });
    if (!res.ok) throw new HttpError(`伺服器回應 HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function reason(e: unknown): string {
  if (e instanceof FeedError || e instanceof ModelError) return `資料格式錯誤：${e.message}`;
  if (e instanceof HttpError) return e.message;
  if (e instanceof SyntaxError) return "資料格式錯誤：不是 JSON";
  if (e instanceof Error && e.name === "AbortError") return "連線逾時";
  return "無法連線";
}

const urlLabel = (k: number) => (k === 0 ? "主要" : k === 1 ? "備援" : `備援 ${k}`);

/** 模型檔（隨網頁部署、由 service worker 預存）只需要載入一次；失敗了下次重試 */
let modelCache: { url: string; fetchFn: typeof fetch; promise: Promise<BaseModel> } | null = null;
function loadModel(fetchFn: typeof fetch, url: string): Promise<BaseModel> {
  if (modelCache && modelCache.url === url && modelCache.fetchFn === fetchFn) return modelCache.promise;
  const promise = getJson(fetchFn, url, "default").then(validateModel);
  const entry = { url, fetchFn, promise };
  modelCache = entry;
  promise.catch(() => {
    if (modelCache === entry) modelCache = null;
  });
  return promise;
}

/**
 * 最近一次在手機上算 Feed 的輸入（貢獻因子用）。只在 issued_at 和畫面上的 Feed 相同時才能用：
 * 快取、歷史回放、假資料都沒有輸入，畫面上就不顯示貢獻因子。
 */
export let lastHazard: { input: HazardInput; t0us: number; issued_at: string } | null = null;

/** 最近一次手機計算用的模型檔與暫時地震資料（事後對答案要用同一份算新地震） */
export let lastSources: { model: BaseModel; doc: EventsDoc | null } | null = null;

function remember(built: Built, model: BaseModel, doc: EventsDoc | null): void {
  lastSources = { model, doc };
  lastHazard = built.input && built.t0us !== undefined ? { input: built.input, t0us: built.t0us, issued_at: built.feed.issued_at } : null;
}

/**
 * 取得最新資料：模型檔＋暫時地震（依序試 urls，一個失敗就換下一個）→ 在手機上算出 Feed。
 * 都失敗時退回上次成功的資料；連上次的都沒有，就只用正式目錄算（data_status.warnings 寫明近期地震沒有算進去）；
 * 模型檔也載入不了才用示意用假資料。fetchFn、storage、urls、now 可以替換，方便測試。
 */
export async function loadFeed(
  fetchFn: typeof fetch = fetch,
  storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage(),
  urls: readonly string[] = EVENTS_URLS,
  modelUrl: string = MODEL_URL,
  now: () => number = Date.now,
): Promise<LoadedFeed> {
  const errors: string[] = [];
  let model: BaseModel | null = null;
  try {
    model = await loadModel(fetchFn, modelUrl);
  } catch (e) {
    errors.push(`模型檔：${reason(e)}`);
  }
  if (model) {
    for (const [k, url] of urls.entries()) {
      try {
        const doc = validateEventsDoc(await getJson(fetchFn, url, "no-cache"));
        if (!doc.updated_at) throw new FeedError("伺服器還沒有成功抓到任何地震資料");
        const built = buildFeed(model, doc, now());
        const feed = validateFeed(built.feed);
        remember(built, model, doc);
        try {
          storage?.setItem(CACHE_KEY, JSON.stringify(feed));
        } catch {
          /* 存不了（無痕模式、空間不足）也沒關係，下次重新下載 */
        }
        return { feed, origin: "network", error: errors.length ? errors.join("；") : null, computeMs: built.computeMs, via: urlLabel(k) };
      } catch (e) {
        errors.push(`${urlLabel(k)}網址：${reason(e)}`);
      }
    }
  }
  const error = errors.join("；") || "原因不明";
  const cached = cachedFeed(storage);
  if (cached && !cached.mock) return { feed: cached, origin: "cache", error, computeMs: null, via: null };
  if (model) {
    try {
      const built = buildFeed(model, null, now());
      remember(built, model, null);
      return { feed: validateFeed(built.feed), origin: "base", error, computeMs: built.computeMs, via: null };
    } catch (e) {
      errors.push(`計算：${reason(e)}`);
    }
  }
  return { feed: makeMockFeed(), origin: "mock", error: errors.join("；"), computeMs: null, via: null };
}
