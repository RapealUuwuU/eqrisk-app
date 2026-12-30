// 事後對答案的手機現算：同一個時間點、同一份資料，算出的 3 天期望數要和首頁（buildFeed）完全相同。
import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/etas_parity.json";
import { buildFeed, validateModel } from "../data/model";
import { expectedAt, gkWindow, liveRows } from "./livelog";
import { pointWeights } from "./hazard";
import type { EventsDoc, StoredEvent } from "./events";

const model = validateModel(fixture.model);
interface Case { issued_at: string; events: StoredEvent[] }
const docOf = (c: Case): EventsDoc => ({ version: 1, generated_at: c.issued_at, updated_at: c.issued_at, catalog_end: model.catalog_end, sources: {}, events: c.events });

describe("livelog", () => {
  it("和首頁同一套：同時間點的 3 天期望數相同", () => {
    for (const c of fixture.cases as unknown as Case[]) {
      const doc = docOf(c);
      const { feed, t0us } = buildFeed(model, doc);
      const h = feed.horizons_days.indexOf(3);
      for (const [lat, lon] of [[23.98, 121.6], [22.63, 120.3]]) {
        const w = pointWeights(feed, lat, lon, 50);
        const ref = feed.n_full.reduce((s, row, i) => s + row[h] * w[i], 0);
        const refBg = feed.n_bg.reduce((s, row, i) => s + row[h] * w[i], 0);
        const n = expectedAt(model, doc, t0us!, w)!;
        expect(Math.abs(n.full - ref) / ref).toBeLessThan(1e-9);
        expect(Math.abs(n.bg - refBg) / refBg).toBeLessThan(1e-9);
      }
    }
  });

  it("新地震變成紀錄列：負的 id、標手機現算、有倍數；正式目錄之前的時間不算", () => {
    const catEnd = Date.parse(model.catalog_end);
    const c = (fixture.cases as unknown as Case[]).find((x) => x.events.some((e) => Date.parse(e.time) > catEnd))!;
    const doc = docOf(c);
    const { feed } = buildFeed(model, doc);
    const rows = liveRows({ model, doc, kappa: 1.765, weightsAt: (la, lo) => pointWeights(feed, la, lo, 50) }, []);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.id).toBeLessThan(0);
      expect(r.live).toBe(true);
      expect(r.rc).toBeNull();
      if (r.r1h !== null) expect(r.r1h).toBeGreaterThan(0);
    }
    expect(expectedAt(model, doc, model.catalog_end_us - 1, [1])).toBeNull();
  });

  it("GK 視窗和匯出程式相同", () => {
    const [d, t] = gkWindow(7);
    expect(d).toBeCloseTo(10 ** (0.1238 * 7 + 0.983), 9);
    expect(t).toBeCloseTo(10 ** (0.032 * 7 + 2.7389), 9);
    expect(gkWindow(5)[1]).toBeCloseTo(10 ** (0.5409 * 5 - 0.547), 9);
  });
});
