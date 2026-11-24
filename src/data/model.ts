// 在手機上組出 feed：靜態模型檔（base_model.json，隨網頁部署）＋ Worker 給的暫時地震（events.json）→ Feed。
//
// 步驟和破專題 app/live_update.py 的 update ＋ app/export_feed.py 的 build_feed 相同：
//   1. 發布時間 t0＝暫時資料最後更新時間取到 15 分鐘（沒有暫時資料時用現在）。
//   2. 暫時事件：正式目錄之後、t0 之前、在網格範圍內，CWA／USGS 去重（provisional_and_events）。
//   3. 每格期望數：正式目錄的每格事件數＋最後一年的事件＋暫時事件，用 src/core/etas.ts 算（compute_hazard）。
//   4. 資料狀態、缺口造成的低估（查表）、近期地震列表：照 build_feed 的欄位與四捨五入。
// 對照測試：src/data/model.parity.test.ts（答案由破專題 app/export_etas_parity.py 產生）。
import type { DataStatus, Feed, RecentEvent } from "./schema";
import { computeHazard, makeCatalog, cellFlat, DAY_US, type EtasParams, type GridDef, type HazardInput, type QuakeIn } from "../core/etas";
import { isoToUs, mergeSources, type EventsDoc, type ProvSource, type StoredEvent } from "../core/events";

export class ModelError extends Error {}

export interface BaseModel {
  version: 1;
  model_version: string | null;
  catalog_end: string;
  catalog_end_us: number;
  base_issued_at: string;
  grid: GridDef;
  params: EtasParams;
  mu_bg_only: number;
  horizons_days: number[];
  calibration_full: number[];
  calibration_bg: number[];
  catalog: { t_start_us: number; n_events: number; counts: number[] };
  events: { t_us: number[]; lat: number[]; lon: number[]; ml: number[]; depth: (number | null)[] };
  feed: {
    grid: Feed["grid"];
    params: Feed["params"];
    cells: Feed["cells"];
    catalog_source: string;
    source_names: Record<string, string>;
    recent_days: number;
    recent_min_ml: number;
    recent_max: number;
    recent: (RecentEvent & { t_us: number })[];
    backtest: Feed["backtest"];
  };
  gap: { proxy_ml: number; step_days: number; max_days: number; keys: string[]; ratio: number[][] };
}

const fail = (msg: string): never => {
  throw new ModelError(msg);
};
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const numArr = (x: unknown, where: string, len?: number): number[] => {
  if (!Array.isArray(x) || (len !== undefined && x.length !== len) || !x.every(isNum)) fail(`${where} 格式不對`);
  return x as number[];
};

/** 檢查模型檔的格式（隨網頁部署，但版本不一致或檔案壞掉時要能明確報錯，而不是算出奇怪的數字） */
export function validateModel(raw: unknown): BaseModel {
  const m = raw as BaseModel;
  if (!m || typeof m !== "object" || m.version !== 1) fail("模型檔版本不對");
  const h = numArr(m.horizons_days, "horizons_days");
  if (h.length < 2 || h.some((v, i) => i > 0 && v <= h[i - 1])) fail("horizons_days 必須遞增");
  numArr(m.calibration_full, "calibration_full", h.length);
  numArr(m.calibration_bg, "calibration_bg", h.length);
  for (const k of ["m_ref", "mu", "K", "alpha", "c", "p", "sigma_bg", "sigma_st", "d_frac", "deep_km", "young_days",
    "boost_amp", "floor_frac", "lookback_days"] as const)
    if (!isNum(m.params?.[k])) fail(`params.${k} 不是數字`);
  if (!isNum(m.mu_bg_only) || !isNum(m.catalog_end_us) || !isNum(m.catalog?.t_start_us)) fail("模型檔缺少必要的數字");
  const n = m.feed?.cells?.lat?.length ?? 0;
  if (!n || numArr(m.catalog.counts, "catalog.counts").length !== n) fail("每格事件數的長度和格數不一致");
  const ne = numArr(m.events?.t_us, "events.t_us").length;
  numArr(m.events.lat, "events.lat", ne);
  numArr(m.events.lon, "events.lon", ne);
  numArr(m.events.ml, "events.ml", ne);
  if (!Array.isArray(m.events.depth) || m.events.depth.length !== ne) fail("events.depth 長度不對");
  if (!Array.isArray(m.gap?.ratio) || m.gap.ratio.some((r) => numArr(r, "gap.ratio").length !== h.length))
    fail("缺口對照表格式不對");
  return m;
}

