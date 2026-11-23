// 手機端計算 ↔ Python 一致性：同一份 base_model.json＋同一批暫時事件，src/data/model.ts（src/core/etas.ts）
// 算出的每格期望數必須和破專題 live_update.compute_hazard 相同（相對誤差 < 1e-9）；資料狀態與近期地震列表
// 必須和 export_feed.build_feed 完全相同。對照資料由破專題 app/export_etas_parity.py 產生（AGENTS.md）。
import { describe, expect, it } from "vitest";
import fixture from "../core/__fixtures__/etas_parity.json";
import live from "../core/__fixtures__/etas_live.json";
import diskModel from "../../public/model/base_model.json";
import { buildFeed, provisionalEvents, pyRound, validateEventsDoc, validateModel, type BaseModel } from "./model";
import { decayedOmoriIntegral, legGauss, omoriIntegral, smooth } from "../core/etas";
import type { EventsDoc, StoredEvent } from "../core/events";

const model = validateModel(fixture.model);
const TOL = fixture.tolerance;

function close(actual: number, expected: number, what: string) {
  const err = Math.abs(actual - expected) / Math.max(Math.abs(expected), 1e-300);
  if (!(err < TOL)) throw new Error(`${what}：TS ${actual}，Python ${expected}，相對誤差 ${err.toExponential(2)}`);
}

interface Case {
  name: string;
  issued_at: string;
  events: StoredEvent[];
  params_override: Record<string, number> | null;
  merged_ids: string[];
  n_full?: number[][];
  n_bg?: number[][];
  data_status?: { catalog_end: string; gap_days: number; n_provisional: number; sources: string[]; undercount_by_horizon: Record<string, number> };
  recent?: unknown[];
}

const docOf = (c: Case): EventsDoc => ({
  version: 1, generated_at: c.issued_at, updated_at: c.issued_at, catalog_end: model.catalog_end, sources: {}, events: c.events,
});
const modelOf = (c: Case): BaseModel => (c.params_override ? { ...model, params: { ...model.params, ...c.params_override } } : model);

/** 同一份輸入，TS 的結果要和 Python 的答案相同：每格期望數（相對誤差 < 1e-9）、去重後的事件、資料狀態、近期地震 */
function checkCase(c: Case, doc: EventsDoc) {
  const m = modelOf(c);
  const { feed } = buildFeed(m, doc);
  expect(feed.issued_at).toBe(c.issued_at);
  const t0us = Date.parse(c.issued_at) * 1000;
  expect(provisionalEvents(m, doc, t0us).map((e) => e.id).sort()).toEqual(c.merged_ids);
  for (const [name, mat] of [["n_full", c.n_full], ["n_bg", c.n_bg]] as const) {
    if (!mat) continue;
    const got = name === "n_full" ? feed.n_full : feed.n_bg;
    expect(got.length).toBe(mat.length);
    mat.forEach((row, i) => row.forEach((v, h) => close(got[i][h], v, `${name}[${i}][${h}]`)));
  }
  if (c.data_status) {
    const { warnings: _w, ...ds } = feed.data_status;
    expect(ds).toEqual(c.data_status);
  }
  if (c.recent) expect(feed.recent).toEqual(c.recent);
}

describe("手機端計算 ↔ 破專題 live_update（app/export_etas_parity.py）", () => {
  it("對照資料用的模型檔就是 public/model/base_model.json", () => {
    expect(fixture.generated_by).toContain("export_etas_parity.py");
    expect(diskModel).toEqual(fixture.model);
  });

  for (const c of fixture.cases as unknown as Case[]) it(c.name, () => checkCase(c, docOf(c)));

  // Cloudflare 上的真資料（2026-11-22 部署後抓的 events.json 快照，`export_etas_parity.py --live`）
  for (const c of live.cases as unknown as (Case & { doc: EventsDoc })[])
    it(`線上真資料：${c.name}`, () => {
      expect(live.model_catalog_end).toBe(model.catalog_end);
      checkCase(c, validateEventsDoc(c.doc));
    });

  it("Python 的 round（剛好在中間時取偶數）", () => {
    expect(pyRound(4.25, 1)).toBe(4.2);
    expect(pyRound(4.35, 1)).toBe(4.3); // 4.35 的精確值略小於 4.35
    expect(pyRound(4.75, 1)).toBe(4.8);
    expect(pyRound(0.125, 2)).toBe(0.12);
    expect(pyRound(-2.5, 0)).toBe(-2);
    expect(pyRound(53.96479, 2)).toBe(53.96);
    expect(pyRound(Number.NaN, 1)).toBeNaN();
  });
});

describe("個別函式 ↔ numpy／scipy", () => {
  it("48 點高斯–勒讓德節點與權重", () => {
    const { x, w } = legGauss(48);
    fixture.units.gl48.x.forEach((v, i) => expect(Math.abs(x[i] - v)).toBeLessThan(1e-14));
    // 靠近 ±1 的權重有 (1 − x²) 的相消，兩邊各自約有 1e-12 的相對誤差；對積分結果的影響遠小於 1e-9
    fixture.units.gl48.w.forEach((v, i) => expect(Math.abs(w[i] - v) / v).toBeLessThan(1e-11));
  });

  it("高斯平滑（scipy.ndimage.gaussian_filter, mode=constant）＋總量調回", () => {
    for (const c of fixture.units.smooth) {
      const ni = c.field.length, nj = c.field[0].length;
      const out = smooth(Float64Array.from(c.field.flat()), ni, nj, c.sigma);
      c.out.flat().forEach((v, i) => {
        if (v === 0) expect(out[i]).toBe(0);
        else close(out[i], v, `sigma ${c.sigma} [${i}]`);
      });
    }
  });

  it("大森定律積分（含隨時間遞減的版本）", () => {
    for (const c of fixture.units.omori) {
      close(omoriIntegral(c.age, c.T, c.c, c.p), c.omori, `omori ${JSON.stringify(c)}`);
      close(decayedOmoriIntegral(c.age, c.T, c.c, c.p, c.tau), c.decayed, `decayed ${JSON.stringify(c)}`);
    }
  });
});

describe("計算時間", () => {
  it("合成的大地震案例（約 450 個近期地震）在桌機上應遠低於 0.5 秒", () => {
    const c = (fixture.cases as unknown as Case[])[1];
    buildFeed(model, docOf(c)); // 第一次含 JIT 暖機
    const runs = Array.from({ length: 5 }, () => buildFeed(model, docOf(c)).computeMs).sort((a, b) => a - b);
    console.log(`buildFeed 中位數 ${runs[2].toFixed(1)} ms（最快 ${runs[0].toFixed(1)} ms）`);
    expect(runs[2]).toBeLessThan(500);
  });
});
