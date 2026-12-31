// 震度超越機率：bins、機率換算式與整條鏈在合成小模型上的形狀（正式模型對照見 parity.test.ts）。
import { describe, expect, it } from "vitest";
import { mlBins, probabilities, siteFractions, siteFractionsAsync, siteFractionsSteps } from "./hazard";
import { synthModel } from "./__fixtures__/synthModel";

const B = 0.9, M_REF = 3.5, KAPPA = 1.5;

describe("mlBins", () => {
  it("0.1 級以上的 0.5 級區間，中點在區間內、frac 為正", () => {
    const m = synthModel();
    const { ml, frac } = mlBins(m, B, M_REF);
    expect(ml.length).toBeGreaterThan(0);
    expect(ml.length).toBe(frac.length);
    for (const [i, mu] of ml.entries()) {
      expect(mu).toBeGreaterThan(M_REF);
      expect(mu).toBeLessThanOrEqual(m.settings.ml_max);
      expect(frac[i]).toBeGreaterThan(0);
    }
  });
  it("frac 總和 = 1 − 10^(−b·(ml_max−m_ref))", () => {
    const m = synthModel();
    const { frac } = mlBins(m, B, M_REF);
    const expected = 1 - 10 ** (-B * (m.settings.ml_max - M_REF));
    expect(frac.reduce((a, b) => a + b, 0)).toBeCloseTo(expected, 9);
  });
  it("frac 隨規模遞減", () => {
    const m = synthModel();
    const { frac } = mlBins(m, B, M_REF);
    for (let i = 1; i < frac.length; i++) expect(frac[i]).toBeLessThan(frac[i - 1]);
  });
});

describe("probabilities（P = 1 − e^(−ΣAn)）", () => {
  it("n = 0 → 0", () => {
    expect(probabilities([[0.5, 0.25]], [0, 0])).toEqual([0]);
  });
  it("A、n 均勻時等於 1 − exp(−A·Σn)", () => {
    expect(probabilities([[0.5]], [2])[0]).toBeCloseTo(1 - Math.exp(-1), 14);
  });
  it("期望數越大，機率越大", () => {
    const a = [[0.3]];
    const p1 = probabilities(a, [1])[0];
    const p2 = probabilities(a, [10])[0];
    expect(p2).toBeGreaterThan(p1);
  });
});

describe("siteFractions（合成模型）", () => {
  const m = synthModel();
  const args = [m, m.cells, 1.0, B, M_REF, KAPPA, 23.5, 121.5, 400] as const;
  it("形狀 = [代碼數][格數]、全部非負", () => {
    const A = siteFractions(...args);
    expect(A).toHaveLength(2); // codes [3, 4]
    for (const row of A) {
      expect(row).toHaveLength(2);
      for (const v of row) expect(v).toBeGreaterThanOrEqual(0);
    }
  });
  it("門檻越高的震度，係數不增（同格比較）", () => {
    const A = siteFractions(...args);
    for (let i = 0; i < A[0].length; i++) expect(A[1][i]).toBeLessThanOrEqual(A[0][i] + 1e-15);
  });
  it("siteFractionsSteps 至少 yield 一次，且最終值與 siteFractions 一致", () => {
    const g = siteFractionsSteps(...args);
    let yields = 0;
    let r = g.next();
    while (!r.done) {
      yields++;
      r = g.next();
    }
    expect(yields).toBeGreaterThan(0);
    const asyncA = r.value;
    const syncA = siteFractions(...args);
    for (let k = 0; k < syncA.length; k++)
      for (let i = 0; i < syncA[k].length; i++) expect(asyncA[k][i]).toBe(syncA[k][i]);
  });
  it("siteFractionsAsync 與 siteFractions 等價", async () => {
    const a = await siteFractionsAsync(...args);
    const s = siteFractions(...args);
    for (let k = 0; k < s.length; k++)
      for (let i = 0; i < s[k].length; i++) expect(a[k][i]).toBeCloseTo(s[k][i], 12);
  });
});