// ---------------- Worker 的暫時資料 ----------------

const SOURCES: ProvSource[] = ["CWA", "USGS"];
const isTime = (x: unknown): x is string => typeof x === "string" && !Number.isNaN(Date.parse(x));

/** 檢查 events.json：只留下已知欄位，數值與時間都要合法（壞掉的資料不能直接進計算） */
export function validateEventsDoc(raw: unknown): EventsDoc {
  const d = raw as EventsDoc;
  if (!d || typeof d !== "object" || d.version !== 1) fail("暫時資料的版本不對");
  if (!(d.updated_at === null || isTime(d.updated_at))) fail("updated_at 不是時間");
  if (!isTime(d.catalog_end) || !isTime(d.generated_at)) fail("暫時資料缺少時間欄位");
  if (!Array.isArray(d.events)) fail("events 不是陣列");
  const events: StoredEvent[] = d.events.map((e, i) => {
    if (!e || typeof e !== "object") fail(`events[${i}] 不是物件`);
    const source = SOURCES.find((s) => s === e.source) ?? fail(`events[${i}].source 不允許`);
    if (typeof e.id !== "string" || e.id.length > 64) fail(`events[${i}].id 不對`);
    if (!isTime(e.time) || !isTime(e.fetched_at)) fail(`events[${i}] 的時間不對`);
    if (!isNum(e.lat) || !isNum(e.lon) || !isNum(e.ml) || !(e.depth === null || isNum(e.depth)))
      fail(`events[${i}] 的數值不對`);
    return { id: e.id, source, time: e.time, lat: e.lat, lon: e.lon, depth: e.depth, ml: e.ml, fetched_at: e.fetched_at };
  });
  const sources: EventsDoc["sources"] = {};
  for (const [k, s] of Object.entries(d.sources ?? {})) {
    if (!/^[a-z0-9_]{1,24}$/.test(k) || !s || typeof s !== "object") continue;
    sources[k] = {
      enabled: s.enabled === true, label: typeof s.label === "string" ? s.label.slice(0, 40) : k,
      last_try_at: isTime(s.last_try_at) ? s.last_try_at : null, last_ok_at: isTime(s.last_ok_at) ? s.last_ok_at : null,
      error: typeof s.error === "string" ? s.error.slice(0, 200) : null,
      n_last: isNum(s.n_last) ? s.n_last : 0, cap_hit: s.cap_hit === true,
    };
  }
  return { version: 1, generated_at: d.generated_at, updated_at: d.updated_at, catalog_end: d.catalog_end, sources, events };
}

// ---------------- 數字格式（和 Python 一樣的四捨五入） ----------------

/**
 * Python 的 round(x, nd)：依浮點數的精確值四捨五入，剛好在中間時取偶數（4.25 → 4.2）。
 * JS 的 toFixed 在剛好中間時進位，所以先用 100 位小數的精確展開判斷是不是「剛好在中間」。
 */
export function pyRound(x: number, nd: number): number {
  if (!Number.isFinite(x)) return x;
  const ax = Math.abs(x);
  if (ax >= 1e21) return x;
  const exact = ax.toFixed(100);
  const dot = exact.indexOf(".");
  let r = Number(ax.toFixed(nd));
  if (/^50*$/.test(exact.slice(dot + 1 + nd))) {
    const kept = exact.slice(0, dot + 1 + nd).replace(/\.$/, "");
    const last = Number(kept[kept.length - 1]);
    if (last % 2 === 0) r = Number(kept); // 偶數：不進位
  }
  return x < 0 ? -r : r;
}

