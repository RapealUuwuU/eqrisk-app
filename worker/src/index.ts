// Cloudflare Worker：每 5 分鐘輪流抓一個地震資料來源，累積到 KV，提供 GET /v1/events.json 給 APP。
//
// 輪流抓（USGS → CWA 顯著有感 → CWA 小區域有感，每個來源 15 分鐘一次）的原因：免費方案每次只有 10 ms CPU，
// 大地震後 CWA 報告附的測站清單很長，一次解析三份回應可能超過；一次只處理一份，某個來源出問題也不會拖累其他來源。
// cron 只用 1 個（帳號最多 5 個）；KV 每次排程寫 1 次（每天 288 次，上限 1000 次）。
import type { Env, ScheduledLike } from "./types";
import { CWA_CAP, fetchCwa, fetchUsgs, SourceError } from "./sources";
import { CWA_DATASETS, parseState, recordDisabled, recordFail, recordOk, SOURCE_KEYS, STATE_KEY, type SourceKey } from "./state";
import { handleRequest } from "./http";

export const SLOT_MS = 5 * 60_000;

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
  let result: string;
  try {
    if (key === "usgs") {
      const start = Date.parse(env.CATALOG_END ?? "");
      if (!Number.isFinite(start)) throw new SourceError("CATALOG_END 設定錯誤");
      const got = await fetchUsgs(fetchFn, start, now);
      recordOk(s, got, nowIso);
      result = `USGS：${got.length} 筆`;
    } else if (!env.CWA_API_KEY) {
      recordDisabled(s, "沒有設定 CWA_API_KEY，只用 USGS（M4 以上）", nowIso);
      result = `${key}：沒有 CWA_API_KEY，略過`;
    } else {
      const got = await fetchCwa(fetchFn, CWA_DATASETS[key], env.CWA_API_KEY);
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
  await env.EVENTS.put(STATE_KEY, JSON.stringify(st));
  return result;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return handleRequest(req, env, "worker");
  },
  async scheduled(ev: ScheduledLike, env: Env): Promise<void> {
    console.log(await runSource(slotSource(ev.scheduledTime), env, Date.now()));
  },
};
