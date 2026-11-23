// 兩個資料來源的抓取與解析，規則和破專題 app/live_update.py 的 fetch_usgs／parse_usgs_csv、fetch_cwa／parse_cwa_json 相同
// （對照：src/core/__fixtures__/etas_parity.json 的 parse 案例，由 Python 解析同一段文字產生）。
//
// 為什麼這麼輕：Cloudflare Workers 免費方案每次只有 10 ms CPU（等網路不算）。這裡只做文字解析，
// 不做任何模型計算；機率在手機上算（src/core/etas.ts）。
import type { ProvSource } from "../../src/core/events";

/** 模型網格的範圍（和 base_model.json 的 grid 相同）：USGS 只抓這個範圍 */
export const GRID = { lat_min: 21.0, lat_max: 26.0, lon_min: 119.0, lon_max: 123.0 };
export const USGS_URL = "https://earthquake.usgs.gov/fdsnws/event/1/query";
export const CWA_URL = "https://opendata.cwa.gov.tw/api/v1/rest/datastore/";
/** CWA 每個資料集只回傳最新 16 筆 */
export const CWA_CAP = 16;
const USER_AGENT = "eqrisk-events-worker/1.0";
const TIMEOUT_MS = 20_000;

export interface Parsed {
  id: string;
  source: ProvSource;
  /** ISO 8601（UTC，到毫秒） */
  time: string;
  lat: number;
  lon: number;
  depth: number | null;
  ml: number;
}

export class SourceError extends Error {}

/** 和 Python 的 float(x) 相同的寬鬆度：數字、數字字串（可有空白、正負號、指數）；其他一律失敗 */
function pyFloat(x: unknown): number {
  if (typeof x === "number") return x;
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "string") {
    const s = x.trim();
    if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return Number(s);
    if (/^[+-]?(nan|inf|infinity)$/i.test(s)) return s.toLowerCase().includes("nan") ? Number.NaN : s.startsWith("-") ? -Infinity : Infinity;
  }
  throw new SourceError(`不是數字：${String(x).slice(0, 20)}`);
}

const iso = (ms: number) => new Date(ms).toISOString();

// ---------------- USGS ----------------

/** USGS 查詢網址：[start, end)、網格範圍內、M≥3.5，CSV（和 live_update.fetch_usgs 相同的參數） */
export function usgsUrl(startMs: number, endMs: number, minMag = 3.5): string {
  const t = (ms: number) => new Date(ms).toISOString().slice(0, 19);
  const q = new URLSearchParams({
    starttime: t(startMs), endtime: t(endMs),
    minlatitude: String(GRID.lat_min), maxlatitude: String(GRID.lat_max),
    minlongitude: String(GRID.lon_min), maxlongitude: String(GRID.lon_max),
    minmagnitude: String(minMag), orderby: "time-asc", format: "csv", eventtype: "earthquake",
  });
  return `${USGS_URL}?${q}`;
}

