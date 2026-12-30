// Worker 的測試：解析和 Python 相同、輪流抓取、累積、失敗不丟資料、HTTP 回應能被 APP 接受。不連網（假的 KV 與 fetch）。
import { describe, expect, it } from "vitest";
import fixture from "../../src/core/__fixtures__/etas_parity.json";
import worker, { archiveKey, rawKey, RAW_TTL_S, runSource, slotSource, SLOT_MS } from "../src/index";
import { parseCwaJson, parseCwaTime, parseUsgsCsv, usgsUrl, CWA_CAP, CWA_FAST_CHARS } from "../src/sources";
import { parseState, publicDoc, STATE_KEY, LOG_MAX } from "../src/state";
import { SEED_EVENTS } from "../src/seed";
import { FORECASTS_KEY, handleRequest, RUMORS_KEY } from "../src/http";
import type { Env, KV } from "../src/types";
import { buildFeed, validateEventsDoc, validateModel } from "../../src/data/model";

class MemKV implements KV {
  data = new Map<string, string>();
  puts = 0;
  /** 寫入 state 的次數（每次排程應該剛好一次） */
  statePuts = 0;
  ttl = new Map<string, number | undefined>();
  async get(k: string) {
    return this.data.get(k) ?? null;
  }
  async put(k: string, v: string, opts?: { expirationTtl?: number }) {
    this.puts++;
    if (k === STATE_KEY) this.statePuts++;
    this.ttl.set(k, opts?.expirationTtl);
    this.data.set(k, v);
  }
}

const CATALOG_END = "2026-09-30T23:52:27.130Z";
const env = (over: Partial<Env> = {}): Env & { EVENTS: MemKV } =>
  ({ EVENTS: new MemKV(), CATALOG_END, CWA_API_KEY: "test-key", ...over }) as Env & { EVENTS: MemKV };

const cwaBody = (n: number, no0 = 115100) => JSON.stringify({ records: { Earthquake: Array.from({ length: n }, (_, k) => ({
  EarthquakeNo: no0 + k,
  EarthquakeInfo: { OriginTime: `2026-11-2${k % 2} 0${k % 10}:00:00`, FocalDepth: 10, Epicenter: { EpicenterLatitude: 23.5, EpicenterLongitude: 121.2 },
    EarthquakeMagnitude: { MagnitudeValue: 4.1 } },
})) } });

/** 假的上游：依網址回應，並記下收到的請求 */
function upstream(opts: { usgs?: string | number; cwa?: Record<string, string | number> } = {}) {
  const calls: { url: string; auth: string | null }[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get("Authorization") });
    const body = url.startsWith("https://earthquake.usgs.gov/") ? opts.usgs
      : opts.cwa?.[url.includes("E-A0016-001") ? "E-A0016-001" : "E-A0015-001"];
    if (body === undefined) throw new TypeError("Failed to fetch");
    if (typeof body === "number") return new Response("err", { status: body });
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("解析和破專題 live_update 相同（etas_parity.json 的 parse 案例）", () => {
  it("USGS CSV（含引號裡的逗號、空的深度）", () => {
    expect(parseUsgsCsv(fixture.parse.usgs_csv)).toEqual(fixture.parse.usgs_expected);
    expect(parseUsgsCsv("")).toEqual([]);
  });

  it("CWA JSON（臺灣時間換成 UTC、數字字串、沒有深度、壞掉的時間、沒有編號、沒有規模）", () => {
    expect(parseCwaJson(fixture.parse.cwa_json, fixture.parse.cwa_dataset)).toEqual(fixture.parse.cwa_expected);
    // 大檔案用的快速擷取：結果必須和完整解析一樣
    expect(parseCwaJson(fixture.parse.cwa_json, fixture.parse.cwa_dataset, true)).toEqual(fixture.parse.cwa_expected);
    expect(() => parseCwaJson("<html>", "X")).toThrow(/不是 JSON/);
    expect(parseCwaJson("{}", "X")).toEqual([]);
  });

  it("CWA 時間：沒有時區＝臺灣時間；有時區照時區", () => {
    expect(new Date(parseCwaTime("2026-11-16 07:47:07")).toISOString()).toBe("2026-11-15T23:47:07.000Z");
    expect(new Date(parseCwaTime("2026-11-17T01:02:03+08:00")).toISOString()).toBe("2026-11-16T17:02:03.000Z");
    expect(new Date(parseCwaTime("2026-11-17T01:02:03Z")).toISOString()).toBe("2026-11-17T01:02:03.000Z");
    expect(() => parseCwaTime("2026-02-30 00:00:00")).toThrow();
  });

  it("USGS 查詢網址和 Python 相同的參數（網格範圍、M≥3.5、CSV）", () => {
    const u = new URL(usgsUrl(Date.parse(CATALOG_END), Date.parse("2026-11-22T08:00:00Z")));
    expect(Object.fromEntries(u.searchParams)).toEqual({
      starttime: "2026-09-30T23:52:27", endtime: "2026-11-22T08:00:00", minlatitude: "21", maxlatitude: "26",
      minlongitude: "119", maxlongitude: "123", minmagnitude: "3.5", orderby: "time-asc", format: "csv", eventtype: "earthquake",
    });
  });
});

