// KV 裡的累積狀態：每個資料來源各自的事件（依編號）、抓取狀態、最近的抓取紀錄。
//
// 為什麼要累積：CWA 有感報告的 API 每個資料集只留最新 16 筆，漏抓的補不回來，所以每次抓到的都要存起來
// （和破專題 live_update.accumulate 相同：同一個編號以最新抓到的為準）。
// 為什麼只存一個 KV 鍵：KV 免費方案每天只能寫 1000 次；每次排程只寫一次（每 5 分鐘一次＝每天 288 次）。
import type { EventsDoc, SourceStatus, StoredEvent } from "../../src/core/events";
import { pandasIso, type Parsed } from "./sources";
import { SEED_EVENTS } from "./seed";

export const STATE_KEY = "state";
/** 每個資料來源保留的抓取紀錄筆數（每 15 分鐘一筆，約 5 天） */
export const LOG_MAX = 500;
/** 每個資料來源最多保留的事件數（遠大於實際需要，只是防止 KV 值無限長大） */
export const EVENTS_MAX = 5000;

export type SourceKey = "usgs" | "cwa_a0015" | "cwa_a0016";
export const SOURCE_KEYS: SourceKey[] = ["usgs", "cwa_a0015", "cwa_a0016"];
export const SOURCE_LABELS: Record<SourceKey, string> = {
  usgs: "USGS",
  cwa_a0015: "CWA 有感報告（顯著）",
  cwa_a0016: "CWA 有感報告（小區域）",
};
export const CWA_DATASETS: Record<"cwa_a0015" | "cwa_a0016", string> = {
  cwa_a0015: "E-A0015-001",
  cwa_a0016: "E-A0016-001",
};

/**
 * 抓取紀錄：[時間, 成功 1／失敗 0, 筆數, 可能漏抓 1／0]。
 * 第 4 欄 2026-11-23 起才有（之前的紀錄只有 3 欄）：CWA 回滿 16 筆、而且全都比上次成功抓取還新時是 1。
 */
export type LogEntry = [string, 0 | 1, number] | [string, 0 | 1, number, 0 | 1];

export interface SourceState {
  status: SourceStatus;
  events: Record<string, StoredEvent>;
  log: LogEntry[];
}

export interface State {
  version: 1;
  /** Worker 最近一次排程用的正式目錄結束時間（給 Pages Function 用） */
  catalog_end?: string;
  sources: Record<SourceKey, SourceState>;
  /** 每日備份做到哪一天（UTC 日期）：快照 archive、各來源的原始回應 raw（見 index.ts 的 archiveDaily） */
  archived?: { snapshot?: string; raw?: Partial<Record<SourceKey, string>> };
}

export function emptySource(key: SourceKey): SourceState {
  return {
    status: { enabled: true, label: SOURCE_LABELS[key], last_try_at: null, last_ok_at: null, error: null, n_last: 0, cap_hit: false },
    events: {},
    log: [],
  };
}

export function emptyState(): State {
  return { version: 1, sources: { usgs: emptySource("usgs"), cwa_a0015: emptySource("cwa_a0015"), cwa_a0016: emptySource("cwa_a0016") } };
}

/** 依編號判斷事件屬於哪個來源 */
export function sourceOf(e: Pick<StoredEvent, "id" | "source">): SourceKey {
  if (e.source === "USGS") return "usgs";
  return e.id.startsWith(`${CWA_DATASETS.cwa_a0016}:`) ? "cwa_a0016" : "cwa_a0015";
}

/** 第一次執行（KV 還是空的）：放入搬家前在本機累積的暫時事件（seed.ts），CWA 早已滾出 API 的報告才不會遺失 */
export function seededState(): State {
  const st = emptyState();
  for (const e of SEED_EVENTS) st.sources[sourceOf(e)].events[e.id] = { ...e };
  return st;
}

const LEGACY_UNNUMBERED = /^(E-A\d{4}-\d{3}):(\d+000)$/;

/** 2026-11-22 以前存的「沒有編號」報告（例 E-A0016-001:115000）改成 cwaSourceId 的新格式（加上發生時間） */
export function migrateIds(events: Record<string, StoredEvent>): Record<string, StoredEvent> {
  const out: Record<string, StoredEvent> = {};
  for (const [id, e] of Object.entries(events)) {
    const t = Date.parse(e.time);
    const newId = LEGACY_UNNUMBERED.test(id) && Number.isFinite(t) ? `${id}:${pandasIso(t)}` : id;
    const prev = out[newId];
    if (!prev || Date.parse(e.fetched_at) >= Date.parse(prev.fetched_at)) out[newId] = { ...e, id: newId };
  }
  return out;
}

/** 讀 KV 的狀態；沒有時從 seed 開始，壞掉時從空的開始（壞掉的值不會讓 Worker 停擺） */
export function parseState(text: string | null): State {
  if (!text) return seededState();
  const st = emptyState();
  try {
    const raw = JSON.parse(text) as State;
    if (raw?.version !== 1) return st;
    if (typeof raw.catalog_end === "string") st.catalog_end = raw.catalog_end;
    if (raw.archived && typeof raw.archived === "object") st.archived = raw.archived;
    for (const k of SOURCE_KEYS) {
      const s = raw.sources?.[k];
      if (!s) continue;
      st.sources[k] = { status: { ...st.sources[k].status, ...s.status, label: SOURCE_LABELS[k] }, events: migrateIds(s.events ?? {}), log: s.log ?? [] };
    }
  } catch {
    /* 從空的開始 */
  }
  return st;
}

/** 抓取成功：併入新事件（同編號以這次為準），更新狀態與紀錄 */
export function recordOk(s: SourceState, parsed: Parsed[], nowIso: string, capHit = false): void {
  for (const e of parsed) s.events[e.id] = { ...e, fetched_at: nowIso };
  const ids = Object.keys(s.events);
  if (ids.length > EVENTS_MAX) {
    ids.sort((a, b) => Date.parse(s.events[a].time) - Date.parse(s.events[b].time));
    for (const id of ids.slice(0, ids.length - EVENTS_MAX)) delete s.events[id];
  }
  s.status = { ...s.status, enabled: true, last_try_at: nowIso, last_ok_at: nowIso, error: null, n_last: parsed.length, cap_hit: capHit };
  pushLog(s, [nowIso, 1, parsed.length, capHit ? 1 : 0]);
}

export function recordFail(s: SourceState, error: string, nowIso: string): void {
  s.status = { ...s.status, enabled: true, last_try_at: nowIso, error: error.slice(0, 200) };
  pushLog(s, [nowIso, 0, 0]);
}

export function recordDisabled(s: SourceState, why: string, nowIso: string): void {
  s.status = { ...s.status, enabled: false, last_try_at: nowIso, error: why };
}

function pushLog(s: SourceState, e: LogEntry) {
  s.log.push(e);
  if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
}

/** GET /v1/events.json 的內容：所有來源的事件（依時間排序）＋各來源狀態 */
export function publicDoc(st: State, catalogEnd: string, nowIso: string): EventsDoc {
  const sources: EventsDoc["sources"] = {};
  const events: StoredEvent[] = [];
  let updated: string | null = null;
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
