// Cloudflare Worker：每 5 分鐘輪流抓一個地震資料來源，累積到 KV，提供 GET /v1/events.json 給 APP。
//
// 輪流抓（USGS → CWA 顯著有感 → CWA 小區域有感，每個來源 15 分鐘一次）的原因：免費方案每次只有 10 ms CPU，
// 大地震後 CWA 報告附的測站清單很長，一次解析三份回應可能超過；一次只處理一份，某個來源出問題也不會拖累其他來源。
// cron 只用 1 個（帳號最多 5 個）；KV 每次排程寫 1 次（每天 288 次，上限 1000 次），
// 另外每天多寫 4 次每日備份（archiveDaily），合計約 292 次。
import type { Env, ScheduledLike } from "./types";
import { CWA_CAP, fetchCwaRaw, fetchUsgsRaw, SourceError } from "./sources";
import { CWA_DATASETS, parseState, recordDisabled, recordFail, recordOk, SOURCE_KEYS, STATE_KEY, type SourceKey, type State } from "./state";
import { handleRequest } from "./http";

export const SLOT_MS = 5 * 60_000;

/**
 * 每日備份（2026-11-23 加）：預報卡的速判要看「視窗內每次抓取」的紀錄，卡片最長 30 天，
 * 但 state 裡每個來源只留最近 500 次（約 5 天）。所以每天第一次排程時：
 *   - 把整個 state（事件＋抓取紀錄）另存成 archive:<UTC 日期>，不設期限（一份約 100 KB，一年約 40 MB）
 *   - 每個來源當天第一次成功抓到的原始回應存成 raw:<UTC 日期>:<來源>，RAW_TTL_S 後自動刪除
 * 為什麼用 KV 不用 R2／D1：KV 已經綁好、不用另外開通；R2 要先在帳號加付款方式才能啟用（就算在免費額度內）。
 * 免費額度：KV 儲存 1 GB；原始回應每天約 3 MB × 120 天 ≈ 360 MB，快照一年約 40 MB。
 * 保留期限：卡片視窗最長 30 天、速判在視窗結束後 1 天，某一天的原始資料最晚在 31 天後就不再需要；
 * 加 30 天緩衝是 61 天，這裡取 120 天。快照是速判真正讀的資料（GET /v1/archive/<日期>.json），永久保留。
 */
export const RAW_TTL_S = 120 * 86_400;
/** KV 單一值上限 25 MiB；超過就不存原始回應（只會在極端情況發生，快照仍然會存） */
export const RAW_MAX_CHARS = 20_000_000;
export const archiveKey = (day: string) => `archive:${day}`;
export const rawKey = (day: string, key: SourceKey) => `raw:${day}:${key}`;

/** 這次排程輪到哪個來源（依排程時間，不依執行時間：重試或延遲都不會亂掉順序） */
export function slotSource(scheduledTime: number): SourceKey {
  return SOURCE_KEYS[Math.floor(scheduledTime / SLOT_MS) % SOURCE_KEYS.length];
}

/**
 * Cloudflare 的執行環境裡，把全域 fetch 存成變數再呼叫會丟出「Illegal invocation」（this 不對），
 * 所以預設值包一層箭頭函式，呼叫時仍是 globalThis.fetch(...)。
 */
const globalFetch: typeof fetch = (input, init) => fetch(input, init);

/** 抓一個來源並寫回 KV。回傳這次的結果（測試與 wrangler dev 的 log 用） */
export async function runSource(key: SourceKey, env: Env, now: number, fetchFn: typeof fetch = globalFetch): Promise<string> {
  const st = parseState(await env.EVENTS.get(STATE_KEY));
  if (env.CATALOG_END) st.catalog_end = env.CATALOG_END;
  const s = st.sources[key];
  const nowIso = new Date(now).toISOString();
  const day = nowIso.slice(0, 10);
  // 每日快照：這次寫入之前的 state（含前幾天的抓取紀錄），每天一份
  if (st.archived?.snapshot !== day) {
    await env.EVENTS.put(archiveKey(day), JSON.stringify(st));
    st.archived = { ...st.archived, snapshot: day };
  }
  let rawText: string | null = null;
  let result: string;
  try {
    if (key === "usgs") {
      const start = Date.parse(env.CATALOG_END ?? "");
      if (!Number.isFinite(start)) throw new SourceError("CATALOG_END 設定錯誤");
      const { events: got, text } = await fetchUsgsRaw(fetchFn, start, now);
      rawText = text;
      recordOk(s, got, nowIso);
      result = `USGS：${got.length} 筆`;
    } else if (!env.CWA_API_KEY) {
      recordDisabled(s, "沒有設定 CWA_API_KEY，只用 USGS（M4 以上）", nowIso);
      result = `${key}：沒有 CWA_API_KEY，略過`;
    } else {
      const { events: got, text } = await fetchCwaRaw(fetchFn, CWA_DATASETS[key], env.CWA_API_KEY);
      rawText = text;
      // CWA 永遠回傳最新 16 筆，回滿 16 筆本身不代表漏抓；只有 16 筆全都比上次成功抓取還新，
      // 中間才可能有報告來不及抓到（大地震後報告很多時）
      const prevOk = s.status.last_ok_at ? Date.parse(s.status.last_ok_at) : null;
      const oldest = Math.min(...got.map((x) => Date.parse(x.time)));
      recordOk(s, got, nowIso, got.length >= CWA_CAP && prevOk !== null && oldest > prevOk);
      result = `${key}：${got.length} 筆`;
    }
  } catch (e) {
    const msg = e instanceof SourceError ? e.message : "未預期的錯誤";
    recordFail(s, msg, nowIso);
    result = `${key}：失敗（${msg}）`;
  }
  if (rawText !== null) await archiveRaw(env, st, key, day, rawText);
  await env.EVENTS.put(STATE_KEY, JSON.stringify(st));
  return result;
}

/** 這個來源當天第一次成功抓到的原始回應存一份（失敗不影響主要流程，隔天再試） */
async function archiveRaw(env: Env, st: State, key: SourceKey, day: string, text: string): Promise<void> {
  if (st.archived?.raw?.[key] === day || text.length > RAW_MAX_CHARS) return;
  try {
    await env.EVENTS.put(rawKey(day, key), text, { expirationTtl: RAW_TTL_S });
    st.archived = { ...st.archived, raw: { ...st.archived?.raw, [key]: day } };
  } catch (e) {
    console.log(`原始回應備份失敗：${key} ${day}`, e);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return handleRequest(req, env, "worker");
  },
  async scheduled(ev: ScheduledLike, env: Env): Promise<void> {
    console.log(await runSource(slotSource(ev.scheduledTime), env, Date.now()));
  },
};
