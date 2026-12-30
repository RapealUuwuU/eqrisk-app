// 震度超越機率：把 APP 的每格發生率（feed.n_full／n_bg，M ≥ m_ref）積分成「某地 T 內震度 ≥ k 的機率」。
// 與破專題 pipeline/src/intensity/hazard.py 的 site_effective_fractions（手機版設定：每格中心 1 點、4 個走向）逐項相同：
//
//   A_k(格) = Σ_深度 Σ_ML f_深度(格) · f_ML · p/(1 + (κ−1)p)     （p＝一個地震讓此地震度 ≥ k 的機率）
//   P_k(T)  = 1 − exp(−Σ_格 N(格, T) · A_k(格))
//
// A_k 和時間窗無關：每個地點算一次（快取），換時間窗或「現在／平常」只是內積。深度 > 50 km 不計。
import { interpHorizon } from "../hazard";
import type { Feed } from "../../data/schema";
import { PGA_BOUNDS, PGV_BOUNDS } from "./cwaScale";
import { bvnUpper, normSf } from "./normal";
import { liuTsaiLnY, liuTsaiSigma, mechanismFlags, PHUNG_SIGMA, phungPrepared } from "./gmpe";
import { haversineKm, ruptureSizeKm, virtualRectDistances } from "./geometry";
import { mlPgaOffset, mwFromMl, type IntensityModel } from "./model";
import { applyIsotonicCorrection } from "./isotonic";

export interface Bins {
  ml: number[];
  frac: number[];
}

/** ML 0.1 級區間（m_ref 到 ml_max）與 GR 比例；邊界取到小數 3 位（同 numpy 的 round(arange)） */
export function mlBins(model: IntensityModel, b: number, mRef: number): Bins {
  const { ml_max, dml } = model.settings;
  const edges: number[] = [];
  for (let i = 0; ; i++) {
    const e = Math.round((mRef + i * dml) * 1000) / 1000;
    if (e > ml_max + 1e-9) break;
    edges.push(e);
  }
  const ml: number[] = [];
  const frac: number[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    ml.push(0.5 * (edges[i] + edges[i + 1]));
    frac.push(10 ** (-b * (edges[i] - mRef)) - 10 ** (-b * (edges[i + 1] - mRef)));
  }
  return { ml, frac };
}

const LN_GATE = Math.log(80);
const LN_PGA = PGA_BOUNDS.map(Math.log);
const LN_PGV = PGV_BOUNDS.map(Math.log);

/** 同 Python 的 _exceed（k ≥ 5 先剪枝再算二元常態）。另加一道上界剪枝：聯合機率 ≤ min(P(PGA≥80), P(PGV≥門檻))，
 *  上界 < 1e-12 就當 0（對每格係數的影響 < 1e-12，對照測試仍在容許範圍內），省下大部分二元常態積分。 */
function exceed(code: number, muA: number, sdA: number, muV: number, sdV: number, rho: number): number {
  const pa = normSf((LN_PGA[code - 1] - muA) / sdA);
  if (code <= 4) return pa;
  const zv = (LN_PGV[code - 1] - muV) / sdV;
  if (!(pa > 1e-10 && zv < 7)) return 0;
  const za = (LN_GATE - muA) / sdA;
  if (Math.min(normSf(za), normSf(zv)) < 1e-12) return 0;
  return bvnUpper(za, zv, rho);
}

/** 一個地點的 A_k（形狀 [代碼數][格數]）。cells 是每格西南角，deg 是格寬。
 *  寫成產生器：每算完一個深度區間 yield 一次，畫面可以分段算、不卡住（見 siteFractionsAsync）。 */
