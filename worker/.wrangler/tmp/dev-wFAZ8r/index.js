var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/sources.ts
var GRID = { lat_min: 21, lat_max: 26, lon_min: 119, lon_max: 123 };
var USGS_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query";
var CWA_URL = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/";
var CWA_CAP = 16;
var USER_AGENT = "eqrisk-events-worker/1.0";
var TIMEOUT_MS = 2e4;
var SourceError = class extends Error {
  static {
    __name(this, "SourceError");
  }
};
function pyFloat(x) {
  if (typeof x === "number") return x;
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "string") {
    const s = x.trim();
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return Number(s);
    if (/^[+-]?(nan|inf|infinity)$/i.test(s)) return s.toLowerCase().includes("nan") ? Number.NaN : s.startsWith("-") ? -Infinity : Infinity;
  }
  throw new SourceError(`\u4E0D\u662F\u6578\u5B57\uFF1A${String(x).slice(0, 20)}`);
}
__name(pyFloat, "pyFloat");
var iso = /* @__PURE__ */ __name((ms) => new Date(ms).toISOString(), "iso");
function usgsUrl(startMs, endMs, minMag = 3.5) {
  const t = /* @__PURE__ */ __name((ms) => new Date(ms).toISOString().slice(0, 19), "t");
  const q = new URLSearchParams({
    starttime: t(startMs),
    endtime: t(endMs),
    minlatitude: String(GRID.lat_min),
    maxlatitude: String(GRID.lat_max),
    minlongitude: String(GRID.lon_min),
    maxlongitude: String(GRID.lon_max),
    minmagnitude: String(minMag),
    orderby: "time-asc",
    format: "csv",
    eventtype: "earthquake"
  });
  return `${USGS_URL}?${q}`;
}
__name(usgsUrl, "usgsUrl");
function csvRow(line) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
__name(csvRow, "csvRow");
function parseUsgsCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = csvRow(lines[0]);
  const col = /* @__PURE__ */ __name((name) => {
    const k = head.indexOf(name);
    if (k < 0) throw new SourceError(`USGS CSV \u7F3A\u5C11\u6B04\u4F4D ${name}`);
    return k;
  }, "col");
  const [iT, iLat, iLon, iDep, iMag, iId] = ["time", "latitude", "longitude", "depth", "mag", "id"].map(col);
  const out = [];
  for (const line of lines.slice(1)) {
    const f = csvRow(line);
    const t = Date.parse(f[iT]);
    const lat = Number(f[iLat]), lon = Number(f[iLon]), ml = Number(f[iMag]);
    const depth = f[iDep] === void 0 || f[iDep].trim() === "" ? null : Number(f[iDep]);
    if (!Number.isFinite(t) || ![lat, lon, ml].every(Number.isFinite) || !f[iId]) continue;
    out.push({ id: f[iId], source: "USGS", time: iso(t), lat, lon, depth: depth !== null && Number.isFinite(depth) ? depth : null, ml });
  }
  return out;
}
__name(parseUsgsCsv, "parseUsgsCsv");
function parseCwaTime(s) {
  if (typeof s !== "string") throw new SourceError("OriginTime \u4E0D\u662F\u5B57\u4E32");
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s.trim());
  if (!m) throw new SourceError(`OriginTime \u683C\u5F0F\u4E0D\u5C0D\uFF1A${s.slice(0, 30)}`);
  const [, y, mo, d, h, mi, sec, frac, tz] = m;
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(sec ?? 0), frac ? Math.round(Number(frac) * 1e3) : 0);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== +y || check.getUTCMonth() !== +mo - 1 || check.getUTCDate() !== +d) throw new SourceError("\u65E5\u671F\u4E0D\u5B58\u5728");
  let offsetMin = 8 * 60;
  if (tz === "Z") offsetMin = 0;
  else if (tz) {
    const t = tz.replace(":", "");
    offsetMin = (t[0] === "-" ? -1 : 1) * (Number(t.slice(1, 3)) * 60 + Number(t.slice(3, 5)));
  }
  return ms - offsetMin * 6e4;
}
__name(parseCwaTime, "parseCwaTime");
function pandasIso(ms) {
  const s = new Date(ms).toISOString();
  const frac = ms % 1e3;
  return frac ? `${s.slice(0, 19)}.${String(frac).padStart(3, "0")}000` : s.slice(0, 19);
}
__name(pandasIso, "pandasIso");
function cwaSourceId(dataset, no, tMs) {
  if (no === void 0 || no === null) return `${dataset}:${pandasIso(tMs)}`;
  const s = String(no);
  return s.endsWith("000") ? `${dataset}:${s}:${pandasIso(tMs)}` : `${dataset}:${s}`;
}
__name(cwaSourceId, "cwaSourceId");
var CWA_FAST_CHARS = 5e5;
function objectEnd(text, start) {
  let depth = 0, inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (inStr) {
      if (ch === 92) i++;
      else if (ch === 34) inStr = false;
    } else if (ch === 34) inStr = true;
    else if (ch === 123) depth++;
    else if (ch === 125 && --depth === 0) return i + 1;
  }
  return -1;
}
__name(objectEnd, "objectEnd");
function cwaRecordsFast(text) {
  const KEY = '"EarthquakeInfo"', NO = '"EarthquakeNo"';
  const out = [];
  let pos = 0, prevEnd = 0;
  for (; ; ) {
    const k = text.indexOf(KEY, pos);
    if (k < 0) break;
    const brace = text.indexOf("{", k + KEY.length);
    if (brace < 0 || !/^\s*:\s*$/.test(text.slice(k + KEY.length, brace))) throw new SourceError("CWA \u56DE\u61C9\u683C\u5F0F\u4E0D\u5C0D");
    const end = objectEnd(text, brace);
    if (end < 0) throw new SourceError("CWA \u56DE\u61C9\u4E0D\u5B8C\u6574");
    const rec = { EarthquakeInfo: JSON.parse(text.slice(brace, end)) };
    const between = text.slice(prevEnd, k);
    const at = between.lastIndexOf(NO);
    if (at >= 0) {
      const m = /^"EarthquakeNo"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|null)/.exec(between.slice(at, at + 80));
      if (m) rec.EarthquakeNo = JSON.parse(m[1]);
    }
    out.push(rec);
    prevEnd = pos = end;
  }
  return out;
}
__name(cwaRecordsFast, "cwaRecordsFast");
function cwaRecords(text, fast) {
  if (fast && text.includes('"Earthquake"')) return cwaRecordsFast(text);
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    throw new SourceError("CWA \u56DE\u61C9\u4E0D\u662F JSON");
  }
  const quakes = d?.records?.Earthquake;
  return Array.isArray(quakes) ? quakes : [];
}
__name(cwaRecords, "cwaRecords");
function parseCwaJson(text, dataset, fast = text.length > CWA_FAST_CHARS) {
  const out = [];
  for (const eq of cwaRecords(text, fast)) {
    try {
      const info = eq?.EarthquakeInfo ?? {};
      const epi = info.Epicenter ?? {};
      const mag = info.EarthquakeMagnitude ?? {};
      const t = parseCwaTime(info.OriginTime);
      const lat = pyFloat(epi.EpicenterLatitude), lon = pyFloat(epi.EpicenterLongitude);
      const depth = "FocalDepth" in info ? pyFloat(info.FocalDepth) : Number.NaN;
      const ml = pyFloat(mag.MagnitudeValue);
      if (![lat, lon, ml].every(Number.isFinite)) continue;
      const id = cwaSourceId(dataset, eq.EarthquakeNo, t);
      out.push({ id, source: "CWA", time: iso(t), lat, lon, depth: Number.isFinite(depth) ? depth : null, ml });
    } catch {
      continue;
    }
  }
  return out;
}
__name(parseCwaJson, "parseCwaJson");
async function getText(fetchFn, url, headers = {}) {
  let res;
  try {
    res = await fetchFn(url, { headers: { "User-Agent": USER_AGENT, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new SourceError(e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "\u9023\u7DDA\u903E\u6642" : "\u7121\u6CD5\u9023\u7DDA");
  }
  if (!res.ok) throw new SourceError(`HTTP ${res.status}`);
  return res.text();
}
__name(getText, "getText");
async function fetchUsgsRaw(fetchFn, startMs, endMs) {
  const text = await getText(fetchFn, usgsUrl(startMs, endMs));
  return { events: parseUsgsCsv(text), text };
}
__name(fetchUsgsRaw, "fetchUsgsRaw");
async function fetchCwaRaw(fetchFn, dataset, apiKey) {
  const text = await getText(fetchFn, `${CWA_URL}${dataset}?format=JSON`, { Authorization: apiKey });
  return { events: parseCwaJson(text, dataset), text };
}
__name(fetchCwaRaw, "fetchCwaRaw");

// src/seed.ts
var SEED_EVENTS = [
  { id: "E-A0015-001:115064", source: "CWA", time: "2026-09-21T21:16:13.000Z", lat: 23.21, lon: 120.54, depth: 7.5, ml: 4.2, fetched_at: "2026-11-15T04:39:02.000Z" },
  { id: "E-A0015-001:115065", source: "CWA", time: "2026-09-27T07:33:02.000Z", lat: 23.7, lon: 121.61, depth: 36.9, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115066", source: "CWA", time: "2026-09-28T18:20:45.000Z", lat: 23.75, lon: 121.81, depth: 16.3, ml: 5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115067", source: "CWA", time: "2026-09-30T05:00:24.000Z", lat: 23.75, lon: 122.93, depth: 13.3, ml: 5.9, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000tyhk", source: "USGS", time: "2026-09-30T05:00:25.000Z", lat: 23.7912, lon: 122.8982, depth: 10, ml: 5.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u0sh", source: "USGS", time: "2026-09-30T10:37:46.000Z", lat: 23.7788, lon: 122.8538, depth: 10, ml: 4.6, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000tyjm", source: "USGS", time: "2026-09-30T12:02:58.000Z", lat: 23.738, lon: 122.8634, depth: 10, ml: 4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115068", source: "CWA", time: "2026-10-06T08:41:08.000Z", lat: 22.29, lon: 120.11, depth: 34.1, ml: 4.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115069", source: "CWA", time: "2026-10-13T09:30:10.000Z", lat: 23.56, lon: 121.45, depth: 33.8, ml: 4.3, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u2xx", source: "USGS", time: "2026-10-17T03:13:18.000Z", lat: 24.4933, lon: 121.7931, depth: 68.864, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115070", source: "CWA", time: "2026-10-23T20:48:17.000Z", lat: 23.88, lon: 121.9, depth: 15.4, ml: 5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u4gm", source: "USGS", time: "2026-10-23T20:48:17.000Z", lat: 23.8739, lon: 121.9086, depth: 18.165, ml: 4.8, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us6000u4gs", source: "USGS", time: "2026-10-23T20:58:01.000Z", lat: 23.7912, lon: 121.9786, depth: 10, ml: 5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115071", source: "CWA", time: "2026-10-23T20:58:03.000Z", lat: 23.89, lon: 121.9, depth: 16.8, ml: 4.8, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115072", source: "CWA", time: "2026-10-24T01:25:57.000Z", lat: 23.18, lon: 120.74, depth: 5, ml: 4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000twjn", source: "USGS", time: "2026-10-28T06:19:23.000Z", lat: 23.8619, lon: 122.457, depth: 38.643, ml: 4.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115073", source: "CWA", time: "2026-10-29T06:38:47.000Z", lat: 23.19, lon: 120.74, depth: 5, ml: 4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115074", source: "CWA", time: "2026-10-29T20:37:43.000Z", lat: 24.17, lon: 121.83, depth: 22.7, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115075", source: "CWA", time: "2026-11-01T08:20:07.000Z", lat: 24.89, lon: 122.11, depth: 119.5, ml: 5.6, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000tunq", source: "USGS", time: "2026-11-01T08:20:07.000Z", lat: 24.8987, lon: 122.075, depth: 123.592, ml: 4.9, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000tutf", source: "USGS", time: "2026-11-02T02:23:08.000Z", lat: 24.2782, lon: 122.2017, depth: 59.124, ml: 4.1, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0016-001:115000:2026-11-03T06:11:56", source: "CWA", time: "2026-11-03T06:11:56.000Z", lat: 23.19, lon: 121.35, depth: 15.3, ml: 3.7, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000tva4", source: "USGS", time: "2026-11-03T15:22:04.000Z", lat: 24.4281, lon: 121.8693, depth: 12.86, ml: 4.3, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115076", source: "CWA", time: "2026-11-03T15:22:05.000Z", lat: 24.44, lon: 121.84, depth: 15.2, ml: 4.5, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "us7000twdk", source: "USGS", time: "2026-11-06T00:37:40.000Z", lat: 22.662, lon: 121.1634, depth: 10, ml: 4.2, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115077", source: "CWA", time: "2026-11-06T00:37:41.000Z", lat: 22.69, lon: 121.05, depth: 7.9, ml: 4.4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115078", source: "CWA", time: "2026-11-06T04:01:13.000Z", lat: 24.01, lon: 121.63, depth: 23, ml: 4, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115079", source: "CWA", time: "2026-11-09T04:21:57.000Z", lat: 23.59, lon: 120.72, depth: 11, ml: 4.2, fetched_at: "2026-11-20T17:42:54.000Z" },
  { id: "E-A0015-001:115080", source: "CWA", time: "2026-11-15T23:47:07.000Z", lat: 23.02, lon: 120.14, depth: 14, ml: 4, fetched_at: "2026-11-20T17:42:54.000Z" }
];

// src/state.ts
var STATE_KEY = "state";
var LOG_MAX = 500;
var EVENTS_MAX = 5e3;
var SOURCE_KEYS = ["usgs", "cwa_a0015", "cwa_a0016"];
var SOURCE_LABELS = {
  usgs: "USGS",
  cwa_a0015: "CWA \u6709\u611F\u5831\u544A\uFF08\u986F\u8457\uFF09",
  cwa_a0016: "CWA \u6709\u611F\u5831\u544A\uFF08\u5C0F\u5340\u57DF\uFF09"
};
var CWA_DATASETS = {
  cwa_a0015: "E-A0015-001",
  cwa_a0016: "E-A0016-001"
};
function emptySource(key) {
  return {
    status: { enabled: true, label: SOURCE_LABELS[key], last_try_at: null, last_ok_at: null, error: null, n_last: 0, cap_hit: false },
    events: {},
    log: []
  };
}
__name(emptySource, "emptySource");
function emptyState() {
  return { version: 1, sources: { usgs: emptySource("usgs"), cwa_a0015: emptySource("cwa_a0015"), cwa_a0016: emptySource("cwa_a0016") } };
}
__name(emptyState, "emptyState");
function sourceOf(e) {
  if (e.source === "USGS") return "usgs";
  return e.id.startsWith(`${CWA_DATASETS.cwa_a0016}:`) ? "cwa_a0016" : "cwa_a0015";
}
__name(sourceOf, "sourceOf");
function seededState() {
  const st = emptyState();
  for (const e of SEED_EVENTS) st.sources[sourceOf(e)].events[e.id] = { ...e };
  return st;
}
__name(seededState, "seededState");
var LEGACY_UNNUMBERED = /^(E-A\d{4}-\d{3}):(\d+000)$/;
function migrateIds(events) {
  const out = {};
  for (const [id, e] of Object.entries(events)) {
    const t = Date.parse(e.time);
    const newId = LEGACY_UNNUMBERED.test(id) && Number.isFinite(t) ? `${id}:${pandasIso(t)}` : id;
    const prev = out[newId];
    if (!prev || Date.parse(e.fetched_at) >= Date.parse(prev.fetched_at)) out[newId] = { ...e, id: newId };
  }
  return out;
}
__name(migrateIds, "migrateIds");
function parseState(text) {
  if (!text) return seededState();
  const st = emptyState();
  try {
    const raw2 = JSON.parse(text);
    if (raw2?.version !== 1) return st;
    if (typeof raw2.catalog_end === "string") st.catalog_end = raw2.catalog_end;
    if (raw2.archived && typeof raw2.archived === "object") st.archived = raw2.archived;
    for (const k of SOURCE_KEYS) {
      const s = raw2.sources?.[k];
      if (!s) continue;
      st.sources[k] = { status: { ...st.sources[k].status, ...s.status, label: SOURCE_LABELS[k] }, events: migrateIds(s.events ?? {}), log: s.log ?? [] };
    }
  } catch {
  }
  return st;
}
__name(parseState, "parseState");
function recordOk(s, parsed, nowIso, capHit = false) {
  for (const e of parsed) s.events[e.id] = { ...e, fetched_at: nowIso };
  const ids = Object.keys(s.events);
  if (ids.length > EVENTS_MAX) {
    ids.sort((a, b) => Date.parse(s.events[a].time) - Date.parse(s.events[b].time));
    for (const id of ids.slice(0, ids.length - EVENTS_MAX)) delete s.events[id];
  }
  s.status = { ...s.status, enabled: true, last_try_at: nowIso, last_ok_at: nowIso, error: null, n_last: parsed.length, cap_hit: capHit };
  pushLog(s, [nowIso, 1, parsed.length, capHit ? 1 : 0]);
}
__name(recordOk, "recordOk");
function recordFail(s, error, nowIso) {
  s.status = { ...s.status, enabled: true, last_try_at: nowIso, error: error.slice(0, 200) };
  pushLog(s, [nowIso, 0, 0]);
}
__name(recordFail, "recordFail");
function recordDisabled(s, why, nowIso) {
  s.status = { ...s.status, enabled: false, last_try_at: nowIso, error: why };
}
__name(recordDisabled, "recordDisabled");
function pushLog(s, e) {
  s.log.push(e);
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}
__name(pushLog, "pushLog");
function publicDoc(st, catalogEnd, nowIso) {
  const sources = {};
  const events = [];
  let updated = null;
  for (const k of SOURCE_KEYS) {
    const s = st.sources[k];
    sources[k] = s.status;
    events.push(...Object.values(s.events));
    if (s.status.enabled && s.status.last_ok_at && (!updated || Date.parse(s.status.last_ok_at) > Date.parse(updated)))
      updated = s.status.last_ok_at;
  }
  events.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { version: 1, generated_at: nowIso, updated_at: updated, catalog_end: catalogEnd, sources, events };
}
__name(publicDoc, "publicDoc");

// src/http.ts
var CORS = {
  // APP 從自己的網域、APK（https://localhost）讀取；資料是公開的地震清單，不含任何使用者資料
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Max-Age": "86400"
};
function json(body, status = 200, maxAge = 60) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // 瀏覽器最多快取 60 秒：資料每 5 分鐘才變一次，同時減少 KV 讀取次數（免費方案每天 10 萬次）
      "Cache-Control": `public, max-age=${maxAge}`,
      "X-Content-Type-Options": "nosniff",
      ...CORS
    }
  });
}
__name(json, "json");
async function handleRequest(req, env, via, now = Date.now()) {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET" && req.method !== "HEAD") return json({ error: "method not allowed" }, 405, 0);
  const nowIso = new Date(now).toISOString();
  if (url.pathname === "/v1/events.json" || url.pathname === "/v1/status.json") {
    const st = parseState(await env.EVENTS.get(STATE_KEY));
    const doc = publicDoc(st, env.CATALOG_END ?? st.catalog_end ?? "1970-01-01T00:00:00.000Z", nowIso);
    const res = url.pathname === "/v1/events.json" ? json(doc) : json({
      generated_at: nowIso,
      updated_at: doc.updated_at,
      catalog_end: doc.catalog_end,
      n_events: doc.events.length,
      sources: Object.fromEntries(SOURCE_KEYS.map((k) => [k, { ...st.sources[k].status, log_tail: st.sources[k].log.slice(-24) }]))
    });
    res.headers.set("X-Served-By", `eqrisk-${via}`);
    return res;
  }
  if (via === "worker") {
    const res = await archiveResponse(url.pathname, env) ?? await forecastsResponse(url.pathname, env) ?? await rumorsResponse(url.pathname, env);
    if (res) return res;
  }
  if (url.pathname === "/" && via === "worker")
    return new Response("eqrisk events worker\uFF1AGET /v1/events.json\uFF08\u66AB\u6642\u5730\u9707\u6E05\u55AE\uFF09\u3001/v1/status.json\uFF08\u6293\u53D6\u72C0\u614B\uFF09\u3001/v1/archive/current.json\u3001/v1/archive/<YYYY-MM-DD>.json\uFF08\u6BCF\u65E5\u5FEB\u7167\uFF09\u3001/v1/raw/<YYYY-MM-DD>/<usgs|cwa_a0015|cwa_a0016>\uFF08\u6BCF\u65E5\u539F\u59CB\u56DE\u61C9\uFF09\u3001/v1/forecasts/index.json\uFF08\u9810\u5831\u5361\u767B\u8A18\u7C3F\u3001\u901F\u5224\u88C1\u6C7A\u3001\u8A08\u5206\uFF09\u3001/v1/rumors/index.json\uFF08\u5730\u9707\u8B20\u8A00\u8A08\u5206\uFF09\n", {
      headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS }
    });
  return json({ error: "not found" }, 404, 0);
}
__name(handleRequest, "handleRequest");
async function archiveResponse(path, env) {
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
__name(archiveResponse, "archiveResponse");
var FORECASTS_KEY = "forecasts:bundle";
var FORECAST_TYPES = {
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".tsr": "application/timestamp-reply",
  ".tsq": "application/timestamp-query",
  ".pem": "application/x-pem-file",
  ".crt": "application/x-x509-ca-cert"
};
function base64Bytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
__name(base64Bytes, "base64Bytes");
async function forecastsResponse(path, env) {
  if (!path.startsWith("/v1/forecasts/")) return null;
  const text = await env.EVENTS.get(FORECASTS_KEY);
  if (!text) return json({ error: "\u9810\u5831\u5361\u8CC7\u6599\u9084\u6C92\u6709\u4E0A\u50B3" }, 404, 60);
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return json({ error: "\u9810\u5831\u5361\u8CC7\u6599\u640D\u6BC0" }, 500, 0);
  }
  const rel = path.slice("/v1/forecasts/".length);
  if (rel === "index.json") {
    const head = /* @__PURE__ */ __name((p) => {
      try {
        return Object.prototype.hasOwnProperty.call(b.files, p) ? JSON.parse(b.files[p]) : null;
      } catch {
        return null;
      }
    }, "head");
    const bin = b.binary ?? {};
    return json({
      version: 1,
      uploaded_at: b.uploaded_at,
      source: b.source,
      commit: b.commit,
      heads: { registry: head("registry/head.json"), results_speed: head("results/speed/head.json") },
      proofs: Object.prototype.hasOwnProperty.call(b.files, "proofs/index.jsonl") ? b.files["proofs/index.jsonl"].split("\n").filter((l) => l.trim()).map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      }) : [],
      files: [
        ...Object.keys(b.files).map((p) => ({ path: p, bytes: new TextEncoder().encode(b.files[p]).length })),
        ...Object.keys(bin).map((p) => ({ path: p, bytes: base64Bytes(bin[p]).length }))
      ].sort((x, y) => x.path < y.path ? -1 : 1)
    }, 200, 300);
  }
  const ext = Object.keys(FORECAST_TYPES).find((e) => rel.endsWith(e));
  const type = ext ? FORECAST_TYPES[ext] : "text/plain; charset=utf-8";
  if (b.binary && Object.prototype.hasOwnProperty.call(b.binary, rel)) {
    return new Response(base64Bytes(b.binary[rel]), {
      headers: { "Content-Type": type, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Served-By": "eqrisk-worker", ...CORS }
    });
  }
  if (!Object.prototype.hasOwnProperty.call(b.files, rel)) return json({ error: "not found" }, 404, 60);
  return raw(b.files[rel], type, 300);
}
__name(forecastsResponse, "forecastsResponse");
var RUMORS_KEY = "rumors:bundle";
var RUMOR_FILES = ["scores.json", "stats.json"];
async function rumorsResponse(path, env) {
  if (!path.startsWith("/v1/rumors/")) return null;
  const text = await env.EVENTS.get(RUMORS_KEY);
  if (!text) return json({ error: "\u8B20\u8A00\u8CC7\u6599\u9084\u6C92\u6709\u4E0A\u50B3" }, 404, 60);
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return json({ error: "\u8B20\u8A00\u8CC7\u6599\u640D\u6BC0" }, 500, 0);
  }
  const rel = path.slice("/v1/rumors/".length);
  const has = /* @__PURE__ */ __name((f) => Object.prototype.hasOwnProperty.call(b.files ?? {}, f), "has");
  if (rel === "index.json") {
    return json({
      version: 1,
      uploaded_at: b.uploaded_at,
      source: b.source,
      files: RUMOR_FILES.filter(has).map((f) => ({ path: f, bytes: new TextEncoder().encode(b.files[f]).length, sha256: b.sha256?.[f] ?? null }))
    }, 200, 300);
  }
  if (!RUMOR_FILES.includes(rel) || !has(rel)) return json({ error: "not found" }, 404, 60);
  return raw(b.files[rel], "application/json; charset=utf-8", 300);
}
__name(rumorsResponse, "rumorsResponse");
function raw(text, type, maxAge) {
  return new Response(text, {
    headers: { "Content-Type": type, "Cache-Control": `public, max-age=${maxAge}`, "X-Content-Type-Options": "nosniff", "X-Served-By": "eqrisk-worker", ...CORS }
  });
}
__name(raw, "raw");

