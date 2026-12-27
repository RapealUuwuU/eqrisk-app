import { describe, expect, it } from "vitest";
import { validateVerifyLog, verdictRatio } from "../data/verifylog";
import { defaultLogFilter, filterRows, logStats, renderLog, curveSvg, twDate } from "./log";

const cols = ["id", "t", "lat", "lon", "ml", "dep", "int", "no", "place", "flags", "parent", "r7d", "r1d", "r1h", "r10m", "p1h", "p10m", "pbg1h", "bg1h", "rc"];
const raw = {
  version: 1, generated_at: "2026-11-24T13:00:00Z", catalog_end: "2026-09-29T01:00:10Z", model_version: "v1.2",
  rule: { radius_km: 50, horizon_days: 3, hit_ratio: 1.5, levels: [1.5, 3, 10], train_end: "2015-01-01", kappa: 1.765 },
  curve_offsets_h: [-24, -1, 1, 24], columns: cols,
  rows: [
    [1, "2024-04-02T23:58:09Z", 23.82, 121.56, 7.1, 15.5, "6強", "019", "花蓮縣政府南南西方 13.6 公里", "C", null, 0.9, 0.84, 0.83, 0.82, 0.0006, 0.0006, 0.0007, 0.22, 0.51],
    [2, "2024-04-03T00:11:26Z", 24.0, 121.6, 6.5, 20, "5弱", "020", "花蓮縣政府北北東方 15.7 公里", "C", 1, 0.8, 0.75, 0.74, 250, 0.0018, 0.6, 0.0025, 0.25, 1.7],
    [3, "2010-01-01T00:00:00Z", 22.5, 120.5, 5.2, 10, "4", "001", "屏東縣", "TC", null, 2, 2, 2.1, 2.1, 0.01, 0.01, 0.005, 0.4, 0.8],
    [4, "2020-01-01T00:00:00Z", 26.5, 119.5, 5.0, 10, null, null, "連江縣", "X", null, null, null, null, null, null, null, null, null, null],
    ["壞", "x", 0, 0, 0, null, null, null, null, "", null],
  ],
};

describe("verify log", () => {
  const log = validateVerifyLog(raw);
  it("丟掉壞列、新的在前", () => {
    expect(log.rows.map((r) => r.id)).toEqual([2, 1, 4, 3]);
    expect(log.byId.get(3)?.train).toBe(true);
    expect(log.byId.get(4)?.outside).toBe(true);
  });
  it("主震看 1 小時前、餘震看 10 分鐘前", () => {
    expect(verdictRatio(log.byId.get(1)!)).toBe(0.83);
    expect(verdictRatio(log.byId.get(2)!)).toBe(250);
  });
  it("篩選與摘要", () => {
    const f = { ...defaultLogFilter(), minM: 5 };
    expect(filterRows(log, { ...f, period: "test" }).map((r) => r.id)).toEqual([2, 1, 4]);
    expect(filterRows(log, { ...f, kind: "after" }).map((r) => r.id)).toEqual([2]);
    expect(filterRows(log, { ...f, result: "hit" }).map((r) => r.id)).toEqual([2, 3]);
    expect(filterRows(log, { ...f, q: "花蓮 2024-04-03" }).map((r) => r.id)).toEqual([2, 1]);
    const st = logStats(filterRows(log, { ...f, kind: "main" }), 1.5);
    expect(st.scored).toBe(2); // 範圍外的不算
    expect(st.hit).toBe(0.5);
    expect(st.ctrl).toBe(0);
  });
  it("畫面跳脫文字、時間是台灣時間", () => {
    const evil = validateVerifyLog({ ...raw, rows: [[9, "2024-01-01T00:00:00Z", 23, 121, 5, 10, null, null, "<img src=x>", "", null, 1, 1, 1, 1, 0.1, 0.1, 0.1, 0.5, 1]] });
    const html = renderLog({ status: "ok", log: evil }, defaultLogFilter(), null);
    expect(html).not.toContain("<img src=x>");
    expect(twDate("2024-04-02T23:58:09Z")).toBe("2024-04-03 07:58");
  });
  it("曲線圖畫得出來", () => {
    const svg = curveSvg([[-24, 0.8, 0.01], [-1, 0.9, 0.01], [1, 300, 0.5], [24, 40, 0.2]], 1.5);
    expect(svg).toContain("<svg");
    expect(svg).toContain("地震");
  });
});
