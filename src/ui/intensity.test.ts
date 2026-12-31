// 縣市係數的閒置排程：ric 排入、去重、裝置存檔命中、部分已算跳過、setTimeout 退路。
// siteFractionsAsync 以 mock 換成固定小矩陣；假資料只在測試裡用，不部署。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeMockFeed } from "../data/mock";
import type { State } from "../state";
import { DEFAULT_COND } from "../state";
import type { IntensityModel } from "../core/intensity/model";

const h = vi.hoisted(() => ({ siteFractionsAsync: vi.fn() }));

vi.mock("../core/intensity/hazard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../core/intensity/hazard")>();
  return { ...actual, siteFractionsAsync: h.siteFractionsAsync };
});

const STORE_KEY = "eqrisk.intensity.counties.v1";

function synthModel(): IntensityModel {
  return {
    issue_of_snapshot: "2026-12-31T00:00:00Z",
    vs30: { lats: [22, 25], lons: [120, 123], values: [[300, 400], [500, 600]], source: "synthetic" },
    counties: [
      { name: "測試縣甲", lat: 23.5, lon: 121.5 },
      { name: "測試縣乙", lat: 24.2, lon: 122.2 },
    ],
  } as unknown as IntensityModel;
}

function stateWith(feed: State["feed"]): State {
  return {
    feed,
    place: { lat: 23.6, lon: 120.3, label: "測試地點", source: "default" },
    cond: { ...DEFAULT_COND },
    locate: "idle", mapLayer: "ratio", scope: "point", basemap: "osm", smooth: 0, mapFull: false,
  } as State;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

let savedRic: unknown;
let savedLocalStorage: unknown;

beforeEach(() => {
  savedRic = (globalThis as Record<string, unknown>).requestIdleCallback;
  savedLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  delete (globalThis as Record<string, unknown>).localStorage;
  h.siteFractionsAsync.mockReset();
  h.siteFractionsAsync.mockImplementation(async () => [[0.01, 0.02], [0.001, 0.002]]);
});

afterEach(() => {
  if (savedRic === undefined) delete (globalThis as Record<string, unknown>).requestIdleCallback;
  else (globalThis as Record<string, unknown>).requestIdleCallback = savedRic;
  if (savedLocalStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
  else (globalThis as Record<string, unknown>).localStorage = savedLocalStorage;
  vi.useRealTimers();
});

describe("縣市係數：idle 排程", () => {
  it("排入後逐縣市計算並填入 iv.counties", async () => {
    vi.resetModules();
    const mod = await import("./intensity");
    const feed = makeMockFeed(new Date("2026-12-30T12:00:00Z"));
    const s = stateWith(feed);
    mod.iv.model = synthModel();
    const ric = vi.fn((cb: () => void) => { cb(); return 1; });
    (globalThis as Record<string, unknown>).requestIdleCallback = ric;
    const update = vi.fn();
    mod.scheduleCounties(s, update);
    expect(ric).toHaveBeenCalledTimes(1);
    await tick(); await tick();
    expect(mod.iv.counties).not.toBeNull();
    expect(mod.iv.counties!.every((x) => x !== null)).toBe(true);
    expect(mod.iv.countiesKey).toBe("2026-12-31T00:00:00Z|1|0.77|3.5");
    expect(mod.iv.countiesFromStore).toBe(false);
    expect(h.siteFractionsAsync).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalled();
  });

  it("同一模型＋參數只排一次；換 κ 會重排", async () => {
    vi.resetModules();
    const mod = await import("./intensity");
    const feed = makeMockFeed(new Date("2026-12-30T12:00:00Z"));
    const s = stateWith(feed);
    mod.iv.model = synthModel();
    mod.iv.counties = [[[0.01]], [[0.02]]]; // 已算完 → 不會真的重算
    mod.iv.countiesKey = "2026-12-31T00:00:00Z|1|0.77|3.5";
    const ric = vi.fn((cb: () => void) => { cb(); return 1; });
    (globalThis as Record<string, unknown>).requestIdleCallback = ric;
    const update = vi.fn();
    mod.scheduleCounties(s, update);
    mod.scheduleCounties(s, update);
    expect(ric).toHaveBeenCalledTimes(1);
    const s2 = stateWith({ ...feed, params: { ...feed.params, kappa: 2 } } as typeof feed);
    mod.scheduleCounties(s2, update);
    expect(ric).toHaveBeenCalledTimes(2);
  });

  it("沒有 requestIdleCallback → 退回 setTimeout 1500", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const mod = await import("./intensity");
    const feed = makeMockFeed(new Date("2026-12-30T12:00:00Z"));
    const s = stateWith(feed);
    mod.iv.model = synthModel();
    delete (globalThis as Record<string, unknown>).requestIdleCallback;
    const update = vi.fn();
    mod.scheduleCounties(s, update);
    expect(h.siteFractionsAsync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.siteFractionsAsync).toHaveBeenCalledTimes(2);
  });
});

describe("縣市係數：裝置存檔與部分已算", () => {
  it("裝置上有同 key 存檔 → 直接載入、不呼叫計算", async () => {
    vi.resetModules();
    const mod = await import("./intensity");
    const feed = makeMockFeed(new Date("2026-12-30T12:00:00Z"));
    const s = stateWith(feed);
    mod.iv.model = synthModel();
    // 手工造一份 Float32→base64 存檔（shape [2, 1, 1]，值 0.5／0.7）
    const flat = new Float32Array([0.5, 0.7]);
    let bin = "";
    const bytes = new Uint8Array(flat.buffer);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    const store = {
      getItem: vi.fn((k: string) =>
        k === STORE_KEY ? JSON.stringify({ key: "2026-12-31T00:00:00Z|1|0.77|3.5", shape: [2, 1, 1], data: btoa(bin) }) : null),
      setItem: vi.fn(),
    };
    (globalThis as Record<string, unknown>).localStorage = store;
    const update = vi.fn();
    await mod.runCounties(s, update);
    expect(h.siteFractionsAsync).not.toHaveBeenCalled();
    expect(mod.iv.countiesFromStore).toBe(true);
    expect(mod.iv.counties![0]![0][0]).toBeCloseTo(0.5, 6);
    expect(mod.iv.counties![1]![0][0]).toBeCloseTo(0.7, 6);
  });

  it("只有部分縣市已算 → 只算缺的那幾個", async () => {
    vi.resetModules();
    const mod = await import("./intensity");
    const feed = makeMockFeed(new Date("2026-12-30T12:00:00Z"));
    const s = stateWith(feed);
    mod.iv.model = synthModel();
    const done = [[9, 9]];
    mod.iv.countiesKey = "2026-12-31T00:00:00Z|1|0.77|3.5";
    mod.iv.counties = [done, null];
    const update = vi.fn();
    await mod.runCounties(s, update);
    expect(h.siteFractionsAsync).toHaveBeenCalledTimes(1);
    expect(mod.iv.counties![0]).toBe(done); // 已算的不動
    expect(mod.iv.counties![1]).not.toBeNull();
  });
});