/** 一行 CSV → 欄位（處理雙引號包住的逗號與 "" 跳脫） */
function csvRow(line: string): string[] {
  const out: string[] = [];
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

/** live_update.parse_usgs_csv。經緯度或規模不是有限數字的列略過（它們本來就進不了計算）。 */
export function parseUsgsCsv(text: string): Parsed[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = csvRow(lines[0]);
  const col = (name: string) => {
    const k = head.indexOf(name);
    if (k < 0) throw new SourceError(`USGS CSV 缺少欄位 ${name}`);
    return k;
  };
  const [iT, iLat, iLon, iDep, iMag, iId] = ["time", "latitude", "longitude", "depth", "mag", "id"].map(col);
  const out: Parsed[] = [];
  for (const line of lines.slice(1)) {
    const f = csvRow(line);
    const t = Date.parse(f[iT]);
    const lat = Number(f[iLat]), lon = Number(f[iLon]), ml = Number(f[iMag]);
    const depth = f[iDep] === undefined || f[iDep].trim() === "" ? null : Number(f[iDep]);
    if (!Number.isFinite(t) || ![lat, lon, ml].every(Number.isFinite) || !f[iId]) continue;
    out.push({ id: f[iId], source: "USGS", time: iso(t), lat, lon, depth: depth !== null && Number.isFinite(depth) ? depth : null, ml });
  }
  return out;
}

// ---------------- CWA ----------------

/**
 * CWA 的 OriginTime：「2026-11-16 07:47:07」（臺灣時間，沒有時區）或帶時區的 ISO 8601。
 * 和 pandas.Timestamp ＋ tz_localize("Asia/Taipei") 相同（臺灣 1979 年後沒有日光節約時間，固定 +8）。
 */
export function parseCwaTime(s: unknown): number {
  if (typeof s !== "string") throw new SourceError("OriginTime 不是字串");
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s.trim());
  if (!m) throw new SourceError(`OriginTime 格式不對：${s.slice(0, 30)}`);
  const [, y, mo, d, h, mi, sec, frac, tz] = m;
  const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(sec ?? 0), frac ? Math.round(Number(frac) * 1000) : 0);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== +y || check.getUTCMonth() !== +mo - 1 || check.getUTCDate() !== +d) throw new SourceError("日期不存在");
  let offsetMin = 8 * 60;
  if (tz === "Z") offsetMin = 0;
  else if (tz) {
    const t = tz.replace(":", "");
    offsetMin = (t[0] === "-" ? -1 : 1) * (Number(t.slice(1, 3)) * 60 + Number(t.slice(3, 5)));
  }
  return ms - offsetMin * 60_000;
}

/** pandas Timestamp.isoformat()（不帶時區）：沒有編號的報告用它當編號 */
export function pandasIso(ms: number): string {
  const s = new Date(ms).toISOString();
  const frac = ms % 1000;
  return frac ? `${s.slice(0, 19)}.${String(frac).padStart(3, "0")}000` : s.slice(0, 19);
}

/**
 * CWA 報告的累積用編號（和破專題 live_update.cwa_source_id 相同）。小區域有感報告沒有編號，
 * EarthquakeNo 都是「民國年＋000」（例 115000）；只用編號會讓同一年的小區域報告互相覆蓋、只剩一筆，
 * 所以結尾 000 的報告加上發生時間（UTC）。
 */
export function cwaSourceId(dataset: string, no: unknown, tMs: number): string {
  if (no === undefined || no === null) return `${dataset}:${pandasIso(tMs)}`;
  const s = String(no);
  return s.endsWith("000") ? `${dataset}:${s}:${pandasIso(tMs)}` : `${dataset}:${s}`;
}

/** 超過這個長度的 CWA 回應改用快速擷取（大地震後每份報告附幾百個測站，整份 JSON.parse 約 10 ms） */
export const CWA_FAST_CHARS = 500_000;

/** 從 text[start]（必須是 "{"）找到對應的 "}"，回傳其後一個位置；會跳過字串裡的括號 */
function objectEnd(text: string, start: number): number {
  let depth = 0, inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (inStr) {
      if (ch === 92) i++; // 反斜線：跳過下一個字元
      else if (ch === 34) inStr = false;
    } else if (ch === 34) inStr = true;
    else if (ch === 123) depth++;
    else if (ch === 125 && --depth === 0) return i + 1;
  }
  return -1;
}

interface CwaRecord {
  EarthquakeNo?: unknown;
  EarthquakeInfo?: unknown;
}

/**
 * 快速擷取：只解析每份報告的 EarthquakeInfo 物件（幾百字），和它前面的 EarthquakeNo，
 * 不建立測站清單（Intensity）的物件。CWA 的每份報告裡 EarthquakeNo 在 EarthquakeInfo 之前、Intensity 在之後。
 * 結果和完整解析相同（worker.test.ts 檢查）。
 */
