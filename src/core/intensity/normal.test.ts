// 常態分布工具：對稱性、夾值、與二元常態的性質（精度對照 scipy 見 parity.test.ts）。
import { describe, expect, it } from "vitest";
import { bvnUpper, gaussLegendre, normCdf, normSf } from "./normal";

describe("normCdf / normSf", () => {
  it("對稱：Φ(x) + Φ(−x) = 1", () => {
    for (const x of [0.1, 0.5, 1.5, 3.0, 7.0]) expect(normCdf(x) + normCdf(-x)).toBeCloseTo(1, 14);
  });
  it("|x| > 8.3 直接夾成 0／1", () => {
    expect(normCdf(8.4)).toBe(1);
    expect(normCdf(-8.4)).toBe(0);
  });
  it("normSf 是 normCdf(−x)", () => {
    for (const x of [-2, 0, 1, 3.3]) expect(normSf(x)).toBe(normCdf(-x));
    expect(normSf(1)).toBeCloseTo(0.15865525393145707, 14);
  });
  it("normSf 嚴格遞減", () => {
    let prev = Infinity;
    for (const x of [-3, -1, 0, 1, 2, 4]) {
      const v = normSf(x);
      expect(v).toBeLessThan(prev);
      prev = v;
    }
  });
});

describe("gaussLegendre", () => {
  it("權重總和 = 2（區間 [-1, 1]）", () => {
    for (const n of [4, 12, 24]) {
      const { w } = gaussLegendre(n);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(2, 12);
    }
  });
  it("節點對稱且落在 [-1, 1]", () => {
    const n = 12;
    const { x } = gaussLegendre(n);
    for (const v of x) expect(Math.abs(v)).toBeLessThanOrEqual(1);
    for (let i = 0; i < n / 2; i++) expect(x[i]).toBeCloseTo(-x[n - 1 - i], 12);
  });
  it("積分 ∫₋₁¹ x² dx = 2/3", () => {
    const { x, w } = gaussLegendre(8);
    const got = x.reduce((acc, xi, i) => acc + w[i] * xi * xi, 0);
    expect(got).toBeCloseTo(2 / 3, 13);
  });
});

describe("bvnUpper", () => {
  it("rho = 0 → 兩邊緣相乘", () => {
    for (const [h, k] of [[0, 0], [0.5, -1], [2, 1.5]] as const) {
      expect(bvnUpper(h, k, 0)).toBeCloseTo(normSf(h) * normSf(k), 14);
    }
  });
  it("|rho| ≥ 0.95 → RangeError", () => {
    expect(() => bvnUpper(0, 0, 0.95)).toThrow(RangeError);
    expect(() => bvnUpper(0, 0, -0.95)).toThrow(RangeError);
    expect(() => bvnUpper(0, 0, 1)).toThrow(RangeError);
  });
  it("結果夾在 [0, 1] 之間（極端處貼齊邊界）", () => {
    expect(bvnUpper(-10, -10, 0.7)).toBe(1);
    expect(bvnUpper(10, 10, 0.7)).toBeLessThan(1e-12);
    expect(bvnUpper(10, 10, 0.7)).toBeGreaterThanOrEqual(0);
  });
  it("不超過任一邊緣尾機率（聯集上界）", () => {
    for (const rho of [-0.5, 0, 0.5, 0.9]) {
      for (const [h, k] of [[0.3, 1.2], [-0.8, 0.4], [2, 0.1]] as const) {
        const p = bvnUpper(h, k, rho);
        expect(p).toBeLessThanOrEqual(Math.min(normSf(h), normSf(k)) + 1e-12);
      }
    }
  });
  it("h 增加時聯合上尾機率不增", () => {
    let prev = Infinity;
    for (const h of [-2, -1, 0, 1, 2]) {
      const p = bvnUpper(h, 0.5, 0.6);
      expect(p).toBeLessThanOrEqual(prev + 1e-15);
      prev = p;
    }
  });
});
