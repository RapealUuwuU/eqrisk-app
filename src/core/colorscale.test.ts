// 地圖色階：從 ui/map.ts 抽出後的單元測試（對數機率色階、狀態倍數色階、圖例文字）。
import { describe, expect, it } from "vitest";
import {
  P_STOPS, P_LOG_MIN, P_LOG_SPAN, pStop, pctEdge,
  LV_COLORS, lvStop, P_OPACITY, lvOpacity,
  hexRgb, P_RGB, LV_RGB,
} from "./colorscale";

describe("hexRgb", () => {
  it("解析 #rrggbb", () => {
    expect(hexRgb("#e8f0f7")).toEqual([232, 240, 247]);
    expect(hexRgb("#000000")).toEqual([0, 0, 0]);
    expect(hexRgb("#ffffff")).toEqual([255, 255, 255]);
  });
});

describe("機率對數色階 pStop", () => {
  it("色階長度 7，且都是合法 hex", () => {
    expect(P_STOPS).toHaveLength(7);
    for (const c of P_STOPS) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
  });
  it("每一段的中點落在對應的 stop", () => {
    const band = P_LOG_SPAN / P_STOPS.length;
    for (let k = 0; k < P_STOPS.length; k++) {
      expect(pStop(P_LOG_MIN + (k + 0.5) * band)).toBe(k);
    }
  });
  it("低於下緣夾在 0、高於上緣夾在最後一格", () => {
    expect(pStop(-100)).toBe(0);
    expect(pStop(P_LOG_MIN)).toBe(0);
    expect(pStop(100)).toBe(P_STOPS.length - 1);
  });
  it("logP 越大，stop 不減", () => {
    let prev = 0;
    for (let logP = P_LOG_MIN; logP <= P_LOG_MIN + P_LOG_SPAN; logP += 0.1) {
      const s = pStop(logP);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
  });
});

describe("圖例文字 pctEdge", () => {
  it("第 0 格下緣為 0.001%", () => {
    expect(pctEdge(0)).toBe("0.001%");
  });
  it("格式皆為百分比字串，且隨 k 遞增", () => {
    let prev = 0;
    for (let k = 0; k < P_STOPS.length; k++) {
      const s = pctEdge(k);
      expect(s).toMatch(/^\d+(\.\d+)?%$/);
      const v = parseFloat(s);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });
});

describe("狀態色階 lvStop（對數倍數，邊界對齊 LEVEL_EDGES 1.5／3／10）", () => {
  it("LV_COLORS 長度 4，且都是合法 hex", () => {
    expect(LV_COLORS).toHaveLength(4);
    for (const c of LV_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
  });
  it("倍數 1 → stop 0（和平常一樣）", () => {
    expect(lvStop(0)).toBe(0);
  });
  it("低於 1.5 → 0；達 1.5 → 1；達 3 → 2；達 10 → 3", () => {
    expect(lvStop(Math.log10(1.499))).toBe(0);
    expect(lvStop(Math.log10(1.5))).toBe(1);
    expect(lvStop(Math.log10(2.99))).toBe(1);
    expect(lvStop(Math.log10(3))).toBe(2);
    expect(lvStop(Math.log10(9.99))).toBe(2);
    expect(lvStop(Math.log10(10))).toBe(3);
    expect(lvStop(2)).toBe(3);
  });
});

describe("透明度與 RGB 快取", () => {
  it("lvOpacity：stop 0 幾乎透明，其餘 0.6", () => {
    expect(lvOpacity(0)).toBe(0.12);
    expect(lvOpacity(1)).toBe(0.6);
    expect(lvOpacity(2)).toBe(0.6);
    expect(lvOpacity(3)).toBe(0.6);
  });
  it("P_OPACITY 固定 0.62", () => {
    expect(P_OPACITY).toBe(0.62);
  });
  it("P_RGB／LV_RGB 與 hexRgb 逐一對應", () => {
    expect(P_RGB).toEqual(P_STOPS.map(hexRgb));
    expect(LV_RGB).toEqual(LV_COLORS.map(hexRgb));
  });
});
