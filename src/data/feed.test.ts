// Feed 的驗證與退回順序（審查 H1、H2、S-12）：主要網址 → 備援網址 → 上次成功的資料 → 只用正式目錄 → 假資料。
import { describe, expect, it } from "vitest";
import { FeedError, loadFeed, staleHours, validateFeed } from "./feed";
import { makeMockFeed } from "./mock";
import fixture from "../core/__fixtures__/etas_parity.json";
import type { EventsDoc, StoredEvent } from "../core/events";

const real = () => ({ ...structuredClone(makeMockFeed(new Date("2026-11-17T12:00:00Z"))), mock: false });

class MemStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const downFetch = (async () => {
  throw new TypeError("Failed to fetch");
}) as unknown as typeof fetch;

// 依網址回應的假伺服器：模型檔＋兩個暫時資料網址
const MODEL = "test://site/model/base_model.json";
const URLS = ["test://primary/v1/events.json", "test://backup/v1/events.json"];
const doc = (over: Partial<EventsDoc> = {}): EventsDoc => ({
  version: 1, generated_at: "2026-12-05T08:05:00Z", updated_at: "2026-12-05T08:04:30Z", catalog_end: "2026-09-29T09:00:10.890Z",
  sources: {
    usgs: { enabled: true, label: "USGS", last_try_at: "2026-12-05T08:04:30Z", last_ok_at: "2026-12-05T08:04:30Z", error: null, n_last: 9, cap_hit: false },
    cwa_a0015: { enabled: true, label: "CWA 有感報告（顯著）", last_try_at: "2026-12-05T08:00:00Z", last_ok_at: "2026-12-05T05:00:00Z", error: "HTTP 500", n_last: 16, cap_hit: true },
  },
  events: (fixture.cases[0].events as StoredEvent[]), ...over,
});
type Route = Record<string, unknown | "down" | number>;
const routed = (r: Route) => (async (input: RequestInfo | URL) => {
  const v = r[String(input)];
  if (v === undefined || v === "down") throw new TypeError("Failed to fetch");
  if (typeof v === "number") return new Response("err", { status: v });
  return new Response(JSON.stringify(v), { status: 200 });
}) as unknown as typeof fetch;
const NOW = () => Date.parse("2026-12-05T08:20:00Z");
const load = (r: Route, st: MemStorage | null = new MemStorage()) => loadFeed(routed(r), st, URLS, MODEL, NOW);

describe("validateFeed", () => {
  it("合法的 feed 原樣通過，而且只留下已知欄位", () => {
    const f = { ...real(), extra: "<script>" };
    const v = validateFeed(f);
    expect(v.cells.lat.length).toBe(f.cells.lat.length);
    expect(v.n_full[0]).toEqual(f.n_full[0]);
    expect("extra" in v).toBe(false);
  });

  it("舊 feed 沒有 params.kappa：補 1（卜瓦松）；有的話要在 1–20 之間", () => {
    const f = real();
    const old = { ...f, params: { b: f.params.b, m_ref: f.params.m_ref } };
    expect(validateFeed(old).params.kappa).toBe(1);
    expect(validateFeed({ ...f, params: { ...old.params, kappa: 1.6 } }).params.kappa).toBe(1.6);
    expect(() => validateFeed({ ...f, params: { ...old.params, kappa: 0.5 } })).toThrow(FeedError);
  });

  it("近期地震的來源只接受 GDMS、CWA、USGS（擋下塞進 HTML 的字串）", () => {
    const f = real();
    f.recent[0].source = '<img src=x onerror="alert(1)">' as never;
    expect(() => validateFeed(f)).toThrow(FeedError);
  });

  it("數字欄位不能是字串、NaN、負的期望數", () => {
    const a = real();
    (a.recent[0] as unknown as { depth_km: unknown }).depth_km = "<b>10</b>";
    expect(() => validateFeed(a)).toThrow(/depth_km/);
    const b = real();
    b.n_full[3][2] = Number.NaN;
    expect(() => validateFeed(b)).toThrow(/n_full\[3\]\[2\]/);
    const c = real();
    c.n_bg[0][0] = -1;
    expect(() => validateFeed(c)).toThrow(/n_bg/);
  });

  it("長度對不上、時間長度沒有遞增、版本不對都擋下", () => {
    const a = real();
    a.n_full.pop();
    expect(() => validateFeed(a)).toThrow(/列數/);
    const b = real();
    b.horizons_days = [1, 1, 2];
    expect(() => validateFeed(b)).toThrow(/遞增/);
    expect(() => validateFeed({ ...real(), version: 2 })).toThrow(/版本/);
    expect(() => validateFeed(null)).toThrow(FeedError);
  });
});