/** 15 分鐘取整（live_update 的 ISSUE_STEP） */
export const floor15 = (ms: number) => Math.floor(ms / 900_000) * 900_000;
/** 微秒 → export_feed._iso 的格式（到秒，去掉小數，Z） */
export const isoSec = (us: number) => new Date(Math.floor(us / 1e6) * 1000).toISOString().slice(0, 19) + "Z";

/** 缺口對照表查表（export_base_model.gap_ratio_from_table 的同一個算式）；不能評估時回傳 null */
export function gapRatioAt(gap: BaseModel["gap"], gapDays: number): number[] | null {
  const rows = gap.ratio, step = gap.step_days;
  if (!(gapDays > 0)) return null;
  const x = gapDays / step;
  const k = Math.floor(x);
  if (k >= rows.length - 1) return x === rows.length - 1 ? [...rows[rows.length - 1]] : null;
  const w = x - k;
  return rows[k].map((a, h) => a + (rows[k + 1][h] - a) * w);
}

export function undercountFromTable(model: BaseModel, gapDays: number): Record<string, number> {
  const r = gapRatioAt(model.gap, gapDays);
  if (!r) return {};
  return Object.fromEntries(model.gap.keys.map((k, h) => [k, pyRound(Math.min(Math.max(1.0 - r[h], 0.0), 1.0), 4)]));
}

// ---------------- 組出 Feed ----------------

interface Prov extends QuakeIn {
  source: ProvSource;
  id: string;
}

/** 暫時事件：正式目錄之後、t0 之前、在網格範圍內（含邊界），再去重（live_update.provisional_and_events） */
export function provisionalEvents(model: BaseModel, doc: EventsDoc | null, t0us: number): Prov[] {
  const g = model.grid;
  const prov: Prov[] = (doc?.events ?? [])
    .map((e) => ({ id: e.id, source: e.source, t: isoToUs(e.time), lat: e.lat, lon: e.lon, ml: e.ml,
      depth: e.depth === null ? Number.NaN : e.depth }))
    .filter((e) => e.t > model.catalog_end_us && e.t < t0us && e.lat >= g.lat_min && e.lat <= g.lat_max
      && e.lon >= g.lon_min && e.lon <= g.lon_max);
  return prov.length ? mergeSources(prov) : prov;
}

/** 近期地震列表（export_feed.build_feed 的 recent）。暫時事件先經過舊流程的 CSV（4 位小數、時間到秒）再四捨五入。 */
function recentList(model: BaseModel, prov: Prov[], t0us: number): RecentEvent[] {
  const f = model.feed;
  const lo = t0us - f.recent_days * DAY_US;
  const rows: (RecentEvent & { t_us: number })[] = f.recent.filter((r) => r.t_us < t0us && r.t_us >= lo);
  for (const e of prov) {
    const t = Math.floor(e.t / 1e6) * 1e6;
    const ml = pyRound(e.ml, 4), depth = pyRound(e.depth, 4);
    if (!(t < t0us && t >= lo && ml >= f.recent_min_ml) || !Number.isFinite(depth)) continue;
    rows.push({ t_us: t, time: isoSec(t), lat: pyRound(pyRound(e.lat, 4), 4), lon: pyRound(pyRound(e.lon, 4), 4),
      depth_km: pyRound(depth, 1), ml: pyRound(ml, 1), source: e.source });
  }
  return rows
    .sort((a, b) => b.t_us - a.t_us)
    .slice(0, f.recent_max)
    .map(({ t_us: _t, ...r }) => r);
}

export interface Built {
  feed: Feed;
  /** 這次計算花的時間（毫秒） */
  computeMs: number;
  /** 暫時事件筆數（去重後） */
  nProvisional: number;
  /** 這次計算的輸入與發布時間（貢獻因子要用同一份，才會和畫面上的數字對得起來） */
  input?: HazardInput;
  t0us?: number;
}

const STALE_SOURCE_HOURS = 1;

