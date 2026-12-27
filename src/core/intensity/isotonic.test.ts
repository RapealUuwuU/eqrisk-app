// M1 等張校正：合成係數驗證機制；另驗證 intensity_v0.json 內的正式校正（m1-isotonic-v2）已接上且機制生效。
import { describe, expect, it } from "vitest";
import modelJson from "../../../public/model/intensity_v0.json";
import { applyIsotonicCorrection, validateIsotonicCorrection, type IsotonicCorrection } from "./isotonic";
import { validateIntensityModel } from "./model";
import { siteFractions } from "./hazard";

const synth: IsotonicCorrection = {
  breakpoints: [Math.log(1), Math.log(10), Math.log(100), Math.log(1000)],
  offsets: [0.2, 0.1, -0.1, -0.4],
  version: "synthetic-test",
  provenance: "合成測試係數，非 Muse 擬合值",
};

describe("validateIsotonicCorrection", () => {
  it("合法係數通過", () => {
    expect(validateIsotonicCorrection(synth)).toEqual(synth);
  });
  it("斷點非嚴格遞增 → 丟例外", () => {
    expect(() => validateIsotonicCorrection({ ...synth, breakpoints: [1, 1, 3, 4] })).toThrow();
  });
  it("長度不同 → 丟例外", () => {
    expect(() => validateIsotonicCorrection({ ...synth, offsets: [0, 0] })).toThrow();
  });
  it("少於兩個斷點 → 丟例外", () => {
    expect(() => validateIsotonicCorrection({ ...synth, breakpoints: [1], offsets: [0] })).toThrow();
  });
  it("缺 version / provenance → 丟例外", () => {
    expect(() => validateIsotonicCorrection({ ...synth, version: "" })).toThrow();
    expect(() => validateIsotonicCorrection({ ...synth, provenance: "" })).toThrow();
  });
});

describe("applyIsotonicCorrection", () => {
  it("區間內分段線性內插", () => {
    const mid = (Math.log(10) + Math.log(100)) / 2;
    expect(applyIsotonicCorrection(mid, synth)).toBeCloseTo(mid + 0, 12);
  });
  it("低於第一個斷點夾在端點 offset", () => {
    expect(applyIsotonicCorrection(Math.log(0.01), synth)).toBeCloseTo(Math.log(0.01) + 0.2, 12);
  });
  it("高於最後一個斷點夾在端點 offset", () => {
    expect(applyIsotonicCorrection(Math.log(1e6), synth)).toBeCloseTo(Math.log(1e6) - 0.4, 12);
  });
  it("identity 佔位 → 數值完全不變", () => {
    const id: IsotonicCorrection = { breakpoints: [Math.log(0.1), Math.log(10000)], offsets: [0, 0], version: "id", provenance: "id" };
    for (const x of [-5, 0, 2.3, 9]) expect(applyIsotonicCorrection(x, id)).toBe(x);
  });
});

// Muse 2026-12-27 公布正式係數（reports/2026-12-27_muse_M1_isotonic係數.json）；Codex 接線：
// breakpoints = x_thresholds、offsets = y_thresholds − x_thresholds（isotonic E[obs|pred] 加性 ln-PGA 修正）。
// 軸語意經 Muse 2026-12-27 確認：x=pred_cont、y=obs_cont、out_of_bounds=clip。未驗收不部署。
describe("intensity_v0.json 的 M1 v2 正式校正", () => {
  it("模型檔通過驗證，且為 m1-isotonic-v2 正式係數（192 斷點）", () => {
    const m = validateIntensityModel(modelJson);
    const iso = m.settings.isotonic_correction;
    expect(iso).toBeDefined();
    expect(iso!.version).toBe("m1-isotonic-v2");
    expect(iso!.breakpoints.length).toBe(192);
    expect(iso!.offsets.length).toBe(192);
    for (let i = 1; i < iso!.breakpoints.length; i++) expect(iso!.breakpoints[i]).toBeGreaterThan(iso!.breakpoints[i - 1]);
    expect(Math.max(...iso!.offsets.map((o) => Math.abs(o)))).toBeGreaterThan(0);
    expect(iso!.provenance).toContain("Muse");
  });
  it("正式係數接上後 A_k 與無校正不同（機制確實生效）", () => {
    const m = validateIntensityModel(modelJson);
    const A = siteFractions(m, m.cells, 0.2, 0.96, 3.5, 1.4508, 23.99, 121.6, 400);
    const mNo = validateIntensityModel(modelJson);
    delete mNo.settings.isotonic_correction;
    const A0 = siteFractions(mNo, mNo.cells, 0.2, 0.96, 3.5, 1.4508, 23.99, 121.6, 400);
    let allEqual = true;
    for (let k = 0; k < A.length && allEqual; k++)
      for (let i = 0; i < A[k].length && allEqual; i++) if (A[k][i] !== A0[k][i]) allEqual = false;
    expect(allEqual).toBe(false);
  });
});
