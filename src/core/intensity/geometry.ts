// 虛擬斷層（以震源為中心的平面矩形）到地點的距離；與破專題 pipeline/src/intensity/geometry.py 相同。
// 點到矩形的最近點＝投影到平面座標後各自夾在範圍內（解析解）。投影：以地點為參考點的等距圓柱投影（km）。

export const KM_PER_DEG = 111.195;
const D2R = Math.PI / 180;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = lat1 * D2R;
  const p2 = lat2 * D2R;
  const dlat = p2 - p1;
  const dlon = (lon2 - lon1) * D2R;
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dlon / 2) ** 2;
  return 2 * 6371.0 * Math.asin(Math.sqrt(Math.min(Math.max(h, 0), 1)));
}

/** 長、寬（km）：Wells & Coppersmith (1994) 所有斷層型態的 RLD、RW（係數由模型檔提供；報告註明待核對原文） */
export function ruptureSizeKm(mw: number, wc: { rld: [number, number]; rw: [number, number] }): [number, number] {
  return [10 ** (wc.rld[0] + wc.rld[1] * mw), 10 ** (wc.rw[0] + wc.rw[1] * mw)];
}

export interface Dist {
  rrup: number;
  rjb: number;
  rx: number;
  ztor: number;
}

/** 震源 (lat, lon, depth)、規模、走向、傾角 → 到地點 (siteLat, siteLon) 的 Rrup、Rjb、Rx 與上緣深度。
 *  上緣碰到地表時整片往下移（同 Python 版）。 */
export function virtualRectDistances(hLat: number, hLon: number, depth: number, mw: number, strikeDeg: number, dipDeg: number,
  siteLat: number, siteLon: number, wc: { rld: [number, number]; rw: [number, number] }): Dist {
  const [length, width] = ruptureSizeKm(mw, wc);
  const th = strikeDeg * D2R;
  const dp = dipDeg * D2R;
  const dx = Math.cos(th);
  const dy = -Math.sin(th);
  const sx = Math.sin(th);
  const sy = Math.cos(th);
  const cd = Math.cos(dp);
  const sd = Math.sin(dp);
  const ux = dx * cd;
  const uy = dy * cd;
  const uz = sd;
  const kx = KM_PER_DEG * Math.cos(siteLat * D2R);
  const hx = (hLon - siteLon) * kx;
  const hy = (hLat - siteLat) * KM_PER_DEG;
  let ztor = depth - (width / 2) * uz;
  const shift = Math.max(-ztor, 0) / Math.max(uz, 1e-9);
  const bTop = -width / 2 + shift;
  const x0 = hx + bTop * ux;
  const y0 = hy + bTop * uy;
  ztor = Math.max(ztor, 0);
  // 地點在投影原點 (0, 0, 0)
  const vx = -x0;
  const vy = -y0;
  const vz = -ztor;
  const half = length / 2;
  const a = vx * sx + vy * sy;
  const b = vx * ux + vy * uy + vz * uz;
  const ac = Math.min(Math.max(a, -half), half);
  const bc = Math.min(Math.max(b, 0), width);
  const px = ac * sx + bc * ux;
  const py = ac * sy + bc * uy;
  const pz = bc * uz;
  const rrup = Math.sqrt((vx - px) ** 2 + (vy - py) ** 2 + (vz - pz) ** 2);
  const e = vx * dx + vy * dy;
  const ec = Math.min(Math.max(e, 0), width * cd);
  const rjb = Math.sqrt((a - ac) ** 2 + (e - ec) ** 2);
  return { rrup, rjb, rx: e, ztor };
}
