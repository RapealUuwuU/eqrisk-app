// HTTP 回應：Worker（主要網址）與 Pages Function（備援網址，functions/v1/events.json.ts）共用。
import type { Env } from "./types";
import { parseState, publicDoc, SOURCE_KEYS, STATE_KEY } from "./state";

const CORS = {
  // APP 從自己的網域、APK（https://localhost）讀取；資料是公開的地震清單，不含任何使用者資料
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200, maxAge = 60): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // 瀏覽器最多快取 60 秒：資料每 5 分鐘才變一次，同時減少 KV 讀取次數（免費方案每天 10 萬次）
      "Cache-Control": `public, max-age=${maxAge}`,
      "X-Content-Type-Options": "nosniff",
      ...CORS,
    },
  });
}

/** via：回應是誰給的（worker／pages），只放在標頭方便除錯 */
export async function handleRequest(req: Request, env: Env, via: "worker" | "pages", now = Date.now()): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method not allowed" }, 405, 0);
  const nowIso = new Date(now).toISOString();
  if (url.pathname === "/v1/events.json" || url.pathname === "/v1/status.json") {
    const st = parseState(await env.EVENTS.get(STATE_KEY));
    const doc = publicDoc(st, env.CATALOG_END ?? st.catalog_end ?? "1970-01-01T00:00:00.000Z", nowIso);
    const res = url.pathname === "/v1/events.json"
      ? json(doc)
      : json({ generated_at: nowIso, updated_at: doc.updated_at, catalog_end: doc.catalog_end, n_events: doc.events.length,
        sources: Object.fromEntries(SOURCE_KEYS.map((k) => [k, { ...st.sources[k].status, log_tail: st.sources[k].log.slice(-24) }])) });
    res.headers.set("X-Served-By", `eqrisk-${via}`);
    return res;
  }
  // 每日備份（只在 Worker 提供；Pages 只當 events.json 的備援）：給 GitHub 上的每日預報（速判）讀抓取紀錄
  if (via === "worker") {
    const res = (await archiveResponse(url.pathname, env)) ?? (await forecastsResponse(url.pathname, env))
      ?? (await rumorsResponse(url.pathname, env));
    if (res) return res;
  }
  if (url.pathname === "/" && via === "worker")
    return new Response("eqrisk events worker：GET /v1/events.json（暫時地震清單）、/v1/status.json（抓取狀態）、" +
      "/v1/archive/current.json、/v1/archive/<YYYY-MM-DD>.json（每日快照）、/v1/raw/<YYYY-MM-DD>/<usgs|cwa_a0015|cwa_a0016>（每日原始回應）、" +
      "/v1/forecasts/index.json（預報卡登記簿、速判裁決、計分）、/v1/rumors/index.json（地震謠言計分）\n", {
      headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS },
    });
  return json({ error: "not found" }, 404, 0);
}

/**
 * /v1/archive/current.json：目前的完整 state（事件＋各來源最近 500 次抓取紀錄）
 * /v1/archive/<日期>.json：那天第一次排程前的 state 快照
 * /v1/raw/<日期>/<來源>：那天第一次成功抓到的原始回應（CWA JSON／USGS CSV）
 * 都是公開的地震資料與抓取時間，不含金鑰或使用者資料（state 本來就不存金鑰）。
 */
async function archiveResponse(path: string, env: Env): Promise<Response | null> {
  if (path === "/v1/archive/current.json") {
    const text = await env.EVENTS.get(STATE_KEY);
    return text ? raw(text, "application/json; charset=utf-8", 60) : json({ error: "not found" }, 404, 0);
  }
  let m = /^\/v1\/archive\/(\d{4}-\d{2}-\d{2})\.json$/.exec(path);
  if (m) {
    const text = await env.EVENTS.get(`archive:${m[1]}`);
    return text ? raw(text, "application/json; charset=utf-8", 3600) : json({ error: "not found" }, 404, 60);
  }
  m = /^\/v1\/raw\/(\d{4}-\d{2}-\d{2})\/(usgs|cwa_a0015|cwa_a0016)$/.exec(path);
  if (m) {
    const text = await env.EVENTS.get(`raw:${m[1]}:${m[2]}`);
    const type = m[2] === "usgs" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";
    return text ? raw(text, type, 3600) : json({ error: "not found" }, 404, 60);
  }
  return null;
}

/** 預報卡資料在 KV 的鍵：停權期間由本機 E:\eq-forecast-local\upload_forecasts.py 上傳（GitHub 恢復後改由 GitHub 上傳） */
export const FORECASTS_KEY = "forecasts:bundle";

/** 上傳的一包：forecasts 分支裡要公開的檔案（路徑 → 原文）。原文一個字都不改，展示站才能在前端驗證雜湊鏈。 */
export interface ForecastsBundle {
  version: 1;
  uploaded_at: string;
  /** 從哪裡上傳：local（停權期間的本機替代）／github */
  source: string;
  /** forecasts 分支當時的提交 */
  commit: string | null;
  files: Record<string, string>;
  /** 二進位檔（時間戳的 .tsr／.tsq、憑證）：路徑 → base64（規格 §7.4） */
  binary?: Record<string, string>;
}

const FORECAST_TYPES: Record<string, string> = {
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".tsr": "application/timestamp-reply",
  ".tsq": "application/timestamp-query",
  ".pem": "application/x-pem-file",
  ".crt": "application/x-x509-ca-cert",
};

