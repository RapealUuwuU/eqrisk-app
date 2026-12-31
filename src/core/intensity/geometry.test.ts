// 虛擬斷層幾何：距離的基本不變量（解析解對照 scipy 見 parity.test.ts）。
import { describe, expect, it } from "vitest";
import { KM_PER_DEG, haversineKm, ruptureSizeKm, virtualRectDistances } from "./geometry";

const WC = { rld: [-2.44, 0.59] as [number, number], rw: [-1.61, 0.41] as [number, number] };

describe("haversineKm", () => {
  it("同一點距離 0", () => {
    expect(haversineKm(23.5, 121.0, 23.5, 121.0)).toBeCloseTo(0, 12);
  });
  it("赤道 1 經度 ≈ 1 緯度 ≈ 111.19 km", () => {
    expect(haversineKm(0, 0, 1, 0)).toBeCloseTo(111.19, 1);
    expect(haversineKm(0, 0, 0, 1)).toBeCloseTo(111.19, 1);
  });
  it("緯度 60° 時 1 經度約為赤道的一半", () => {
    expect(haversineKm(60, 0, 60, 1)).toBeCloseTo(55.6, 0);
  });
  it("KM_PER_DEG 常數 ≈ 6371·π/180", () => {
    expect(KM_PER_DEG).toBeCloseTo((6371 * Math.PI) / 180, 2);
  });
});

describe("ruptureSizeKm", () => {
  it("規模越大，長寬越大；恆為正", () => {
    const [l5, w5] = ruptureSizeKm(5.0, WC);
    const [l7, w7] = ruptureSizeKm(7.0, WC);
    expect(l7).toBeGreaterThan(l5);
    expect(w7).toBeGreaterThan(w5);
    expect(l5).toBeGreaterThan(0);
    expect(w5).toBeGreaterThan(0);
  });
});

describe("virtualRectDistances 不變量", () => {
  const wc = { rld: [-2.44, 0.59] as [number, number], rw: [-1.61, 0.41] as [number, number] };
  it("rjb ≤ rrup、皆非負、ztor ≥ 0", () => {
    for (const strike of [0, 45, 90, 135, 270]) {
      const d = virtualRectDistances(23.8, 121.4, 15, 6.5, strike, 45, 24.0, 121.0, wc);
      expect(d.rrup).toBeGreaterThanOrEqual(0);
      expect(d.rjb).toBeGreaterThanOrEqual(0);
      expect(d.rjb).toBeLessThanOrEqual(d.rrup + 1e-9);
      expect(d.ztor).toBeGreaterThanOrEqual(0);
    }
  });
  it("上緣到地表（深度 = 斷層寬一半）時 ztor = 0", () => {
    const halfWidth = ruptureSizeKm(5.0, wc)[1] / 2;
    const d = virtualRectDistances(23.5, 121.0, halfWidth, 5.0, 0, 90, 23.5, 121.0, wc);
    expect(d.ztor).toBe(0);
  });
  it("地點非常遠時，rrup 趨近震源距", () => {
    const d = virtualRectDistances(23.5, 121.0, 10, 5.0, 30, 45, 26.0, 121.0, wc);
    expect(d.rrup).toBeGreaterThan(250);
    expect(d.rrup).toBeLessThan(300);
  });
});