export function* siteFractionsSteps(model: IntensityModel, cells: { lat: number[]; lon: number[] }, deg: number,
  b: number, mRef: number, kappa: number, siteLat: number, siteLon: number, vs30: number): Generator<number, number[][]> {
  const st = model.settings;
  const codes = st.codes;
  const nCell = cells.lat.length;
  const A = codes.map(() => new Array<number>(nCell).fill(0));
  const bins = mlBins(model, b, mRef);
  const [fRv, fNm] = mechanismFlags(st.rake);
  const comp = model.component;
  const sdM = model.ml_to_mw.sigma;
  const sdA = Math.sqrt(PHUNG_SIGMA ** 2 + comp.sd ** 2 + (st.dlny_dmw.pga * sdM) ** 2);
  const sdV = Math.sqrt(liuTsaiSigma("PGV") ** 2 + comp.sd ** 2 + (st.dlny_dmw.pgv * sdM) ** 2);
  const lnvSite = model.pgv_site.c * Math.log(vs30 / model.pgv_site.vs30_ref);
  const strikes = Array.from({ length: st.n_strikes }, (_, i) => (i * 360) / st.n_strikes);
  const muAs = new Array<number>(Math.max(st.n_strikes, 1)).fill(0);
  // M1：震度分段校正只動 PGA 側的 muA（ln 空間加性修正），A_k 公式、PGV、muV 不動
  const iso = st.isotonic_correction;
  // 震源：每格中心
  const src: { i: number; lat: number; lon: number; repi: number }[] = [];
  for (let i = 0; i < nCell; i++) {
    const lat = cells.lat[i] + deg / 2;
    const lon = cells.lon[i] + deg / 2;
    const repi = haversineKm(siteLat, siteLon, lat, lon);
    if (repi < 400) src.push({ i, lat, lon, repi });
  }
  const edges = st.depth_edges;
  for (let di = 0; di + 1 < edges.length; di++) {
    const dmid = 0.5 * (edges[di] + edges[di + 1]);
    if (dmid > st.crustal_max_km) continue;
    for (let mi = 0; mi < bins.ml.length; mi++) {
      const ml = bins.ml[mi];
      const mw = mwFromMl(ml, dmid, model.ml_to_mw);
      const shiftA = comp.mu_ln_pga - mlPgaOffset(ml, model.pga_ml_correction);
      const finite = mw >= st.finite_mw;
      // 有限斷層的上緣深度和走向無關（同 geometry.virtualRectDistances）
      const ztorF = finite ? Math.max(dmid - (ruptureSizeKm(mw, st.wc94_all)[1] / 2) * Math.sin((st.dip * Math.PI) / 180), 0) : dmid;
      const pga = phungPrepared(mw, ztorF, st.dip, fRv, fNm, vs30);
      for (const s of src) {
        const w = model.depth_frac[s.i][di] * bins.frac[mi];
        if (w === 0) continue;
        const rhypo = Math.sqrt(s.repi * s.repi + dmid * dmid);
        const muV = liuTsaiLnY(mw, rhypo, "PGV") + lnvSite + comp.mu_ln_pgv;
        // 每個震源（有限斷層時每個走向）只算一次 PGA 中位數，再跑各門檻；門檻越高機率越小，一旦 0 就停
        if (!finite) muAs[0] = pga(rhypo, s.repi, -1) + shiftA;
        else
          for (let j = 0; j < strikes.length; j++) {
            const d = virtualRectDistances(s.lat, s.lon, dmid, mw, strikes[j], st.dip, siteLat, siteLon, st.wc94_all);
            muAs[j] = pga(d.rrup, d.rjb, d.rx) + shiftA;
          }
        const nMu = finite ? strikes.length : 1;
        if (iso) for (let j = 0; j < nMu; j++) muAs[j] = applyIsotonicCorrection(muAs[j], iso);
        for (let k = 0; k < codes.length; k++) {
          let p = 0;
          for (let j = 0; j < nMu; j++) p += exceed(codes[k], muAs[j], sdA, muV, sdV, model.rho);
          p /= nMu;
          if (p === 0) break;
          A[k][s.i] += (p / (1 + (kappa - 1) * p)) * w;
        }
      }
      // 每算完一個（深度區間 × 規模）就讓出主執行緒：手機上單次約 10–20ms，畫面不卡（_33 Perf 修復）
      yield di * 1000 + mi;
    }
  }
  return A;
}

/** 一次算完（測試、Node 用） */
export function siteFractions(model: IntensityModel, cells: { lat: number[]; lon: number[] }, deg: number,
  b: number, mRef: number, kappa: number, siteLat: number, siteLon: number, vs30: number): number[][] {
  const g = siteFractionsSteps(model, cells, deg, b, mRef, kappa, siteLat, siteLon, vs30);
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}

/** 分段算：每個深度區間之間讓出主執行緒（手機上一個地點約 1–3 秒，不會卡住畫面） */
export async function siteFractionsAsync(model: IntensityModel, cells: { lat: number[]; lon: number[] }, deg: number,
  b: number, mRef: number, kappa: number, siteLat: number, siteLon: number, vs30: number): Promise<number[][]> {
  const g = siteFractionsSteps(model, cells, deg, b, mRef, kappa, siteLat, siteLon, vs30);
  let r = g.next();
  while (!r.done) {
    await new Promise((res) => setTimeout(res, 0));
    r = g.next();
  }
  return r.value;
}

/** 某個 T 的機率：P_k = 1 − exp(−A_k · N) */
export function probabilities(A: number[][], n: number[]): number[] {
  return A.map((row) => {
    let lam = 0;
    for (let i = 0; i < row.length; i++) lam += row[i] * n[i];
    return -Math.expm1(-lam);
  });
}

export interface IntensityResult {
  codes: number[];
  now: number[];
  usual: number[];
}

/** 用 feed（現在／平常）與時間窗 T 算一個地點的結果 */
export function assessIntensity(feed: Feed, A: number[][], codes: number[], T: number): IntensityResult {
  return {
    codes,
    now: probabilities(A, interpHorizon(feed.n_full, feed.horizons_days, T)),
    usual: probabilities(A, interpHorizon(feed.n_bg, feed.horizons_days, T)),
  };
}
