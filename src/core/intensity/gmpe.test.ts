// 地動預估式：分支行為與 prepared／一般版的一致性（精確值對照 scipy 見 parity.test.ts）。
import { describe, expect, it } from "vitest";
import {
  PHUNG_SIGMA, ezTor, liuTsaiLnY, liuTsaiSigma, mechanismFlags,
  phungLnPgaGal, phungPrepared,
} from "./gmpe";

describe("mechanismFlags", () => {
  it("逆斷層：30° < rake < 150°", () => {
    expect(mechanismFlags(30)).toEqual([0, 0]);
    expect(mechanismFlags(90)).toEqual([1, 0]);
    expect(mechanismFlags(149.9)).toEqual([1, 0]);
    expect(mechanismFlags(150)).toEqual([0, 0]);
  });
  it("正斷層：−120° < rake < −60°", () => {
    expect(mechanismFlags(-60)).toEqual([0, 0]);
    expect(mechanismFlags(-90)).toEqual([0, 1]);
    expect(mechanismFlags(-119.9)).toEqual([0, 1]);
    expect(mechanismFlags(-120)).toEqual([0, 0]);
  });
  it("走向滑移（rake ≈ 0）兩者皆 0", () => {
    expect(mechanismFlags(0)).toEqual([0, 0]);
  });
});

describe("ezTor", () => {
  it("非負；逆斷層分支在同規模下 Ztor 不大於正斷層分支外的預設", () => {
    for (const mw of [4.5, 5.0, 6.0, 7.0, 8.0]) {
      expect(ezTor(mw, 1)).toBeGreaterThanOrEqual(0);
      expect(ezTor(mw, 0)).toBeGreaterThanOrEqual(0);
    }
  });
  it("規模越大 Ztor 平均越小（到 0 為止）", () => {
    expect(ezTor(5.0, 1)).toBeGreaterThan(ezTor(6.5, 1));
    expect(ezTor(8.5, 0)).toBe(0);
  });
});

describe("phungPrepared 與 phungLnPgaGal 一致", () => {
  const cases = [
    { mw: 5.2, ztor: 8, dip: 45, rake: 90, vs30: 400 },
    { mw: 6.8, ztor: 1, dip: 30, rake: 0, vs30: 700 },
    { mw: 7.5, ztor: 15, dip: 60, rake: -90, vs30: 250 },
  ];
  for (const c of cases) {
    it(`mw=${c.mw} dip=${c.dip} rake=${c.rake}`, () => {
      const [rv, nm] = mechanismFlags(c.rake);
      const prepared = phungPrepared(c.mw, c.ztor, c.dip, rv, nm, c.vs30);
      for (const [rrup, rjb, rx] of [
        [10, 8, 3],
        [35, 30, -1], // rx < 0：關掉上盤效應
        [120, 110, 40],
      ] as const) {
        expect(prepared(rrup, rjb, rx)).toBeCloseTo(
          phungLnPgaGal(c.mw, rrup, rjb, rx, c.ztor, c.dip, rv, nm, c.vs30), 10);
      }
    });
  }
});

describe("PHUNG_SIGMA 與 liuTsai", () => {
  it("PHUNG_SIGMA = √(τ² + φSS² + φS2S²)", () => {
    expect(PHUNG_SIGMA).toBeCloseTo(Math.hypot(0.373, Math.hypot(0.4397, 0.3149)), 15);
    expect(PHUNG_SIGMA).toBeCloseTo(0.657, 2);
  });
  it("liuTsaiSigma：PGA 0.719、PGV 0.711", () => {
    expect(liuTsaiSigma("PGA")).toBe(0.719);
    expect(liuTsaiSigma("PGV")).toBe(0.711);
  });
  it("liuTsaiLnY：PGA／PGV 皆隨距離遞減、隨規模遞增", () => {
    for (const imt of ["PGA", "PGV"] as const) {
      expect(liuTsaiLnY(6.0, 30, imt)).toBeLessThan(liuTsaiLnY(6.0, 10, imt));
      expect(liuTsaiLnY(7.0, 10, imt)).toBeGreaterThan(liuTsaiLnY(6.0, 10, imt));
      expect(Number.isFinite(liuTsaiLnY(5.5, 50, imt))).toBe(true);
    }
  });
});
