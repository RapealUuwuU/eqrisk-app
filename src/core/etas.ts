// 手機端的風險模型計算：對應破專題 pipeline/src/eqforecast/hazard.py（background_rate、short_term、expected_ref）
// 與 app/live_update.py 的 compute_hazard。兩邊結果一致由 src/data/model.parity.test.ts 逐格檢查（相對誤差 < 1e-9）。
//
// 為什麼在手機上算：伺服器（Cloudflare Worker 免費方案）每次只有 10 ms CPU，只能抓地震清單；
// 每格的期望數在這裡用同一組參數算。計算量很小（500 格 × 10 個時間長度、近一年幾百個地震），手機上約數十毫秒。
//
// 時間一律用「1970 起算的微秒」（整數，number 可以精確表示到 2255 年），和 numpy 的 datetime64[us] 相同，
// 算出的「距發布幾天」才會和 Python 完全一樣。

export interface EtasParams {
  m_ref: number;
  b: number;
  mu: number;
  K: number;
  alpha: number;
  c: number;
  p: number;
  sigma_bg: number;
  sigma_st: number;
  d_frac: number;
  deep_km: number;
  young_days: number;
  boost_amp: number;
  floor_frac: number;
  lookback_days: number;
}

export interface GridDef {
  lat_min: number;
  lat_max: number;
  lon_min: number;
  lon_max: number;
  deg: number;
}

/** 一個地震（時間為微秒；深度缺值為 NaN＝當成淺層，和 Python 相同） */
export interface QuakeIn {
  t: number;
  lat: number;
  lon: number;
  ml: number;
  depth: number;
}

/** 已篩選（規模 ≥ m_ref、在網格內）並依時間排序的地震 */
export interface CatEvent {
  t: number;
  ml: number;
  depth: number;
  flat: number;
  /** 震央（貢獻因子要標出是哪個地震；計算不用） */
  lat?: number;
  lon?: number;
}

export const DAY_US = 86_400_000_000;
const KM_PER_DEG = 111.195;
// 規模分箱（d_frac > 0 時，近期加成的平滑寬度隨規模放大）：和 hazard.py 的 KERNEL_EDGES、KERNEL_REPS 相同
const KERNEL_EDGES = [4.5, 5.0, 5.5, 6.0, 6.5, 7.0];
const KERNEL_REPS = [4.25, 4.75, 5.25, 5.75, 6.25, 6.75, 7.25];

export function gridShape(g: GridDef): [number, number] {
  return [Math.round((g.lat_max - g.lat_min) / g.deg), Math.round((g.lon_max - g.lon_min) / g.deg)];
}

/** 所在網格的編號（緯度方向 i × 經度格數 + j）；不在網格內回傳 -1。和 hazard.Grid.cell_index 相同的算式。 */
export function cellFlat(g: GridDef, lat: number, lon: number): number {
  const [ni, nj] = gridShape(g);
  const i = Math.floor((lat - g.lat_min) / g.deg + 1e-9);
  const j = Math.floor((lon - g.lon_min) / g.deg + 1e-9);
  return i >= 0 && i < ni && j >= 0 && j < nj ? i * nj + j : -1;
}

/** hazard.Catalog：規模有限且 ≥ m_ref、在網格內，依時間排序（同時間保持原順序） */
export function makeCatalog(events: QuakeIn[], g: GridDef, mRef: number): CatEvent[] {
  const out: CatEvent[] = [];
  for (const e of events) {
    if (!Number.isFinite(e.ml) || !(e.ml >= mRef)) continue;
    const flat = cellFlat(g, e.lat, e.lon);
    if (flat >= 0) out.push({ t: e.t, ml: e.ml, depth: e.depth, flat, lat: e.lat, lon: e.lon });
  }
  return out.sort((a, b) => a.t - b.t);
}

// ---------------- 數值工具（照 numpy／scipy 的算法，讓捨入誤差也盡量相同） ----------------