export function cwaRecordsFast(text: string): CwaRecord[] {
  const KEY = '"EarthquakeInfo"', NO = '"EarthquakeNo"';
  const out: CwaRecord[] = [];
  let pos = 0, prevEnd = 0;
  for (;;) {
    const k = text.indexOf(KEY, pos);
    if (k < 0) break;
    const brace = text.indexOf("{", k + KEY.length);
    if (brace < 0 || !/^\s*:\s*$/.test(text.slice(k + KEY.length, brace))) throw new SourceError("CWA 回應格式不對");
    const end = objectEnd(text, brace);
    if (end < 0) throw new SourceError("CWA 回應不完整");
    const rec: CwaRecord = { EarthquakeInfo: JSON.parse(text.slice(brace, end)) };
    const between = text.slice(prevEnd, k); // 上一份報告的 EarthquakeInfo 之後 ～ 這一份的 EarthquakeInfo 之前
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

function cwaRecords(text: string, fast: boolean): CwaRecord[] {
  if (fast && text.includes('"Earthquake"')) return cwaRecordsFast(text);
  let d: unknown;
  try {
    d = JSON.parse(text);
  } catch {
    throw new SourceError("CWA 回應不是 JSON");
  }
  const quakes = (d as { records?: { Earthquake?: unknown } })?.records?.Earthquake;
  return Array.isArray(quakes) ? (quakes as CwaRecord[]) : [];
}

/**
 * live_update.parse_cwa_json：每份報告取時間、震央、深度、規模；格式不對的報告略過。
 * fast：是否用快速擷取（預設依回應長度決定）。
 */
export function parseCwaJson(text: string, dataset: string, fast = text.length > CWA_FAST_CHARS): Parsed[] {
  const out: Parsed[] = [];
  for (const eq of cwaRecords(text, fast)) {
    try {
      const info = ((eq as CwaRecord | null)?.EarthquakeInfo ?? {}) as Record<string, unknown>;
      const epi = (info.Epicenter ?? {}) as Record<string, unknown>;
      const mag = (info.EarthquakeMagnitude ?? {}) as Record<string, unknown>;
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

// ---------------- 抓取 ----------------

async function getText(fetchFn: typeof fetch, url: string, headers: Record<string, string> = {}): Promise<string> {
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { "User-Agent": USER_AGENT, ...headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new SourceError(e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "連線逾時" : "無法連線");
  }
  if (!res.ok) throw new SourceError(`HTTP ${res.status}`);
  return res.text();
}

/** 抓到的原始文字與解析結果（原始文字每天存一份備份，見 index.ts 的 archiveDaily） */
export interface Fetched {
  events: Parsed[];
  text: string;
}

export async function fetchUsgsRaw(fetchFn: typeof fetch, startMs: number, endMs: number): Promise<Fetched> {
  const text = await getText(fetchFn, usgsUrl(startMs, endMs));
  return { events: parseUsgsCsv(text), text };
}

export async function fetchUsgs(fetchFn: typeof fetch, startMs: number, endMs: number): Promise<Parsed[]> {
  return (await fetchUsgsRaw(fetchFn, startMs, endMs)).events;
}

/** CWA 一個資料集（E-A0015-001 顯著有感、E-A0016-001 小區域有感）；授權碼放在 Authorization 標頭，不放網址 */
export async function fetchCwaRaw(fetchFn: typeof fetch, dataset: string, apiKey: string): Promise<Fetched> {
  const text = await getText(fetchFn, `${CWA_URL}${dataset}?format=JSON`, { Authorization: apiKey });
  return { events: parseCwaJson(text, dataset), text };
}

export async function fetchCwa(fetchFn: typeof fetch, dataset: string, apiKey: string): Promise<Parsed[]> {
  return (await fetchCwaRaw(fetchFn, dataset, apiKey)).events;
}
