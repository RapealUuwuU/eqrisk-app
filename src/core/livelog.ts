// 事後對答案的「自動」部分（2026-11-26 使用者：「事後對答案要自動加入新地震」）。
//
// 匯出的紀錄（public/verify-log/）停在匯出那天。之後的新地震由手機自己算：拿暫時地震資料（和首頁同一份），
// 在每個新地震發生前 7 天、1 天、1 小時、10 分鐘，用和首頁完全相同的模型與校準倍率，算震央周圍 50 公里、
// 3 天內的倍數與機率。
//
// 和匯出版的差別（畫面要寫）：
// - 匯出版的校準倍率是「當天」的滾動值；手機版用模型檔裡固定的倍率（和首頁一樣）。正式目錄之後只差幾個月，影響小。
// - 暫時資料（氣象署有感報告＋USGS）小地震不完整，倍數可能偏低一點。
// - 手機算不了歷史上的隨機時間，所以新地震沒有「亂猜對照」，摘要裡的亂猜比例只用匯出版的列。
import { computeHazard, makeCatalog, cellFlat, type QuakeIn, type CatEvent } from "./etas";
import { scaleMagnitude, probability } from "./hazard";
import { provisionalEvents, type BaseModel } from "../data/model";
import type { EventsDoc } from "./events";
import type { LogRow } from "../data/verifylog";

const HORIZON_D = 3;
const OFFSETS_US: [keyof Pick<LogRow, "r7d" | "r1d" | "r1h" | "r10m">, number][] = [
  ["r7d", 7 * 86_400e6], ["r1d", 86_400e6], ["r1h", 3_600e6], ["r10m", 600e6],
];

interface BaseCache {
  quakes: QuakeIn[];
  catalog: CatEvent[];
  h: number;
}
const cache = new WeakMap<BaseModel, BaseCache>();

function baseOf(model: BaseModel): BaseCache {
  let c = cache.get(model);
  if (!c) {
    const quakes: QuakeIn[] = model.events.t_us.map((t, i) => ({ t, lat: model.events.lat[i], lon: model.events.lon[i],
      ml: model.events.ml[i], depth: model.events.depth[i] ?? Number.NaN }));
    const h = model.horizons_days.findIndex((d) => Math.abs(d - HORIZON_D) < 1e-9);
    c = { quakes, catalog: makeCatalog(quakes, model.grid, model.params.m_ref), h };
    cache.set(model, c);
  }
  return c;
}

/**
 * 時間 t0（微秒）時，區域內（weights）3 天、M≥m_ref 的期望數：完整模型與「平常」。
 * 和 buildFeed 同一套（正式目錄＋t0 之前的暫時事件、模型檔的校準倍率），只算 3 天這一檔。
 */
export function expectedAt(model: BaseModel, doc: EventsDoc | null, t0us: number, weights: ArrayLike<number>): { full: number; bg: number } | null {
  const b = baseOf(model);
  if (b.h < 0 || !(t0us > model.catalog_end_us)) return null;
  const prov = provisionalEvents(model, doc, t0us);
  const catalog = prov.length ? makeCatalog([...b.quakes, ...prov], model.grid, model.params.m_ref) : b.catalog;
  const counts = Float64Array.from(model.catalog.counts);
  for (const e of prov) {
    if (!Number.isFinite(e.ml) || !(e.ml >= model.params.m_ref)) continue;
    const flat = cellFlat(model.grid, e.lat, e.lon);
    if (flat >= 0) counts[flat] += 1;
  }
  const { nFull, nBg } = computeHazard({
    grid: model.grid, params: model.params, muBgOnly: model.mu_bg_only, horizons: [HORIZON_D],
    calibrationFull: [model.calibration_full[b.h]], calibrationBg: [model.calibration_bg[b.h]],
    counts, tStart: model.catalog.t_start_us, catalog,
  }, t0us);
  let full = 0, bg = 0;
  for (let i = 0; i < nFull.length; i++) {
    if (!weights[i]) continue;
    full += nFull[i][0] * weights[i];
    bg += nBg[i][0] * weights[i];
  }
  return { full, bg };
}