function base64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/**
 * 預報卡（唯讀，2026-11-23 加）：
 *   /v1/forecasts/index.json：上傳時間、來源、提交、檔案清單（大小），以及兩條雜湊鏈的 head
 *     （登記簿 registry/head.json、速判裁決 results/speed/head.json；還沒有裁決時是 null）
 *   /v1/forecasts/<路徑>：檔案原文，例 /v1/forecasts/registry/2026-11.jsonl、/v1/forecasts/scores/speed.json
 * 只能讀：上傳走 wrangler（要 Cloudflare 帳號登入），這裡沒有任何寫入的路徑。CORS 和其他路徑一樣是 *（資料公開，展示站可讀）。
 */
async function forecastsResponse(path: string, env: Env): Promise<Response | null> {
  if (!path.startsWith("/v1/forecasts/")) return null;
  const text = await env.EVENTS.get(FORECASTS_KEY);
  if (!text) return json({ error: "預報卡資料還沒有上傳" }, 404, 60);
  let b: ForecastsBundle;
  try {
    b = JSON.parse(text) as ForecastsBundle;
  } catch {
    return json({ error: "預報卡資料損毀" }, 500, 0);
  }
  const rel = path.slice("/v1/forecasts/".length);
  if (rel === "index.json") {
    const head = (p: string) => {
      try {
        return Object.prototype.hasOwnProperty.call(b.files, p) ? JSON.parse(b.files[p]) : null;
      } catch {
        return null;
      }
    };
    const bin = b.binary ?? {};
    return json({
      version: 1, uploaded_at: b.uploaded_at, source: b.source, commit: b.commit,
      heads: { registry: head("registry/head.json"), results_speed: head("results/speed/head.json") },
      proofs: Object.prototype.hasOwnProperty.call(b.files, "proofs/index.jsonl")
        ? b.files["proofs/index.jsonl"].split("\n").filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } })
        : [],
      files: [
        ...Object.keys(b.files).map((p) => ({ path: p, bytes: new TextEncoder().encode(b.files[p]).length })),
        ...Object.keys(bin).map((p) => ({ path: p, bytes: base64Bytes(bin[p]).length })),
      ].sort((x, y) => (x.path < y.path ? -1 : 1)),
    }, 200, 300);
  }
  const ext = Object.keys(FORECAST_TYPES).find((e) => rel.endsWith(e));
  const type = ext ? FORECAST_TYPES[ext] : "text/plain; charset=utf-8";
  if (b.binary && Object.prototype.hasOwnProperty.call(b.binary, rel)) {
    return new Response(base64Bytes(b.binary[rel]), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Served-By": "eqrisk-worker", ...CORS },
    });
  }
  if (!Object.prototype.hasOwnProperty.call(b.files, rel)) return json({ error: "not found" }, 404, 60);
  return raw(b.files[rel], type, 300);
}

/** 謠言計分在 KV 的鍵：本機 E:\eq-forecast-local\upload_rumors.py 每週上傳一次（展示站「彙整驗證」讀） */
export const RUMORS_KEY = "rumors:bundle";
/** 只提供這兩個檔（上傳腳本也只送這兩個） */
export const RUMOR_FILES = ["scores.json", "stats.json"] as const;

/** 上傳的一包：檔名 → 原文，以及上傳時算好的 SHA-256（展示站可比對） */
export interface RumorsBundle {
  version: 1;
  uploaded_at: string;
  source: string;
  files: Record<string, string>;
  sha256: Record<string, string>;
}

/**
 * 地震謠言計分（唯讀，2026-11-24 加，使用者決定「資料放 Cloudflare，不再 commit」）：
 *   /v1/rumors/index.json：上傳時間、來源、檔案清單（大小、SHA-256）
 *   /v1/rumors/scores.json、/v1/rumors/stats.json：原文
 * 只能讀；上傳走 wrangler（要 Cloudflare 帳號登入）。CORS 和其他路徑一樣是 *。
 */
async function rumorsResponse(path: string, env: Env): Promise<Response | null> {
  if (!path.startsWith("/v1/rumors/")) return null;
  const text = await env.EVENTS.get(RUMORS_KEY);
  if (!text) return json({ error: "謠言資料還沒有上傳" }, 404, 60);
  let b: RumorsBundle;
  try {
    b = JSON.parse(text) as RumorsBundle;
  } catch {
    return json({ error: "謠言資料損毀" }, 500, 0);
  }
  const rel = path.slice("/v1/rumors/".length);
  const has = (f: string) => Object.prototype.hasOwnProperty.call(b.files ?? {}, f);
  if (rel === "index.json") {
    return json({
      version: 1, uploaded_at: b.uploaded_at, source: b.source,
      files: RUMOR_FILES.filter(has).map((f) => ({ path: f, bytes: new TextEncoder().encode(b.files[f]).length, sha256: b.sha256?.[f] ?? null })),
    }, 200, 300);
  }
  if (!(RUMOR_FILES as readonly string[]).includes(rel) || !has(rel)) return json({ error: "not found" }, 404, 60);
  return raw(b.files[rel], "application/json; charset=utf-8", 300);
}

function raw(text: string, type: string, maxAge: number): Response {
  return new Response(text, {
    headers: { "Content-Type": type, "Cache-Control": `public, max-age=${maxAge}`, "X-Content-Type-Options": "nosniff", "X-Served-By": "eqrisk-worker", ...CORS },
  });
}
