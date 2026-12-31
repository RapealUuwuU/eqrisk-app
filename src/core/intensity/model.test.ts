// 模型檔驗證與 vs30 內插：用合成小模型測分支（正式係數見 isotonic.test.ts／parity.test.ts）。
import { describe, expect, it } from "vitest";
import { IntensityModelError, mlPgaOffset, mwFromMl, validateIntensityModel, vs30At } from "./model";
import { synthModel } from "./__fixtures__/synthModel";

describe("validateIntensityModel", () => {
  it("合法合成模型通過", () => {
    expect(validateIntensityModel(synthModel()).name).toBe("synthetic-test");
  });
  it("合法模型＋一致的 feed cells → 通過", () => {
    const m = synthModel();
    expect(() => validateIntensityModel(m, { lat: [...m.cells.lat], lon: [...m.cells.lon] })).not.toThrow();
  });
  it("版本不對 → IntensityModelError", () => {
    const m = { ...synthModel(), version: 2 } as unknown;
    expect(() => validateIntensityModel(m)).toThrow(IntensityModelError);
  });
  it("深度分布列長不對 → 拋例外", () => {
    const m = synthModel();
    m.depth_frac = [[0.7, 0.3]]; // 只剩 1 列
    expect(() => validateIntensityModel(m)).toThrow(IntensityModelError);
  });
  it("深度分布每列長度不符 depth_edges−1 → 拋例外", () => {
    const m = synthModel();
    m.depth_frac = [
      [0.7, 0.3, 0.1],
      [0.5, 0.5, 0.1],
    ];
    expect(() => validateIntensityModel(m)).toThrow(IntensityModelError);
  });
  it("Vs30 列數與 lats 不一致 → 拋例外", () => {
    const m = synthModel();
    m.vs30 = { ...m.vs30, values: [[300, 400]] };
    expect(() => validateIntensityModel(m)).toThrow(IntensityModelError);
  });
  it("feed 格數不同 → 拋例外", () => {
    const m = synthModel();
    expect(() => validateIntensityModel(m, { lat: [23.0], lon: [121.0] })).toThrow(IntensityModelError);
  });
  it("feed 格子順序不同 → 拋例外", () => {
    const m = synthModel();
    expect(() => validateIntensityModel(m, { lat: [24.0, 23.0], lon: [122.0, 121.0] })).toThrow(IntensityModelError);
  });
});

describe("mwFromMl", () => {
  const f = synthModel().ml_to_mw; // a=0, b=1, c=0.2, h=5, g=0.001, cap=30
  it("ML 低於 h 時沒有 c 項", () => {
    expect(mwFromMl(4.0, 10, f)).toBeCloseTo(0 + 1 * 4.0 + 0 + 0.001 * 10, 12);
  });
  it("ML 高於 h 時加上 c·(ML−h)", () => {
    expect(mwFromMl(6.0, 10, f)).toBeCloseTo(6.0 + 0.2 * 1.0 + 0.001 * 10, 12);
  });
  it("深度超過上限時夾在 depth_cap_km", () => {
    expect(mwFromMl(4.0, 100, f)).toBeCloseTo(4.0 + 0.001 * 30, 12);
  });
  it("depth_cap_km = null 時用實際深度", () => {
    expect(mwFromMl(4.0, 100, { ...f, depth_cap_km: null })).toBeCloseTo(4.0 + 0.001 * 100, 12);
  });
});

describe("mlPgaOffset", () => {
  const c = synthModel().pga_ml_correction; // c0=0.3, c1=0.12, h=4.5
  it("ML ≤ h → 等於 c0", () => {
    expect(mlPgaOffset(4.0, c)).toBeCloseTo(0.3, 12);
  });
  it("ML 越大 offset 越小，到 0 為止", () => {
    expect(mlPgaOffset(5.0, c)).toBeLessThan(0.3);
    expect(mlPgaOffset(100, c)).toBe(0);
  });
});

describe("vs30At（雙線性＋邊界夾）", () => {
  const m = synthModel(); // lats 22/25, lons 120/123, values [[300,400],[500,600]]
  it("網格節點取到原值", () => {
    expect(vs30At(m, 22, 120)).toBeCloseTo(300, 9);
    expect(vs30At(m, 25, 123)).toBeCloseTo(600, 9);
  });
  it("中心為四個角的平均", () => {
    expect(vs30At(m, 23.5, 121.5)).toBeCloseTo(450, 9);
  });
  it("超出網格外 → 夾在邊界值", () => {
    expect(vs30At(m, -50, -50)).toBeCloseTo(300, 9); // 西南角外
    expect(vs30At(m, 99, -50)).toBeCloseTo(500, 9); // 西北角外（lat 夾、lon 夾）
    expect(vs30At(m, -50, 999)).toBeCloseTo(400, 9); // 東南角外
    expect(vs30At(m, 99, 999)).toBeCloseTo(600, 9); // 東北角外
  });
});