/** 各資料來源的提醒（沒設定、太久沒有抓成功、回滿上限） */
function sourceWarnings(doc: EventsDoc | null, t0ms: number): string[] {
  if (!doc) return [];
  const out: string[] = [];
  for (const s of Object.values(doc.sources)) {
    if (!s.enabled) {
      out.push(`${s.label}：沒有啟用（${s.error ?? "未設定"}）`);
      continue;
    }
    const ok = s.last_ok_at ? Date.parse(s.last_ok_at) : null;
    if (ok === null) out.push(`${s.label}：還沒有成功抓到資料${s.error ? `（${s.error}）` : ""}`);
    else if ((t0ms - ok) / 36e5 > STALE_SOURCE_HOURS)
      out.push(`${s.label}：已經 ${Math.round((t0ms - ok) / 36e5)} 小時沒有更新成功${s.error ? `（${s.error}）` : ""}`);
    if (s.cap_hit) out.push(`${s.label}：回傳筆數達到上限，可能有較早的報告來不及抓到`);
  }
  return out;
}

/**
 * 靜態模型＋暫時資料 → Feed。doc 為 null（暫時資料完全取不到）時只用正式目錄、發布時間用現在，
 * data_status.warnings 會寫明「近期地震沒有算進去」。
 */
export function buildFeed(model: BaseModel, doc: EventsDoc | null, nowMs = Date.now()): Built {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const t0ms = floor15(doc?.updated_at ? Date.parse(doc.updated_at) : nowMs);
  const t0us = t0ms * 1000;
  if (!(t0us > model.catalog_end_us)) fail("發布時間早於正式目錄的結束時間（手機時間不對？）");
  const g = model.grid, prm = model.params;
  const prov = provisionalEvents(model, doc, t0us);

  const base: QuakeIn[] = model.events.t_us.map((t, i) => ({ t, lat: model.events.lat[i], lon: model.events.lon[i],
    ml: model.events.ml[i], depth: model.events.depth[i] ?? Number.NaN }));
  const catalog = makeCatalog([...base, ...prov], g, prm.m_ref);
  const counts = Float64Array.from(model.catalog.counts);
  for (const e of prov) {
    if (!Number.isFinite(e.ml) || !(e.ml >= prm.m_ref)) continue;
    const flat = cellFlat(g, e.lat, e.lon);
    if (flat >= 0) counts[flat] += 1;
  }
  const input: HazardInput = {
    grid: g, params: prm, muBgOnly: model.mu_bg_only, horizons: model.horizons_days,
    calibrationFull: model.calibration_full, calibrationBg: model.calibration_bg,
    counts, tStart: model.catalog.t_start_us, catalog,
  };
  const { nFull, nBg } = computeHazard(input, t0us);

  const gapDays = Math.max((t0us - model.catalog_end_us) / DAY_US, 0.0);
  const byCount = new Map<ProvSource, number>();
  for (const e of prov) byCount.set(e.source, (byCount.get(e.source) ?? 0) + 1);
  const present = [...byCount.entries()].sort((a, b) => b[1] - a[1] || (a[0] === "CWA" ? -1 : 1)).map(([k]) => k);
  const warnings = doc
    ? sourceWarnings(doc, t0ms)
    : ["無法取得正式目錄之後的暫時地震資料：數字只用正式目錄計算，之後發生的地震沒有算進去，可能明顯偏低"];
  if (gapDays > model.gap.max_days)
    warnings.push(`正式目錄已經 ${Math.round(gapDays)} 天沒有更新，超過缺口評估的範圍（${model.gap.max_days} 天）`);
  const data_status: DataStatus = {
    catalog_end: isoSec(model.catalog_end_us),
    gap_days: pyRound(gapDays, 2),
    n_provisional: prov.length,
    sources: [model.feed.catalog_source, ...present.map((k) => model.feed.source_names[k]).filter(Boolean)],
    undercount_by_horizon: undercountFromTable(model, gapDays),
    warnings,
  };
  const feed: Feed = {
    version: 1, mock: false, issued_at: isoSec(t0us), grid: model.feed.grid, params: model.feed.params,
    horizons_days: model.horizons_days, cells: model.feed.cells, n_full: nFull, n_bg: nBg, data_status,
    recent: recentList(model, prov, t0us), backtest: model.feed.backtest,
  };
  const ended = typeof performance !== "undefined" ? performance.now() : Date.now();
  return { feed, computeMs: ended - started, nProvisional: prov.length, input, t0us };
}