// src/index.ts
var SLOT_MS = 5 * 6e4;
var RAW_TTL_S = 120 * 86400;
var RAW_MAX_CHARS = 2e7;
var archiveKey = /* @__PURE__ */ __name((day) => `archive:${day}`, "archiveKey");
var rawKey = /* @__PURE__ */ __name((day, key) => `raw:${day}:${key}`, "rawKey");
function slotSource(scheduledTime) {
  return SOURCE_KEYS[Math.floor(scheduledTime / SLOT_MS) % SOURCE_KEYS.length];
}
__name(slotSource, "slotSource");
var globalFetch = /* @__PURE__ */ __name((input, init) => fetch(input, init), "globalFetch");
async function runSource(key, env, now, fetchFn = globalFetch) {
  const st = parseState(await env.EVENTS.get(STATE_KEY));
  if (env.CATALOG_END) st.catalog_end = env.CATALOG_END;
  const s = st.sources[key];
  const nowIso = new Date(now).toISOString();
  const day = nowIso.slice(0, 10);
  if (st.archived?.snapshot !== day) {
    await env.EVENTS.put(archiveKey(day), JSON.stringify(st));
    st.archived = { ...st.archived, snapshot: day };
  }
  let rawText = null;
  let result;
  try {
    if (key === "usgs") {
      const start = Date.parse(env.CATALOG_END ?? "");
      if (!Number.isFinite(start)) throw new SourceError("CATALOG_END \u8A2D\u5B9A\u932F\u8AA4");
      const { events: got, text } = await fetchUsgsRaw(fetchFn, start, now);
      rawText = text;
      recordOk(s, got, nowIso);
      result = `USGS\uFF1A${got.length} \u7B46`;
    } else if (!env.CWA_API_KEY) {
      recordDisabled(s, "\u6C92\u6709\u8A2D\u5B9A CWA_API_KEY\uFF0C\u53EA\u7528 USGS\uFF08M4 \u4EE5\u4E0A\uFF09", nowIso);
      result = `${key}\uFF1A\u6C92\u6709 CWA_API_KEY\uFF0C\u7565\u904E`;
    } else {
      const { events: got, text } = await fetchCwaRaw(fetchFn, CWA_DATASETS[key], env.CWA_API_KEY);
      rawText = text;
      const prevOk = s.status.last_ok_at ? Date.parse(s.status.last_ok_at) : null;
      const oldest = Math.min(...got.map((x) => Date.parse(x.time)));
      recordOk(s, got, nowIso, got.length >= CWA_CAP && prevOk !== null && oldest > prevOk);
      result = `${key}\uFF1A${got.length} \u7B46`;
    }
  } catch (e) {
    const msg = e instanceof SourceError ? e.message : "\u672A\u9810\u671F\u7684\u932F\u8AA4";
    recordFail(s, msg, nowIso);
    result = `${key}\uFF1A\u5931\u6557\uFF08${msg}\uFF09`;
  }
  if (rawText !== null) await archiveRaw(env, st, key, day, rawText);
  await env.EVENTS.put(STATE_KEY, JSON.stringify(st));
  return result;
}
__name(runSource, "runSource");
async function archiveRaw(env, st, key, day, text) {
  if (st.archived?.raw?.[key] === day || text.length > RAW_MAX_CHARS) return;
  try {
    await env.EVENTS.put(rawKey(day, key), text, { expirationTtl: RAW_TTL_S });
    st.archived = { ...st.archived, raw: { ...st.archived?.raw, [key]: day } };
  } catch (e) {
    console.log(`\u539F\u59CB\u56DE\u61C9\u5099\u4EFD\u5931\u6557\uFF1A${key} ${day}`, e);
  }
}
__name(archiveRaw, "archiveRaw");
var src_default = {
  async fetch(req, env) {
    return handleRequest(req, env, "worker");
  },
  async scheduled(ev, env) {
    console.log(await runSource(slotSource(ev.scheduledTime), env, Date.now()));
  }
};

// ../../../../../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../../../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-GDjahY/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../../../../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-GDjahY/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  archiveKey,
  middleware_loader_entry_default as default,
  rawKey,
  runSource,
  slotSource
};
//# sourceMappingURL=index.js.map