/** numpy 對連續 float64 陣列的加總（pairwise summation，每塊 8 個一組）。 */
export function npSum(a: ArrayLike<number>, start = 0, n = a.length - start): number {
  if (n < 8) {
    let res = -0;
    for (let i = 0; i < n; i++) res += a[start + i];
    return res;
  }
  if (n <= 128) {
    const r = [a[start], a[start + 1], a[start + 2], a[start + 3], a[start + 4], a[start + 5], a[start + 6], a[start + 7]];
    let i = 8;
    for (; i < n - (n % 8); i += 8) for (let k = 0; k < 8; k++) r[k] += a[start + i + k];
    let res = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
    for (; i < n; i++) res += a[start + i];
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return npSum(a, start, n2) + npSum(a, start + n2, n - n2);
}

/** scipy.ndimage 的一維高斯權重（truncate = 4，order = 0），中心在 [lw] */
function gaussianWeights(sigma: number): number[] {
  const lw = Math.trunc(4.0 * sigma + 0.5);
  const k = -0.5 / (sigma * sigma);
  const phi: number[] = [];
  for (let x = -lw; x <= lw; x++) phi.push(Math.exp(k * (x * x)));
  const s = npSum(phi);
  return phi.map((v) => v / s);
}

/**
 * scipy.ndimage.gaussian_filter(field, sigma, mode="constant")：先沿第 0 軸、再沿第 1 軸做一維相關，
 * 邊界外補 0。對稱權重時 scipy 用「中心 × w0 ＋ Σ(左 + 右) × w」的順序相加，這裡照做。
 */
export function gaussianFilter(field: Float64Array, ni: number, nj: number, sigma: number): Float64Array {
  if (!(sigma > 1e-15)) return Float64Array.from(field);
  const w = gaussianWeights(sigma);
  const lw = (w.length - 1) / 2;
  const pass = (src: Float64Array, len: number, lines: number, at: (line: number, k: number) => number) => {
    const out = new Float64Array(src.length);
    const buf = new Float64Array(len + 2 * lw);
    for (let line = 0; line < lines; line++) {
      buf.fill(0);
      for (let k = 0; k < len; k++) buf[lw + k] = src[at(line, k)];
      for (let k = 0; k < len; k++) {
        const c = lw + k;
        let v = buf[c] * w[lw];
        for (let d = lw; d >= 1; d--) v += (buf[c - d] + buf[c + d]) * w[lw - d];
        out[at(line, k)] = v;
      }
    }
    return out;
  };
  const a = pass(field, ni, nj, (j, i) => i * nj + j); // 第 0 軸（緯度方向）
  return pass(a, nj, ni, (i, j) => i * nj + j); //        第 1 軸（經度方向）
}

/** hazard._smooth：高斯平滑後把總量調回平滑前 */
export function smooth(field: Float64Array, ni: number, nj: number, sigma: number): Float64Array {
  if (sigma <= 0) return field;
  const total = npSum(field);
  const out = gaussianFilter(field, ni, nj, sigma);
  const s = npSum(out);
  if (!(s > 0)) return out;
  const f = total / s;
  for (let i = 0; i < out.length; i++) out[i] *= f;
  return out;
}

/** ∫ (s + c)^(−p) ds，s 從 age 到 age + horizon（hazard.omori_integral） */
export function omoriIntegral(age: number, horizon: number, c: number, p: number): number {
  const a = age + c;
  const b = a + horizon;
  if (Math.abs(p - 1.0) < 1e-9) return Math.log(b / a);
  return (b ** (1 - p) - a ** (1 - p)) / (1 - p);
}

/** 高斯–勒讓德節點與權重（[-1, 1]，由小到大），用牛頓法求勒讓德多項式的根 */
export function legGauss(n: number): { x: Float64Array; w: Float64Array } {
  const x = new Float64Array(n), w = new Float64Array(n);
  for (let i = 0; i < Math.floor((n + 1) / 2); i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 0;
    for (let it = 0; it < 100; it++) {
      let p0 = 1, p1 = z;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      dp = (n * (z * p1 - p0)) / (z * z - 1);
      const dz = p1 / dp;
      z -= dz;
      if (Math.abs(dz) < 1e-16) break;
    }
    // 收斂後用最後的 z 重新算一次導數，權重才準
    let p0 = 1, p1 = z;
    for (let k = 2; k <= n; k++) {
      const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k;
      p0 = p1;
      p1 = p2;
    }
    dp = (n * (z * p1 - p0)) / (z * z - 1);
    const wi = 2 / ((1 - z * z) * dp * dp);
    x[i] = -z;
    x[n - 1 - i] = z;
    w[i] = wi;
    w[n - 1 - i] = wi;
  }
  return { x, w };
}

const GL48 = legGauss(48);

/** ∫ exp(−s/tau) (s + c)^(−p) ds，s 從 age 到 age + horizon（在 log(s + c) 上做 48 點高斯–勒讓德積分） */
export function decayedOmoriIntegral(age: number, horizon: number, c: number, p: number, tau: number): number {
  const lo = Math.log(age + c);
  const hi = Math.log(age + horizon + c);
  const half = 0.5 * (hi - lo), mid = 0.5 * (hi + lo);
  let acc = 0;
  for (let k = 0; k < GL48.x.length; k++) {
    const x = Math.exp(half * GL48.x[k] + mid); // s + c
    acc += Math.exp(-(x - c) / tau) * x ** (1.0 - p) * GL48.w[k];
  }
  return half * acc;
}

function rupture_km(ml: number): number {
  return 0.01 * 10 ** (0.5 * ml);
}

function cellKm(g: GridDef): number {
  const latMid = ((0.5 * (g.lat_min + g.lat_max)) * Math.PI) / 180;
  return g.deg * KM_PER_DEG * Math.sqrt(Math.cos(latMid));
}

/** np.digitize(x, KERNEL_EDGES)：edges[k-1] ≤ x < edges[k] 時回傳 k */
function digitize(x: number): number {
  let k = 0;
  while (k < KERNEL_EDGES.length && x >= KERNEL_EDGES[k]) k++;
  return k;
}

// ---------------- 模型 ----------------

/** time < t 的事件數（事件已排序） */
function before(cat: CatEvent[], t: number): number {
  let lo = 0, hi = cat.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cat[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * hazard.background_rate：t0 之前每格每日的發生率（M≥m_ref）。
 * counts＝t0 之前每格的事件數（正式目錄的每格數＋暫時事件），tStart＝目錄第一筆的時間。
 */
export function backgroundRate(counts: Float64Array, tStart: number, t0: number, g: GridDef, prm: EtasParams): Float64Array {
  const [ni, nj] = gridShape(g);
  const years = (t0 - tStart) / DAY_US;
  if (!(years > 0)) return new Float64Array(ni * nj);
  const rate = smooth(Float64Array.from(counts), ni, nj, prm.sigma_bg);
  for (let i = 0; i < rate.length; i++) rate[i] = rate[i] / years;
  const mean = npSum(rate) / rate.length;
  const ff = prm.floor_frac;
  for (let i = 0; i < rate.length; i++) rate[i] = (1 - ff) * rate[i] + ff * mean;
  return rate;
}

/** hazard.short_term：t0 起 horizon 天內，近期地震依大森定律貢獻的量（未乘 K） */
export function shortTerm(cat: CatEvent[], t0: number, horizon: number, g: GridDef, prm: EtasParams): Float64Array {
  const [ni, nj] = gridShape(g);
  const n = ni * nj;
  const a = before(cat, t0 - Math.trunc(prm.lookback_days * 86400) * 1_000_000);
  const b = before(cat, t0);
  if (b <= a) return new Float64Array(n);
  const w = new Float64Array(b - a);
  for (let k = a; k < b; k++) {
    const e = cat[k];
    const age = (t0 - e.t) / DAY_US;
    const aEff = prm.deep_km > 0 && e.depth > prm.deep_km ? 0.0 : prm.alpha; // NaN > x 為 false → 當成淺層
    const boost = 10 ** (aEff * (e.ml - prm.m_ref));
    let v: number;
    if (prm.young_days > 0) {
      v = omoriIntegral(age, horizon, prm.c, prm.p);
      if (boost - 1.0 > 1e-12)
        v += prm.boost_amp * (boost - 1.0) * decayedOmoriIntegral(age, horizon, prm.c, prm.p, prm.young_days);
    } else v = boost * omoriIntegral(age, horizon, prm.c, prm.p);
    w[k - a] = v;
  }
  if (prm.d_frac <= 0) {
    const field = new Float64Array(n);
    for (let k = a; k < b; k++) field[cat[k].flat] += w[k - a];
    return smooth(field, ni, nj, prm.sigma_st);
  }
  // 規模分箱，各箱用自己的平滑寬度（箱的順序和 np.unique 相同：由小到大）
  const km = cellKm(g);
  const out = new Float64Array(n);
  const boxes = new Map<number, Float64Array>();
  for (let k = a; k < b; k++) {
    const box = digitize(cat[k].ml);
    let field = boxes.get(box);
    if (!field) boxes.set(box, (field = new Float64Array(n)));
    field[cat[k].flat] += w[k - a];
  }
  for (const box of [...boxes.keys()].sort((x, y) => x - y)) {
    const sig = Math.sqrt(prm.sigma_st ** 2 + ((prm.d_frac * rupture_km(KERNEL_REPS[box])) / km) ** 2);
    const sm = smooth(boxes.get(box)!, ni, nj, sig);
    for (let i = 0; i < n; i++) out[i] += sm[i];
  }
  return out;
}

export interface HazardInput {
  grid: GridDef;
  params: EtasParams;
  muBgOnly: number;
  horizons: number[];
  calibrationFull: number[];
  calibrationBg: number[];
  /** t0 之前每格的事件數（M≥m_ref、在網格內） */
  counts: Float64Array;
  tStart: number;
  /** 近期加成要用的事件（至少涵蓋 t0 前 lookback 天），已篩選排序 */
  catalog: CatEvent[];
}

/**
 * live_update.compute_hazard：發布時間 t0 的每格期望數（M≥m_ref，已校準）。
 * 回傳 nFull[格][時間]（完整模型）與 nBg[格][時間]（只有背景的模型，用它自己的校準倍率＝「平常」）。
 */
export function computeHazard(inp: HazardInput, t0: number): { nFull: number[][]; nBg: number[][] } {
  const { grid: g, params: prm } = inp;
  const [ni, nj] = gridShape(g);
  const n = ni * nj;
  // 背景發生率和時間長度無關（只乘上 T）；「只有背景」模型的形狀參數相同，只差倍率 mu
  const rate = backgroundRate(inp.counts, inp.tStart, t0, g, prm);
  const nFull = Array.from({ length: n }, () => new Array<number>(inp.horizons.length));
  const nBg = Array.from({ length: n }, () => new Array<number>(inp.horizons.length));
  inp.horizons.forEach((T, h) => {
    const st = prm.K !== 0 ? shortTerm(inp.catalog, t0, T, g, prm) : new Float64Array(n);
    const f = inp.calibrationFull[h], fBg = inp.calibrationBg[h];
    for (let i = 0; i < n; i++) {
      const bg = rate[i] * T;
      nFull[i][h] = (prm.mu * bg + prm.K * st[i]) * f;
      nBg[i][h] = inp.muBgOnly * bg * fBg;
    }
  });
  return { nFull, nBg };
}

// ---------------- 貢獻因子（P2，2026-11-24） ----------------

export interface Contribution {
  /** 長期背景（完整模型裡的背景項，已校準）在區域內的期望數 */
  bg: number;
  /** 每個近期地震的期望數，由大到小 */
  events: { t: number; ml: number; depth: number; lat?: number; lon?: number; n: number }[];
  /** bg ＋ Σ events，等於 computeHazard 的 nFull 在區域內的加總（測試檢查） */
  total: number;
}

/**
 * 把完整模型在某個區域、某個時間長度的期望數拆成「長期背景＋每個近期地震」。
 *
 * 為什麼可以逐項拆：完整模型＝mu×背景＋K×Σ（每個地震的大森權重 × 平滑核），平滑是線性的。
 * 唯一要注意的是 smooth() 會把總量調回平滑前（邊界外補 0 會漏掉一點），那個比例對整箱是同一個數，
 * 所以每個地震用「自己那一箱」的比例，加起來就和整箱平滑的結果一樣（到捨入誤差）。
 * weights＝每格落在區域內的面積比例（hazard.pointWeights）；h＝時間長度在 horizons 的索引。
 */
export function contributions(inp: HazardInput, t0: number, h: number, weights: ArrayLike<number>): Contribution {
  const { grid: g, params: prm } = inp;
  const [ni, nj] = gridShape(g);
  const n = ni * nj;
  const T = inp.horizons[h];
  const f = inp.calibrationFull[h];
  const rate = backgroundRate(inp.counts, inp.tStart, t0, g, prm);
  let bg = 0;
  for (let i = 0; i < n; i++) bg += rate[i] * weights[i];
  bg *= prm.mu * T * f;
  const events: Contribution["events"] = [];
  if (prm.K !== 0) {
    const cat = inp.catalog;
    const a = before(cat, t0 - Math.trunc(prm.lookback_days * 86400) * 1_000_000);
    const b = before(cat, t0);
    const km = cellKm(g);
    // 每個地震的大森權重（和 shortTerm 相同）與所在的規模箱
    const wk: number[] = [], box: number[] = [];
    const boxTotal = new Map<number, Float64Array>();
    for (let k = a; k < b; k++) {
      const e = cat[k];
      const age = (t0 - e.t) / DAY_US;
      const aEff = prm.deep_km > 0 && e.depth > prm.deep_km ? 0.0 : prm.alpha;
      const boost = 10 ** (aEff * (e.ml - prm.m_ref));
      let v: number;
      if (prm.young_days > 0) {
        v = omoriIntegral(age, T, prm.c, prm.p);
        if (boost - 1.0 > 1e-12) v += prm.boost_amp * (boost - 1.0) * decayedOmoriIntegral(age, T, prm.c, prm.p, prm.young_days);
      } else v = boost * omoriIntegral(age, T, prm.c, prm.p);
      const bx = prm.d_frac <= 0 ? -1 : digitize(e.ml);
      wk.push(v);
      box.push(bx);
      let field = boxTotal.get(bx);
      if (!field) boxTotal.set(bx, (field = new Float64Array(n)));
      field[e.flat] += v;
    }
    // 每箱：平滑寬度與「調回總量」的比例
    const sigOf = (bx: number) => (bx < 0 ? prm.sigma_st : Math.sqrt(prm.sigma_st ** 2 + ((prm.d_frac * rupture_km(KERNEL_REPS[bx])) / km) ** 2));
    const norm = new Map<number, number>();
    for (const [bx, field] of boxTotal) {
      const sig = sigOf(bx);
      if (sig <= 0) { norm.set(bx, 1); continue; }
      const s = npSum(gaussianFilter(field, ni, nj, sig));
      norm.set(bx, s > 0 ? npSum(field) / s : 1);
    }
    // 單位地震（某格、某箱）平滑後落在區域內的量；同格同箱共用
    const reach = new Map<string, number>();
    const reachOf = (flat: number, bx: number) => {
      const key = `${flat}:${bx}`;
      let r = reach.get(key);
      if (r === undefined) {
        const sig = sigOf(bx);
        const delta = new Float64Array(n);
        delta[flat] = 1;
        const sm = sig > 0 ? gaussianFilter(delta, ni, nj, sig) : delta;
        r = 0;
        for (let i = 0; i < n; i++) if (weights[i]) r += sm[i] * weights[i];
        reach.set(key, r);
      }
      return r;
    };
    for (let k = a; k < b; k++) {
      const e = cat[k];
      const bx = box[k - a];
      const val = prm.K * f * wk[k - a] * norm.get(bx)! * reachOf(e.flat, bx);
      if (val > 0) events.push({ t: e.t, ml: e.ml, depth: e.depth, lat: e.lat, lon: e.lon, n: val });
    }
    events.sort((x, y) => y.n - x.n);
  }
  return { bg, events, total: bg + events.reduce((s, e) => s + e.n, 0) };
}
