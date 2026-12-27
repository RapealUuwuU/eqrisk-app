// TS 與破專題 Python 版（pipeline/src/intensity/）逐值對照。答案由破專題 app/export_intensity_model.py 產生。
import { describe, expect, it } from "vitest";
import fx from "./__fixtures__/parity.json";
import modelJson from "../../../public/model/intensity_v0.json";
import { bvnUpper, normCdf } from "./normal";
import { probExceed } from "./cwaScale";
import { liuTsaiLnY, mechanismFlags, phungLnPgaGal } from "./gmpe";
import { virtualRectDistances } from "./geometry";
import { mlPgaOffset, mwFromMl, validateIntensityModel, vs30At } from "./model";
import { siteFractions } from "./hazard";

const model = validateIntensityModel(modelJson);
const maxRel = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]) / Math.max(Math.abs(b[i]), 1e-300)));
const maxAbs = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

describe("常態分布", () => {
  it("Φ 的已知值", () => {
    expect(normCdf(0)).toBe(0.5);
    expect(normCdf(1.959963984540054)).toBeCloseTo(0.975, 12);
    expect(normCdf(-3)).toBeCloseTo(0.0013498980316301, 13);
  });
  it("二元常態上象限和 scipy（Owen T）一致", () => {
    const b = fx.bvn;
    const got = b.h.map((h: number, i: number) => bvnUpper(h, b.k[i], b.rho[i]));
    expect(maxAbs(got, b.upper)).toBeLessThan(1e-10);
  });
});

describe("地動預估式與換算", () => {
  it("Phung 2020 ln PGA（gal）", () => {
    const p = fx.phung;
    const got = p.mw.map((mw: number, i: number) => {
      const [rv, nm] = mechanismFlags(p.rake[i]);
      return phungLnPgaGal(mw, p.rrup[i], p.rjb[i], p.rx[i], p.ztor[i], p.dip[i], rv, nm, p.vs30[i]);
    });
    expect(maxAbs(got, p.ln_pga_gal)).toBeLessThan(1e-9);
  });
  it("Liu & Tsai 2005 與 PGV 場址修正", () => {
    const l = fx.liutsai;
    expect(maxAbs(l.mw.map((m: number, i: number) => liuTsaiLnY(m, l.rhypo[i], "PGV")), l.ln_pgv)).toBeLessThan(1e-12);
    expect(maxAbs(l.mw.map((m: number, i: number) => liuTsaiLnY(m, l.rhypo[i], "PGA")), l.ln_pga)).toBeLessThan(1e-12);
    const site = fx.phung.vs30.map((v: number) => model.pgv_site.c * Math.log(v / model.pgv_site.vs30_ref));
    expect(maxAbs(site, l.site_adj)).toBeLessThan(1e-12);
  });
  it("ML→Mw 與小規模修正", () => {
    const g = fx.mag;
    expect(maxAbs(g.ml.map((m: number, i: number) => mwFromMl(m, g.depth[i], model.ml_to_mw)), g.mw)).toBeLessThan(1e-12);
    expect(maxAbs(g.ml.map((m: number) => mlPgaOffset(m, model.pga_ml_correction)), g.offset)).toBeLessThan(1e-12);
  });
  it("氣象署定級的超越機率（含 PGA×PGV 聯合）", () => {
    const e = fx.exceed;
    for (const code of [3, 4, 5, 6, 7]) {
      const got = e.mu_a.map((a: number, i: number) => probExceed(code, a, e.sd_a, e.mu_v[i], e.sd_v, e.rho));
      expect(maxAbs(got, (e.p as Record<string, number[]>)[String(code)])).toBeLessThan(1e-10);
    }
  });
  it("Vs30 內插", () => {
    const v = fx.vs30;
    expect(maxAbs(v.lat.map((la: number, i: number) => vs30At(model, la, v.lon[i])), v.vs30)).toBeLessThan(1e-9);
  });
  it("虛擬斷層距離", () => {
    const r = fx.rect;
    const got = r.lat.map((la: number, i: number) =>
      virtualRectDistances(la, r.lon[i], r.depth[i], r.mw[i], r.strike[i], 45, 24.0, 121.0, model.settings.wc94_all));
    expect(maxAbs(got.map((d) => d.rrup), r.rrup)).toBeLessThan(1e-9);
    expect(maxAbs(got.map((d) => d.rjb), r.rjb)).toBeLessThan(1e-9);
    expect(maxAbs(got.map((d) => d.rx), r.rx)).toBeLessThan(1e-9);
    expect(maxAbs(got.map((d) => d.ztor), r.ztor)).toBeLessThan(1e-9);
  });
});

// 正式係數 m1-isotonic-v2 接上後，APP 側 PGA 鏈已校正；破專題 Python 參考無 isotonic 實作
// （app/export_intensity_model.py 不存在），fixture 無法由 Python 重產。依 Muse／Xie 2026-12-27 裁決
// 「重擬 fixture 接受 M1 新基準」：sites[].A 已以校正後實作重算覆寫（fixture 頂層 sites_regen 記載）；
// 其餘區段仍為原始 Python 產物。注意：sites[].A 現在為 golden-master 自洽基準，不再是跨語言 parity 驗證。
// 未驗收不部署。
describe("整條鏈：三個地點的 A_k（每格）", () => {
  for (const s of fx.sites) {
    it(`${s.name}`, () => {
      const A = siteFractions(model, model.cells, 0.2, fx.b, fx.m_ref, fx.kappa, s.lat, s.lon, s.vs30);
      for (let k = 0; k < A.length; k++) {
        const ref = (s.A as number[][])[k];
        const tot = ref.reduce((x, y) => x + y, 0);
        const gotTot = A[k].reduce((x, y) => x + y, 0);
        expect(Math.abs(gotTot - tot) / tot).toBeLessThan(1e-8);
        expect(maxAbs(A[k], ref)).toBeLessThan(1e-9 * Math.max(...ref));
      }
    });
  }
  it("相對誤差（報告用）", () => {
    const s = fx.sites[0];
    const A = siteFractions(model, model.cells, 0.2, fx.b, fx.m_ref, fx.kappa, s.lat, s.lon, s.vs30);
    expect(maxRel(A[1].filter((_, i) => (s.A as number[][])[1][i] > 1e-12), (s.A as number[][])[1].filter((x: number) => x > 1e-12))).toBeLessThan(1e-6);
  });
});
