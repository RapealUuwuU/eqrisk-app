// 氣象署 2020 新制震度分級（與破專題 pipeline/src/intensity/cwa_scale.py 相同）。
// 出處：地震測報中心簡報（PGA／PGV 換算表與「三軸向量合成」計算流程）；PGA ≥ 80 gal 改看 PGV，且最低 4 級。
// 等級代碼：0–4＝0–4 級、5＝5弱、6＝5強、7＝6弱、8＝6強、9＝7 級。
import { bvnUpper, normSf } from "./normal";

export const LABELS = ["0級", "1級", "2級", "3級", "4級", "5弱", "5強", "6弱", "6強", "7級"] as const;
/** 第 k 級（k = 1..9）的下限；PGA 單位 gal、PGV 單位 cm/s */
export const PGA_BOUNDS = [0.8, 2.5, 8.0, 25.0, 80.0, 140.0, 250.0, 440.0, 800.0];
export const PGV_BOUNDS = [0.2, 0.7, 1.9, 5.7, 15.0, 30.0, 50.0, 80.0, 140.0];
export const PGA_GATE = 80.0;

/** 一個地震讓某地震度 ≥ code 的機率；mu／sd 為自然對數（PGA gal、PGV cm/s）。
 *  code ≤ 4：只看 PGA；code ≥ 5：P(PGA ≥ 80 且 PGV ≥ 該級下限)，二元常態相關 rho。 */
export function probExceed(code: number, muA: number, sdA: number, muV?: number, sdV?: number, rho = 0.7): number {
  if (code <= 4 || muV === undefined || sdV === undefined) return normSf((Math.log(PGA_BOUNDS[code - 1]) - muA) / sdA);
  const za = (Math.log(PGA_GATE) - muA) / sdA;
  const zv = (Math.log(PGV_BOUNDS[code - 1]) - muV) / sdV;
  return bvnUpper(za, zv, rho);
}
