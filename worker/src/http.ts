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
    const res = await archiveResponse(url.pathname, env);
    if (res) return res;
  }
  if (url.pathname === "/" && via === "worker")
    return new Response("eqrisk events worker：GET /v1/events.json（暫時地震清單）、/v1/status.json（抓取狀態）\n", {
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

function raw(text: string, type: string, maxAge: number): Response {
  return new Response(text, {
    headers: { "Content-Type": type, "Cache-Control": `public, max-age=${maxAge}`, "X-Content-Type-Options": "nosniff", "X-Served-By": "eqrisk-worker", ...CORS },
  });
}