describe("loadFeed 的退回順序", () => {
  it("主要網址成功：在手機上算出 Feed（發布時間＝資料更新時間取到 15 分鐘），並存一份在本機", async () => {
    const st = new MemStorage();
    const r = await load({ [MODEL]: fixture.model, [URLS[0]]: doc() }, st);
    expect(r.origin).toBe("network");
    expect(r.via).toBe("主要");
    expect(r.error).toBeNull();
    expect(r.feed.mock).toBe(false);
    expect(r.feed.issued_at).toBe("2026-12-05T08:00:00Z");
    expect(r.feed.data_status.n_provisional).toBe(0); // 暫時事件都早於新正式目錄結束（2026-11-30T23:24:38Z），不再算暫時資料
    expect(typeof r.computeMs).toBe("number");
    expect(st.getItem("eqrisk.feed")).not.toBeNull();
    // 來源的提醒：CWA 已 3 小時沒有更新成功、回滿上限
    const warn = (r.feed.data_status.warnings ?? []).join(" | ");
    expect(warn).toMatch(/CWA 有感報告（顯著）：已經 3 小時沒有更新成功/);
    expect(warn).toMatch(/達到上限/);
  });

  it("主要網址失敗：自動改讀備援網址，並記下主要網址的原因", async () => {
    const r = await load({ [MODEL]: fixture.model, [URLS[0]]: 503, [URLS[1]]: doc() });
    expect(r.origin).toBe("network");
    expect(r.via).toBe("備援");
    expect(r.error).toMatch(/主要網址：伺服器回應 HTTP 503/);
  });

  it("暫時資料格式錯誤、或伺服器從沒抓成功過，都換下一個網址", async () => {
    const bad = doc();
    bad.events = [{ ...bad.events[0], source: "<img>" as never }];
    const r = await load({ [MODEL]: fixture.model, [URLS[0]]: bad, [URLS[1]]: doc({ updated_at: null }) });
    expect(r.origin).toBe("base");
    expect(r.error).toMatch(/主要網址：資料格式錯誤/);
    expect(r.error).toMatch(/備援網址：資料格式錯誤：伺服器還沒有成功抓到任何地震資料/);
  });

  it("兩個網址都連不上：退回上次成功的資料", async () => {
    const st = new MemStorage();
    await load({ [MODEL]: fixture.model, [URLS[0]]: doc() }, st);
    const r = await load({ [MODEL]: fixture.model }, st);
    expect(r.origin).toBe("cache");
    expect(r.feed.mock).toBe(false);
    expect(r.error).toBe("主要網址：無法連線；備援網址：無法連線");
  });

  it("連不上而且沒有上次的資料：只用正式目錄算，明確標示近期地震沒有算進去", async () => {
    const r = await load({ [MODEL]: fixture.model }, null);
    expect(r.origin).toBe("base");
    expect(r.feed.mock).toBe(false);
    expect(r.feed.issued_at).toBe("2026-12-05T08:15:00Z");
    expect(r.feed.data_status.n_provisional).toBe(0);
    expect(r.feed.data_status.warnings?.[0]).toMatch(/之後發生的地震沒有算進去/);
  });

  it("模型檔也載入不了：才用示意用假資料", async () => {
    const r = await load({ [MODEL]: 404, [URLS[0]]: doc() }, null);
    expect(r.origin).toBe("mock");
    expect(r.feed.mock).toBe(true);
    expect(r.error).toMatch(/模型檔：伺服器回應 HTTP 404/);
  });

  it("沒有給網址時（舊的呼叫方式）也能退回：全部連不上就用假資料", async () => {
    const r = await loadFeed(downFetch, null, URLS, MODEL, NOW);
    expect(r.origin).toBe("mock");
    expect(r.error).toMatch(/模型檔：無法連線/);
  });
});

describe("data_status.warnings", () => {
  it("只接受字串、限制筆數與長度（只當純文字顯示）", () => {
    const f = real();
    f.data_status.warnings = Array.from({ length: 20 }, (_, i) => `提醒 ${i} ${"長".repeat(400)}`);
    const v = validateFeed(f);
    expect(v.data_status.warnings).toHaveLength(12);
    expect(v.data_status.warnings![0].length).toBe(300);
    expect(() => validateFeed({ ...f, data_status: { ...f.data_status, warnings: [1] } })).toThrow(/warnings/);
    expect(validateFeed({ ...f, data_status: { ...f.data_status, warnings: undefined } }).data_status.warnings).toBeUndefined();
  });
});

describe("過期判斷", () => {
  it("超過 1 小時才算過期（每 15 分鐘發布）；假資料不算", () => {
    const f = { ...real(), issued_at: "2026-11-17T10:00:00Z" };
    expect(staleHours(f, Date.parse("2026-11-17T10:50:00Z"))).toBeNull();
    expect(staleHours(f, Date.parse("2026-11-17T13:00:00Z"))).toBeCloseTo(3, 6);
    expect(staleHours({ ...f, mock: true }, Date.parse("2026-11-20T00:00:00Z"))).toBeNull();
  });
});
