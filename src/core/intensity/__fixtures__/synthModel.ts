// 最小合法合成模型（2 格、2 個深度區間、2 個震度代碼），供單元測試共用。
// 數值為合成測試用途，非任何擬合結果；模型檔本身不部署、不進正式資料流。
import type { IntensityModel } from "../model";

export function synthModel(): IntensityModel {
  return {
    version: 1,
    name: "synthetic-test",
    issue_of_snapshot: "2026-12-31T00:00:00Z",
    settings: {
      ml_max: 5.0,
      dml: 0.5,
      dip: 45,
      rake: 30,
      n_strikes: 2,
      finite_mw: 6.0,
      crustal_max_km: 50,
      depth_edges: [0, 20, 50],
      dlny_dmw: { pga: 0.5, pgv: 0.3 },
      codes: [3, 4],
      wc94_all: { rld: [-2.44, 0.59], rw: [-1.61, 0.41] },
    },
    ml_to_mw: { a: 0, b: 1, c: 0.2, h: 5.0, g: 0.001, depth_cap_km: 30, sigma: 0.1 },
    component: { mu_ln_pga: 0, mu_ln_pgv: 0, sd: 0.5 },
    pgv_site: { c: 0.4, vs30_ref: 400 },
    rho: 0.7,
    pga_ml_correction: { c0: 0.3, c1: 0.12, h: 4.5 },
    cells: { lat: [23.0, 24.0], lon: [121.0, 122.0] },
    depth_frac: [
      [0.7, 0.3],
      [0.5, 0.5],
    ],
    vs30: {
      lats: [22, 25],
      lons: [120, 123],
      values: [
        [300, 400],
        [500, 600],
      ],
      source: "synthetic",
    },
    counties: [
      { name: "測試縣甲", lat: 23.5, lon: 121.5 },
      { name: "測試縣乙", lat: 24.2, lon: 122.2 },
    ],
    known_bias: {},
  };
}
