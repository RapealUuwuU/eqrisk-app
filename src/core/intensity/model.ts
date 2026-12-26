// 震度圖層的模型檔（public/model/intensity_v0.json，由破專題 app/export_intensity_model.py 產生）與小工具。
import type { IsotonicCorrection } from "./isotonic";
import { validateIsotonicCorrection } from "./isotonic";

export interface IntensityModel {
  version: 1;
  name: string;
  issue_of_snapshot: string;
  settings: {
    ml_max: number;
    dml: number;
    dip: number;
    rake: number;
    n_strikes: number;
    finite_mw: number;
    crustal_max_km: number;
    depth_edges: number[];
    dlny_dmw: { pga: number; pgv: number };
    codes: number[];
    wc94_all: { rld: [number, number]; rw: [number, number] };
    /** M1 震度分段校正（選填；未提供時行為同 v2 之前） */
    isotonic_correction?: IsotonicCorrection;
  };
  ml_to_mw: { a: number; b: number; c: number; h: number; g: number; depth_cap_km: number | null; sigma: number };
  component: { mu_ln_pga: number; mu_ln_pgv: number; sd: number };
  pgv_site: { c: number; vs30_ref: number };
  rho: number;
  pga_ml_correction: { c0: number; c1: number; h: number };
  cells: { lat: number[]; lon: number[] };
  depth_frac: number[][];
  vs30: { lats: number[]; lons: number[]; values: number[][]; source: string };
  counties: { name: string; lat: number; lon: number }[];
  known_bias: Record<string, string>;
}

export class IntensityModelError extends Error {}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** 檢查格式；格數必須和 feed 一致（順序由匯出時保證，這裡再比座標） */
export function validateIntensityModel(raw: unknown, cells?: { lat: number[]; lon: number[] }): IntensityModel {
  const m = raw as IntensityModel;
  const bad = (msg: string): never => {
    throw new IntensityModelError(msg);
  };
  if (!m || m.version !== 1) bad("震度模型檔版本不對");
  const n = m.cells?.lat?.length ?? 0;
  if (!n || m.depth_frac?.length !== n) bad("震度模型檔的格數不一致");
  if (m.depth_frac.some((r) => r.length !== m.settings.depth_edges.length - 1 || !r.every(isNum))) bad("深度分布格式不對");
  if (!m.vs30?.values?.length || m.vs30.values.length !== m.vs30.lats.length) bad("Vs30 網格格式不對");
  for (const v of [m.rho, m.component?.mu_ln_pga, m.pgv_site?.c, m.ml_to_mw?.a, m.pga_ml_correction?.c0]) if (!isNum(v)) bad("係數不是數字");
  if (m.settings?.isotonic_correction !== undefined) {
    try {
      validateIsotonicCorrection(m.settings.isotonic_correction);
    } catch (e) {
      bad(e instanceof Error ? e.message : "isotonic_correction 格式不對");
    }
  }
  if (cells) {
    if (cells.lat.length !== n) bad("震度模型檔和資料的格數不同");
    for (let i = 0; i < n; i++)
      if (Math.abs(cells.lat[i] - m.cells.lat[i]) > 1e-6 || Math.abs(cells.lon[i] - m.cells.lon[i]) > 1e-6) bad("震度模型檔和資料的格子順序不同");
  }
  return m;
}

/** ML（氣象署）→ Mw：a + b·ML + c·max(ML − h, 0) + g·min(深度, 上限) */
export function mwFromMl(ml: number, depth: number, f: IntensityModel["ml_to_mw"]): number {
  const dep = f.depth_cap_km === null ? depth : Math.min(depth, f.depth_cap_km);
  return f.a + f.b * ml + f.c * Math.max(ml - f.h, 0) + f.g * dep;
}

/** 小規模地震的 ln PGA 經驗修正（要減掉的量）：max(c0 − c1·max(ML − h, 0), 0) */
export function mlPgaOffset(ml: number, c: IntensityModel["pga_ml_correction"]): number {
  return Math.max(c.c0 - c.c1 * Math.max(ml - c.h, 0), 0);
}

/** 同 numpy.interp 的「位置」：在遞增的 xs 上找 x 的分數索引，超出範圍夾在兩端 */
function fracIndex(xs: number[], x: number): number {
  if (x <= xs[0]) return 0;
  const last = xs.length - 1;
  if (x >= xs[last]) return last;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lo + (x - xs[lo]) / (xs[hi] - xs[lo]);
}

/** Vs30（雙線性內插；超出網格取邊界值），同破專題 intensity/site.py 的 Vs30Grid.at */
export function vs30At(m: IntensityModel, lat: number, lon: number): number {
  const g = m.vs30;
  const fi = fracIndex(g.lats, lat);
  const fj = fracIndex(g.lons, lon);
  const i0 = Math.min(Math.max(Math.floor(fi), 0), g.lats.length - 2);
  const j0 = Math.min(Math.max(Math.floor(fj), 0), g.lons.length - 2);
  const wi = fi - i0;
  const wj = fj - j0;
  const v = g.values;
  return (1 - wi) * (1 - wj) * v[i0][j0] + (1 - wi) * wj * v[i0][j0 + 1] + wi * (1 - wj) * v[i0 + 1][j0] + wi * wj * v[i0 + 1][j0 + 1];
}