describe("排程：輪流抓、累積、失敗不丟資料", () => {
  it("每 5 分鐘輪到下一個來源，三個一輪（每個來源 15 分鐘一次）", () => {
    const t = Date.parse("2026-11-22T08:00:00Z");
    const s = [0, 1, 2, 3].map((k) => slotSource(t + k * SLOT_MS));
    expect(new Set(s.slice(0, 3))).toEqual(new Set(["usgs", "cwa_a0015", "cwa_a0016"]));
    expect(s[3]).toBe(s[0]);
    expect(slotSource(t + 299_999)).toBe(s[0]); // 同一個 5 分鐘內（排程延遲）不會換來源
  });

  it("第一次執行從搬家前的累積資料開始，之後每次只寫 state 一次", async () => {
    const e = env();
    const up = upstream({ usgs: fixture.parse.usgs_csv, cwa: { "E-A0015-001": cwaBody(3), "E-A0016-001": cwaBody(2, 115300) } });
    const now = Date.parse("2026-11-22T08:05:00Z");
    expect(await runSource("usgs", e, now, up.fn)).toBe("USGS：3 筆");
    expect(await runSource("cwa_a0015", e, now + SLOT_MS, up.fn)).toBe("cwa_a0015：3 筆");
    expect(await runSource("cwa_a0016", e, now + 2 * SLOT_MS, up.fn)).toBe("cwa_a0016：2 筆");
    expect(e.EVENTS.statePuts).toBe(3);
    // 另外：當天的快照 1 次＋三個來源的原始回應各 1 次
    expect(e.EVENTS.puts).toBe(3 + 1 + 3);
    const doc = publicDoc(parseState(await e.EVENTS.get(STATE_KEY)), CATALOG_END, new Date(now).toISOString());
    const ids = doc.events.map((x) => x.id);
    for (const s of SEED_EVENTS) expect(ids).toContain(s.id);
    expect(ids).toContain("E-A0016-001:115300");
    expect(doc.updated_at).toBe(new Date(now + 2 * SLOT_MS).toISOString());
    // 金鑰只放在 Authorization 標頭，不在網址裡
    const cwaCall = up.calls.find((c) => c.url.includes("E-A0015-001"))!;
    expect(cwaCall.auth).toBe("test-key");
    expect(cwaCall.url).not.toContain("test-key");
    expect(up.calls.find((c) => c.url.includes("usgs"))!.auth).toBeNull();
  });

  it("CWA 只留最新 16 筆：滾出去的舊報告仍保留；16 筆全都比上次抓取還新時才標示可能漏抓", async () => {
    const e = env();
    await runSource("cwa_a0015", e, Date.parse("2026-11-22T08:00:00Z"), upstream({ cwa: { "E-A0015-001": cwaBody(CWA_CAP, 115100) } }).fn);
    expect(parseState(await e.EVENTS.get(STATE_KEY)).sources.cwa_a0015.status.cap_hit).toBe(false); // 第一次：無從判斷，不提醒
    await runSource("cwa_a0015", e, Date.parse("2026-11-22T08:15:00Z"), upstream({ cwa: { "E-A0015-001": cwaBody(CWA_CAP, 115110) } }).fn);
    const st = parseState(await e.EVENTS.get(STATE_KEY));
    const own = Object.keys(st.sources.cwa_a0015.events).filter((id) => id.startsWith("E-A0015-001:1151"));
    expect(own).toHaveLength(26); // 115100–115125
    expect(st.sources.cwa_a0015.status.cap_hit).toBe(false); // 和上次的有重疊：沒有漏
    // 大地震後：16 筆全都發生在上次抓取（08:15）之後 → 中間可能有報告來不及抓到
    const burst = JSON.stringify({ records: { Earthquake: Array.from({ length: CWA_CAP }, (_, k) => ({ EarthquakeNo: 115200 + k,
      EarthquakeInfo: { OriginTime: `2026-11-22 16:${String(16 + k).padStart(2, "0")}:00`, FocalDepth: 10,
        Epicenter: { EpicenterLatitude: 23.9, EpicenterLongitude: 121.6 }, EarthquakeMagnitude: { MagnitudeValue: 4.5 } } })) } });
    await runSource("cwa_a0015", e, Date.parse("2026-11-22T08:30:00Z"), upstream({ cwa: { "E-A0015-001": burst } }).fn);
    expect(parseState(await e.EVENTS.get(STATE_KEY)).sources.cwa_a0015.status.cap_hit).toBe(true);
  });

  it("小區域報告沒有編號（都是 115000）：用發生時間區分，16 筆都留下；KV 裡的舊編號自動換成新格式", async () => {
    const small = JSON.stringify({ records: { Earthquake: Array.from({ length: 16 }, (_, k) => ({
      EarthquakeNo: 115000,
      EarthquakeInfo: { OriginTime: `2026-11-${String(5 + k).padStart(2, "0")} 10:00:00`, FocalDepth: 8,
        Epicenter: { EpicenterLatitude: 23.5, EpicenterLongitude: 121.3 }, EarthquakeMagnitude: { MagnitudeValue: 3.4 } },
    })) } });
    const e = env();
    await runSource("cwa_a0016", e, Date.parse("2026-11-22T08:00:00Z"), upstream({ cwa: { "E-A0016-001": small } }).fn);
    const ids = Object.keys(parseState(await e.EVENTS.get(STATE_KEY)).sources.cwa_a0016.events);
    expect(ids.filter((id) => id.startsWith("E-A0016-001:115000:2026-11-"))).toHaveLength(17); // 16 筆＋搬家前的 1 筆
    expect(ids).toContain("E-A0016-001:115000:2026-11-05T02:00:00");
    // 舊格式（2026-11-22 部署當天存的）讀出來時換成新格式，和重新抓到的同一筆合併
    const legacy = { version: 1, sources: { cwa_a0016: { status: {}, log: [], events: { "E-A0016-001:115000": {
      id: "E-A0016-001:115000", source: "CWA", time: "2026-11-03T06:11:56.000Z", lat: 23.19, lon: 121.35, depth: 15.3, ml: 3.7,
      fetched_at: "2026-11-22T14:25:01.086Z" } } } } };
    const st = parseState(JSON.stringify(legacy));
    expect(Object.keys(st.sources.cwa_a0016.events)).toEqual(["E-A0016-001:115000:2026-11-03T06:11:56"]);
    expect(st.sources.cwa_a0016.events["E-A0016-001:115000:2026-11-03T06:11:56"].id).toBe("E-A0016-001:115000:2026-11-03T06:11:56");
  });

  it("抓取失敗：記下原因，已累積的事件與上次成功時間都保留", async () => {
    const e = env();
    const ok = Date.parse("2026-11-22T08:00:00Z");
    await runSource("usgs", e, ok, upstream({ usgs: fixture.parse.usgs_csv }).fn);
    expect(await runSource("usgs", e, ok + 15 * 60_000, upstream({ usgs: 503 }).fn)).toBe("usgs：失敗（HTTP 503）");
    expect(await runSource("usgs", e, ok + 30 * 60_000, upstream({}).fn)).toBe("usgs：失敗（無法連線）");
    const s = parseState(await e.EVENTS.get(STATE_KEY)).sources.usgs;
    expect(s.status.last_ok_at).toBe(new Date(ok).toISOString());
    expect(s.status.error).toBe("無法連線");
    expect(Object.keys(s.events)).toContain("us7000nodp");
    expect(s.log.map((x) => x[1])).toEqual([1, 0, 0]);
  });

  it("沒有 CWA 金鑰：CWA 標成未啟用、不發出請求；USGS 照常", async () => {
    const e = env({ CWA_API_KEY: undefined });
    const up = upstream({ usgs: fixture.parse.usgs_csv });
    await runSource("cwa_a0015", e, Date.parse("2026-11-22T08:00:00Z"), up.fn);
    await runSource("usgs", e, Date.parse("2026-11-22T08:05:00Z"), up.fn);
    expect(up.calls.every((c) => c.url.includes("usgs"))).toBe(true);
    const doc = publicDoc(parseState(await e.EVENTS.get(STATE_KEY)), CATALOG_END, "2026-11-22T08:06:00Z");
    expect(doc.sources.cwa_a0015.enabled).toBe(false);
    expect(doc.sources.cwa_a0015.error).toMatch(/CWA_API_KEY/);
    expect(doc.updated_at).toBe("2026-11-22T08:05:00.000Z"); // 未啟用的來源不算進「最後更新」
  });

  it("每日備份：每天一份快照（不過期）＋各來源當天第一次的原始回應（RAW_TTL_S 後過期），HTTP 讀得到", async () => {
    const e = env();
    const up = upstream({ usgs: fixture.parse.usgs_csv, cwa: { "E-A0015-001": cwaBody(16), "E-A0016-001": cwaBody(2, 115300) } });
    const d1 = Date.parse("2026-11-22T23:50:00Z");
    for (let k = 0; k < 6; k++) await runSource((["usgs", "cwa_a0015", "cwa_a0016"] as const)[k % 3], e, d1 + k * SLOT_MS, up.fn);
    // 23:50 開始，00:05 進入 11-23：兩天各一份快照、各來源各一份原始回應
    expect([...e.EVENTS.data.keys()].filter((k) => k.startsWith("archive:")).sort()).toEqual([archiveKey("2026-11-22"), archiveKey("2026-11-23")]);
    expect(e.EVENTS.data.get(rawKey("2026-11-22", "usgs"))).toBe(fixture.parse.usgs_csv);
    expect(e.EVENTS.data.has(rawKey("2026-11-23", "cwa_a0016"))).toBe(true);
    expect(e.EVENTS.ttl.get(rawKey("2026-11-22", "usgs"))).toBe(RAW_TTL_S);
    expect(e.EVENTS.ttl.get(archiveKey("2026-11-22"))).toBeUndefined();
    expect(e.EVENTS.statePuts).toBe(6);
    // 11-23 的快照含 11-22 的抓取紀錄（4 欄：最後一欄是可能漏抓）
    const snap = parseState(e.EVENTS.data.get(archiveKey("2026-11-23"))!);
    expect(snap.sources.usgs.log).toHaveLength(1);
    expect(snap.sources.cwa_a0015.log[0]).toHaveLength(4);
    const get = (p: string) => handleRequest(new Request(`https://w.example${p}`), e, "worker");
    const a = await get("/v1/archive/2026-11-23.json");
    expect(a.status).toBe(200);
    expect(JSON.parse(await a.text()).sources.usgs.log).toHaveLength(1);
    expect((await get("/v1/archive/current.json")).status).toBe(200);
    const r = await get("/v1/raw/2026-11-22/usgs");
    expect(r.headers.get("Content-Type")).toContain("text/csv");
    expect(await r.text()).toBe(fixture.parse.usgs_csv);
    expect((await get("/v1/archive/2026-01-01.json")).status).toBe(404);
    expect((await get("/v1/raw/2026-11-22/other")).status).toBe(404);
    // Pages（備援）不提供備份
    expect((await handleRequest(new Request("https://p.example/v1/archive/current.json"), e, "pages")).status).toBe(404);
  });
  it("預報卡（唯讀）：index 列出檔案與雜湊鏈 head，檔案原文不變；沒上傳時 404；不能寫入", async () => {
    const e = env();
    const get = (p: string, init?: RequestInit) => handleRequest(new Request(`https://w.example${p}`, init), e, "worker");
    expect((await get("/v1/forecasts/index.json")).status).toBe(404);
    const line = '{"hash":"abc","issued_at":"2026-11-22T00:15:00Z","note":"中文"}\n';
    e.EVENTS.data.set(FORECASTS_KEY, JSON.stringify({ version: 1, uploaded_at: "2026-11-23T12:00:00Z", source: "local", commit: "1234abc",
      files: { "registry/2026-11.jsonl": line, "registry/head.json": '{"hash": "abc", "card_count": 378}', "scores/speed.json": "{}" } }));
    const idx = await get("/v1/forecasts/index.json");
    expect(idx.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const body = JSON.parse(await idx.text());
    expect(body.heads.registry).toEqual({ hash: "abc", card_count: 378 });
    expect(body.heads.results_speed).toBeNull();
    expect(body.files.map((f: { path: string }) => f.path)).toEqual(["registry/2026-11.jsonl", "registry/head.json", "scores/speed.json"]);
    expect(body.files[0].bytes).toBe(new TextEncoder().encode(line).length);
    const f = await get("/v1/forecasts/registry/2026-11.jsonl");
    expect(f.headers.get("Content-Type")).toContain("ndjson");
    expect(await f.text()).toBe(line);
    expect((await get("/v1/forecasts/../state")).status).toBe(404);
    expect((await get("/v1/forecasts/constructor")).status).toBe(404);
    expect((await get("/v1/forecasts/index.json", { method: "POST", body: "x" })).status).toBe(405);
    expect((await handleRequest(new Request("https://p.example/v1/forecasts/index.json"), e, "pages")).status).toBe(404);
    // 時間證明（規格 §7.4）：二進位檔原樣提供；index 帶出 proofs/index.jsonl 的每一行
    const tsr = new Uint8Array([0x30, 0x82, 0x00, 0xff, 0x0a, 0x0d, 0x80]);
    const proofLine = '{"hash":"abc","issued_at":"2026-11-24T00:45:00Z","ok":true,"tsas_ok":["freetsa"]}\n';
    e.EVENTS.data.set(FORECASTS_KEY, JSON.stringify({ version: 1, uploaded_at: "x", source: "local", commit: null,
      files: { "registry/head.json": "{}", "proofs/index.jsonl": proofLine },
      binary: { "proofs/2026-11-24T004500Z/freetsa.tsr": btoa(String.fromCharCode(...tsr)) } }));
    const idx2 = JSON.parse(await (await get("/v1/forecasts/index.json")).text());
    expect(idx2.proofs[0].tsas_ok).toEqual(["freetsa"]);
    expect(idx2.files.find((f: { path: string }) => f.path.endsWith(".tsr")).bytes).toBe(tsr.length);
    const t = await get("/v1/forecasts/proofs/2026-11-24T004500Z/freetsa.tsr");
    expect(t.headers.get("Content-Type")).toBe("application/timestamp-reply");
    expect(new Uint8Array(await t.arrayBuffer())).toEqual(tsr);
  });
  it("謠言計分（唯讀）：index 有大小與 SHA-256；只提供 scores.json、stats.json；沒上傳時 404", async () => {
    const e = env();
    const get = (p: string, init?: RequestInit) => handleRequest(new Request(`https://w.example${p}`, init), e, "worker");
    expect((await get("/v1/rumors/index.json")).status).toBe(404);
    const scores = '{"items":[{"text":"花蓮會有大地震","hit":false}]}\n';
    e.EVENTS.data.set(RUMORS_KEY, JSON.stringify({ version: 1, uploaded_at: "2026-11-24T01:00:00Z", source: "local",
      files: { "scores.json": scores, "stats.json": "{}", "secret.txt": "x" }, sha256: { "scores.json": "aa", "stats.json": "bb" } }));
    const idx = await get("/v1/rumors/index.json");
    expect(idx.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const body = JSON.parse(await idx.text());
    expect(body.files).toEqual([
      { path: "scores.json", bytes: new TextEncoder().encode(scores).length, sha256: "aa" },
      { path: "stats.json", bytes: 2, sha256: "bb" },
    ]);
    expect(await (await get("/v1/rumors/scores.json")).text()).toBe(scores);
    expect((await get("/v1/rumors/secret.txt")).status).toBe(404);
    expect((await get("/v1/rumors/index.json", { method: "POST", body: "x" })).status).toBe(405);
    expect((await handleRequest(new Request("https://p.example/v1/rumors/index.json"), e, "pages")).status).toBe(404);
  });
  it("抓取紀錄只留最近 LOG_MAX 筆；KV 裡的值壞掉時從空的開始", async () => {
    const e = env();
    const up = upstream({ usgs: "" });
    for (let k = 0; k < LOG_MAX + 3; k++) await runSource("usgs", e, Date.parse("2026-11-22T00:00:00Z") + k * 60_000, up.fn);
    expect(parseState(await e.EVENTS.get(STATE_KEY)).sources.usgs.log).toHaveLength(LOG_MAX);
    expect(parseState("{壞掉").sources.usgs.events).toEqual({});
  });
});

describe("HTTP：APP 讀得到、手機算得出來", () => {
  it("GET /v1/events.json：通過 APP 的驗證、可直接算出 Feed；有 CORS 與快取標頭", async () => {
    const e = env();
    const up = upstream({ usgs: fixture.parse.usgs_csv, cwa: { "E-A0015-001": cwaBody(2), "E-A0016-001": cwaBody(1, 115300) } });
    for (const [k, key] of (["usgs", "cwa_a0015", "cwa_a0016"] as const).entries())
      await runSource(key, e, Date.parse("2026-12-05T08:00:00Z") + k * SLOT_MS, up.fn);
    const res = await worker.fetch(new Request("https://w.example/v1/events.json"), e);
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(res.headers.get("X-Served-By")).toBe("eqrisk-worker");
    const doc = validateEventsDoc(await res.json());
    const { feed } = buildFeed(validateModel(fixture.model), doc);
    expect(feed.issued_at).toBe("2026-12-05T08:00:00Z"); // 最後一次成功是 08:10 → 取到 15 分鐘
    expect(feed.data_status.n_provisional).toBe(0); // 暫時事件都早於新正式目錄結束（2026-11-30T23:24:38Z）； provisional 合併路徑由 model.parity／livelog 的 2026-12 合成案例覆蓋
  });

  it("Pages Function（備援）回同樣的內容；正式目錄時間取自 Worker 存的狀態", async () => {
    const e = env();
    await runSource("usgs", e, Date.parse("2026-11-22T08:00:00Z"), upstream({ usgs: fixture.parse.usgs_csv }).fn);
    const pagesEnv = { EVENTS: e.EVENTS } as Env;
    const a = await (await worker.fetch(new Request("https://w.example/v1/events.json"), e)).json();
    const res = await handleRequest(new Request("https://p.example/v1/events.json"), pagesEnv, "pages", Date.parse(a.generated_at));
    expect(res.headers.get("X-Served-By")).toBe("eqrisk-pages");
    expect(await res.json()).toEqual(a);
  });

  it("OPTIONS 204、未知路徑 404、POST 405、狀態頁有抓取紀錄", async () => {
    const e = env();
    expect((await worker.fetch(new Request("https://w.example/v1/events.json", { method: "OPTIONS" }), e)).status).toBe(204);
    expect((await worker.fetch(new Request("https://w.example/nope"), e)).status).toBe(404);
    expect((await worker.fetch(new Request("https://w.example/v1/events.json", { method: "POST" }), e)).status).toBe(405);
    await runSource("usgs", e, Date.parse("2026-11-22T08:00:00Z"), upstream({ usgs: fixture.parse.usgs_csv }).fn);
    const st = await (await worker.fetch(new Request("https://w.example/v1/status.json"), e)).json();
    expect(st.sources.usgs.log_tail).toHaveLength(1);
    expect(st.sources.usgs.events).toBeUndefined();
  });
});

describe("CPU 時間估計（免費方案每次 10 ms）", () => {
  it("大地震後的 CWA 回應（16 份報告 × 400 個測站，約 3 MB）解析時間", () => {
    const station = (k: number) => ({ StationName: `測站${k}`, StationID: `S${k}`, InfoStatus: "observe", BackAzimuth: 123.4, EpicenterDistance: 56.7,
      SeismicIntensity: "3級", StationLatitude: 23.1, StationLongitude: 121.2, WaveImageURI: "https://example.invalid/wave.png",
      pga: { EWComponent: 12.3, NSComponent: 10.1, VComponent: 4.5, IntScaleValue: 3 }, pgv: { EWComponent: 1.2, NSComponent: 1.1, VComponent: 0.4, IntScaleValue: 3 } });
    const big = JSON.stringify({ records: { Earthquake: Array.from({ length: 16 }, (_, k) => ({
      EarthquakeNo: 115200 + k, ReportContent: "花蓮縣近海發生規模6.8有感地震",
      EarthquakeInfo: { OriginTime: "2026-12-03 13:35:00", FocalDepth: 12, Epicenter: { EpicenterLatitude: 23.95, EpicenterLongitude: 121.62 }, EarthquakeMagnitude: { MagnitudeValue: 6.8 } },
      Intensity: { ShakingArea: Array.from({ length: 20 }, (_, a) => ({ AreaDesc: `區域${a}`, EqStation: Array.from({ length: 20 }, (_, s) => station(a * 20 + s)) })) },
    })) } });
    const time = (fast: boolean) => {
      parseCwaJson(big, "E-A0015-001", fast); // 暖機
      const runs = Array.from({ length: 5 }, () => {
        const t = performance.now();
        parseCwaJson(big, "E-A0015-001", fast);
        return performance.now() - t;
      }).sort((a, b) => a - b);
      return runs[2];
    };
    const slow = time(false), fast = time(true);
    console.log(`CWA 解析：${(big.length / 1e6).toFixed(1)} MB，完整解析中位數 ${slow.toFixed(1)} ms、快速擷取 ${fast.toFixed(1)} ms`);
    expect(big.length).toBeGreaterThan(CWA_FAST_CHARS); // 預設就會走快速擷取
    expect(parseCwaJson(big, "E-A0015-001")).toEqual(parseCwaJson(big, "E-A0015-001", false));
    expect(parseCwaJson(big, "E-A0015-001")).toHaveLength(16);
    expect(fast).toBeLessThan(slow);
  });
});
