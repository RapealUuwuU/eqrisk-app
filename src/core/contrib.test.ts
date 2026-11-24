// 貢獻因子：拆開來的「背景＋每個地震」加起來，必須等於畫面上用的完整模型期望數（同一個區域、同一個時間長度）。
import { describe, expect, it } from "vitest";
import fixture from "./__fixtures__/etas_parity.json";
import { buildFeed, validateModel, type BaseModel } from "../data/model";
import { contributions } from "./etas";
import { pointWeights } from "./hazard";
import type { EventsDoc, StoredEvent } from "./events";

const model = validateModel(fixture.model);

interface Case { name: string; issued_at: string; events: StoredEvent[]; params_override: Record<string, number> | null }

function check(m: BaseModel, c: Case) {
  const doc: EventsDoc = { version: 1, generated_at: c.issued_at, updated_at: c.issued_at, catalog_end: m.catalog_end, sources: {}, events: c.events };
  const built = buildFeed(m, doc);
  const { feed, input, t0us } = built;
  expect(input).toBeDefined();
  let worst = 0;
  for (const [lat, lon] of [[23.98, 121.6], [22.63, 120.3], [25.03, 121.56], [23.5, 120.9]]) {
    const w = pointWeights(feed, lat, lon, 50);
    feed.horizons_days.forEach((_T, h) => {
      const ref = feed.n_full.reduce((s, row, i) => s + row[h] * w[i], 0);
      const c = contributions(input!, t0us!, h, w);
      worst = Math.max(worst, Math.abs(c.total - ref) / Math.max(ref, 1e-300));
      // 每一項都不是負的，而且由大到小
      for (let k = 1; k < c.events.length; k++) expect(c.events[k - 1].n).toBeGreaterThanOrEqual(c.events[k].n);
      expect(c.bg).toBeGreaterThan(0);
    });
  }
  expect(worst).toBeLessThan(1e-9);
}

describe("contributions", () => {
  const cases = fixture.cases as unknown as Case[];
  it("背景＋各地震＝完整模型（目前參數）", () => {
    for (const c of cases) check(model, c);
  });
  it("規模分箱的平滑（d_frac > 0）也加得起來", () => {
    const m = { ...model, params: { ...model.params, d_frac: 0.5 } };
    check(m, cases[0]);
  });
});
