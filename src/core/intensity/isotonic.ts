// M1：震度分段校正（isotonic piecewise calibration，_24 裁決 v2；B 判準通過）。
// 校正的是「模型換算 CWA 震度時的系統性偏差」：在 ln PGA（gal）空間以等張（保序）分段函數，
// 對 PGA 中位數 muA 做加性修正，A_k 積分公式本身不動（同 23-5 草案 v2 修訂要點）。
// 係數只從 public/model/intensity_v0.json 的 settings.isotonic_correction 讀取，不硬編碼。
//
// 注意：截至 2026-12-26，Muse 2026-12-23 的擬合係數（breakpoints／offsets）未公布到共用大腦或
// 任何可及的 repo；intensity_v0.json 內放的是 identity 佔位（offsets 全 0），機制生效、數值不變。
// 正式係數到位前，本模組不得被解讀為「已上線校正」。

export interface IsotonicCorrection {
  /** ln PGA（gal）的遞增斷點 */
  breakpoints: number[];
  /** 每個斷點的加性修正（ln 單位，單調不減，由擬合端保序） */
  offsets: number[];
  version: string;
  provenance: string;
}

/** 驗證校正區段；格式錯誤直接丟例外（模型檔屬快照版控，錯了應該早失敗） */
export function validateIsotonicCorrection(raw: unknown): IsotonicCorrection {
  const c = raw as IsotonicCorrection;
  const bad = (msg: string): never => {
    throw new Error(`isotonic_correction：${msg}`);
  };
  if (!c || typeof c !== "object") bad("不是物件");
  if (!Array.isArray(c.breakpoints) || !Array.isArray(c.offsets)) bad("breakpoints／offsets 缺一");
  if (c.breakpoints.length !== c.offsets.length) bad("breakpoints 和 offsets 長度不同");
  if (c.breakpoints.length < 2) bad("至少需要兩個斷點");
  for (let i = 0; i < c.breakpoints.length; i++) {
    if (typeof c.breakpoints[i] !== "number" || !Number.isFinite(c.breakpoints[i])) bad("斷點不是有限數字");
    if (typeof c.offsets[i] !== "number" || !Number.isFinite(c.offsets[i])) bad("offset 不是有限數字");
    if (i > 0 && c.breakpoints[i] <= c.breakpoints[i - 1]) bad("斷點必須嚴格遞增");
  }
  if (typeof c.version !== "string" || !c.version) bad("缺 version");
  if (typeof c.provenance !== "string" || !c.provenance) bad("缺 provenance");
  return c;
}

/** muA（ln PGA）＋分段線性內插的偏移；超出兩端夾在端點 offset。等張性由擬合端保證。 */
export function applyIsotonicCorrection(muA: number, c: IsotonicCorrection): number {
  const xs = c.breakpoints;
  const ys = c.offsets;
  if (muA <= xs[0]) return muA + ys[0];
  const last = xs.length - 1;
  if (muA >= xs[last]) return muA + ys[last];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= muA) lo = mid;
    else hi = mid;
  }
  const t = (muA - xs[lo]) / (xs[hi] - xs[lo]);
  return muA + ys[lo] + t * (ys[hi] - ys[lo]);
}