/** Gardner & Knopoff (1974) 視窗：(距離 km, 時間 天)；和匯出程式相同 */
export function gkWindow(m: number): [number, number] {
  const dist = 10 ** (0.1238 * m + 0.983);
  const days = m >= 6.5 ? 10 ** (0.032 * m + 2.7389) : 10 ** (0.5409 * m - 0.547);
  return [dist, days];
}

function hav(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export interface LiveInput {
  model: BaseModel;
  doc: EventsDoc | null;
  /** 和畫面同一個網格的每格面積比例（hazard.pointWeights） */
  weightsAt: (lat: number, lon: number) => ArrayLike<number>;
  kappa: number;
  /** 地名（鄉鎮界線檔載入後才有；沒有就用座標） */
  placeOf?: (lat: number, lon: number) => string | null;
}

/**
 * 匯出紀錄之後的新地震 → 紀錄列（id 為負數，旗標 live、provisional）。
 * 只算網格內的事件；餘震判定看匯出紀錄與新地震裡「之前更大的地震」。
 */
export function liveRows(inp: LiveInput, existing: LogRow[]): LogRow[] {
  const { model, doc } = inp;
  const lastUs = existing.reduce((mx, r) => Math.max(mx, Date.parse(r.t) * 1000), 0);
  const nowUs = Date.now() * 1000;
  const events = provisionalEvents(model, doc, nowUs)
    .filter((e) => e.t > lastUs + 60e6 && Number.isFinite(e.ml))
    .sort((a, b) => a.t - b.t);
  const rows: LogRow[] = [];
  // 可能是主震的：匯出紀錄裡近 3 年 M≥4.5 ＋ 新地震
  const horizonUs = 3 * 365 * 86_400e6;
  const parents: { id: number; t: number; lat: number; lon: number; ml: number }[] = existing
    .filter((r) => r.ml >= 4.5 && Date.parse(r.t) * 1000 > lastUs - horizonUs)
    .map((r) => ({ id: r.id, t: Date.parse(r.t) * 1000, lat: r.lat, lon: r.lon, ml: r.ml }));
  events.forEach((e, k) => {
    const id = -(k + 1);
    const w = inp.weightsAt(e.lat, e.lon);
    const row: LogRow = {
      id, t: new Date(e.t / 1000).toISOString().slice(0, 19) + "Z", lat: e.lat, lon: e.lon, ml: Math.round(e.ml * 10) / 10,
      dep: Number.isFinite(e.depth) ? Math.round(e.depth * 10) / 10 : null, int: null, no: null,
      place: inp.placeOf?.(e.lat, e.lon) ?? null, train: false, provisional: true, outside: false, hasCurve: false,
      parent: null, r7d: null, r1d: null, r1h: null, r10m: null, p1h: null, p10m: null, pbg1h: null, bg1h: null, rc: null, live: true,
    };
    for (const [key, d] of OFFSETS_US) {
      const n = expectedAt(model, doc, e.t - d, w);
      if (!n || !(n.bg > 0)) continue;
      row[key] = n.full / n.bg;
      if (key === "r1h" || key === "r10m") {
        const pf = probability(scaleMagnitude(n.full, e.ml, model.params.m_ref, model.params.b), inp.kappa);
        if (key === "r1h") {
          row.p1h = pf;
          row.pbg1h = probability(scaleMagnitude(n.bg, e.ml, model.params.m_ref, model.params.b), inp.kappa);
        } else row.p10m = pf;
      }
    }
    // 餘震：之前有更大的地震，而且落在它的 GK 時空窗內（取規模最大的那個當主震）
    let best: (typeof parents)[number] | null = null;
    for (const p of parents) {
      if (!(p.ml > e.ml) || !(p.t < e.t)) continue;
      const [dist, days] = gkWindow(p.ml);
      if (e.t - p.t <= days * 86_400e6 && hav(p.lat, p.lon, e.lat, e.lon) <= dist && (!best || p.ml > best.ml)) best = p;
    }
    if (best) row.parent = best.id;
    if (e.ml >= 4.5) parents.push({ id, t: e.t, lat: e.lat, lon: e.lon, ml: e.ml });
    rows.push(row);
  });
  return rows;
}
