// 氣象署震度分級：常數表的形狀與 probExceed 的分支（精確值對照見 parity.test.ts）。
import { describe, expect, it } from "vitest";
import { LABELS, PGA_BOUNDS, PGA_GATE, PGV_BOUNDS, probExceed } from "./cwaScale";
import { normSf } from "./normal";

describe("常數表", () => {
  it("LABELS 共 10 個，5–9 為 5弱／5強／6弱／6強／7級", () => {
    expect(LABELS).toHaveLength(10);
    expect([...LABELS].slice(5)).toEqual(["5弱", "5強", "6弱", "6強", "7級"]);
  });
  it("PGA／PGV 下限各 9 個且嚴格遞增", () => {
    for (const bounds of [PGA_BOUNDS, PGV_BOUNDS]) {
      expect(bounds).toHaveLength(9);
      for (let i = 1; i < bounds.length; i++) expect(bounds[i]).toBeGreaterThan(bounds[i - 1]);
    }
    expect(PGA_BOUNDS[0]).toBe(0.8);
    expect(PGV_BOUNDS[0]).toBe(0.2);
    expect(PGA_GATE).toBe(80.0);
  });
});

describe("probExceed", () => {
  it("code ≤ 4：只看 PGA（忽略 PGV 參數與 rho）", () => {
    const muA = 3.0, sdA = 1.1;
    const p = probExceed(4, muA, sdA);
    expect(p).toBeCloseTo(normSf((Math.log(PGA_BOUNDS[3]) - muA) / sdA), 15);
    expect(probExceed(4, muA, sdA, 1.5, 0.8, 0.1)).toBe(p);
  });
  it("code ≥ 5 且未提供 PGV → 退回 PGA 單側（與 code ≤ 4 同公式、用該級 PGA 下限）", () => {
    const muA = 5.2, sdA = 1.0;
    expect(probExceed(5, muA, sdA)).toBeCloseTo(normSf((Math.log(PGA_BOUNDS[4]) - muA) / sdA), 15);
    expect(probExceed(7, muA, sdA, undefined, undefined, 0.9)).toBe(probExceed(7, muA, sdA));
  });
  it("code ≥ 5 且提供 PGV：聯合機率不超過任一邊緣", () => {
    const muA = 5.2, sdA = 1.0, muV = 2.6, sdV = 0.9;
    for (const code of [5, 6, 7, 8, 9]) {
      const p = probExceed(code, muA, sdA, muV, sdV, 0.7);
      const pa = normSf((Math.log(PGA_BOUNDS[code - 1]) - muA) / sdA);
      const pv = normSf((Math.log(PGV_BOUNDS[code - 1]) - muV) / sdV);
      expect(p).toBeLessThanOrEqual(Math.min(pa, pv) + 1e-12);
      expect(p).toBeGreaterThanOrEqual(0);
    }
  });
  it("mu（ln 中位數）極大 → 搖晃大 → 機率趨近 1；極小 → 機率趨近 0", () => {
    expect(probExceed(3, 30, 1.0)).toBe(1);
    expect(probExceed(3, -30, 1.0)).toBe(0);
  });
  it("門檻越高的震度，機率不增", () => {
    const muA = 4.0, sdA = 1.2, muV = 2.0, sdV = 0.9;
    let prev = Infinity;
    for (const code of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const p = probExceed(code, muA, sdA, muV, sdV, 0.7);
      expect(p).toBeLessThanOrEqual(prev + 1e-15);
      prev = p;
    }
  });
});
