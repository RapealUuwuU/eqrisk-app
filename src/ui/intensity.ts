// 震度圖層（實驗功能）：選定地點與時間窗的震度 ≥ 3／4／5弱 機率，以及 20 縣市排行。
// 計算在手機上做（src/core/intensity/），模型檔 public/model/intensity_v0.json 隨網頁部署、離線可用，不需要 feed 伺服器。
// 每個地點的係數 A_k 和時間窗無關：算一次（約 1–3 秒，分段算不卡畫面），之後換時間窗、現在／平常只是內積。
// 縣市係數另存在裝置上（同一模型、κ、b 不必重算）。
import type { State } from "../state";
import type { Feed } from "../data/schema";
import { placeShort, timeLabel } from "../state";
import { esc, pct, ratioText } from "../format";
import { inGrid } from "../core/hazard";
import { assessIntensity, siteFractionsAsync } from "../core/intensity/hazard";
import { LABELS } from "../core/intensity/cwaScale";
import { validateIntensityModel, vs30At, type IntensityModel } from "../core/intensity/model";

export const INTENSITY_MODEL_URL = `${import.meta.env.BASE_URL}model/intensity_v0.json`;
const SHOW = [3, 4, 5];               // 卡片列出的門檻：3 級、4 級、5 弱
const RANK_CODE = 4;                  // 縣市排行依「4 級以上」排序
const STORE_KEY = "eqrisk.intensity.counties.v1";

type Status = "idle" | "loading" | "ready" | "error";
export const iv = {
  status: "idle" as Status,
  error: "",
  model: null as IntensityModel | null,
  point: new Map<string, number[][]>(),
  counties: null as (number[][] | null)[] | null,
  countiesKey: "",
  busy: false,
  /** 最近一次在這台裝置上算一個地點花的時間（毫秒）；縣市全部算完的累計時間 */
  pointMs: null as number | null,
  countiesMs: 0,
  countiesFromStore: false,
};

const modelKey = (m: IntensityModel, f: Feed) => [m.issue_of_snapshot, f.params.kappa, f.params.b, f.params.m_ref].join("|");
const pointKey = (m: IntensityModel, f: Feed, lat: number, lon: number) => `${modelKey(m, f)}|${lat.toFixed(4)}|${lon.toFixed(4)}`;

// 縣市係數：等主執行緒有空再算（每格約 10–20ms、分段讓出），避免佔住首屏 CPU；行為不變、只是延後
const ric: (cb: () => void) => void = (cb) => {
  const w = globalThis as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (typeof w.requestIdleCallback === "function") w.requestIdleCallback(cb, { timeout: 3000 });
  else setTimeout(cb, 1500);
};
let countiesScheduledKey = "";

// ---------- 裝置上的縣市係數（Float32 → base64） ----------

function saveCounties(key: string, arr: number[][][]) {
  try {
    const flat = new Float32Array(arr.flat(2));
    let bin = "";
    const bytes = new Uint8Array(flat.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    localStorage.setItem(STORE_KEY, JSON.stringify({ key, shape: [arr.length, arr[0].length, arr[0][0].length], data: btoa(bin) }));
  } catch {
    /* 空間不足或私密模式：下次再算 */
  }
}

function loadCounties(key: string): number[][][] | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { key: string; shape: [number, number, number]; data: string };
    if (o.key !== key) return null;
    const bin = atob(o.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const flat = new Float32Array(bytes.buffer);
    const [a, b, c] = o.shape;
    if (flat.length !== a * b * c) return null;
    return Array.from({ length: a }, (_, i) => Array.from({ length: b }, (_, j) => Array.from(flat.subarray((i * b + j) * c, (i * b + j + 1) * c))));
  } catch {
    return null;
  }
}

// ---------- 計算 ----------

async function loadModel(f: Feed): Promise<IntensityModel> {
  if (iv.model) return iv.model;
  iv.status = "loading";
  const res = await fetch(INTENSITY_MODEL_URL);
  if (!res.ok) throw new Error(`震度模型檔下載失敗（${res.status}）`);
  iv.model = validateIntensityModel(await res.json(), f.cells);
  iv.status = "ready";
  return iv.model;
}

const fractions = (m: IntensityModel, f: Feed, lat: number, lon: number) =>
  siteFractionsAsync(m, f.cells, f.grid.deg, f.params.b, f.params.m_ref, f.params.kappa, lat, lon, vs30At(m, lat, lon));

/** 首頁畫完之後呼叫：需要時下載模型、算選定地點，再算縣市；每算完一段就呼叫 update() 只換這兩張卡。 */
export async function ensureIntensity(s: State, update: () => void): Promise<void> {
  if (iv.busy) return;
  const f = s.feed;
  if (!inGrid(f, s.place.lat, s.place.lon)) return;
  iv.busy = true;
  try {
    const m = await loadModel(f);
    // 1. 選定地點（使用者在等的那個）
    for (;;) {
      const { lat, lon } = s.place;
      const key = pointKey(m, s.feed, lat, lon);
      if (iv.point.has(key) || !inGrid(s.feed, lat, lon)) break;
      const t0 = performance.now();
      const A = await fractions(m, s.feed, lat, lon);
      iv.pointMs = performance.now() - t0;
      if (iv.point.size > 32) iv.point.clear();
      iv.point.set(key, A);
      update();
    }
    // 2. 縣市：排到 idle 再算（不卡首屏）；每格讓出主執行緒
    scheduleCounties(s, update);
  } catch (e) {
    iv.status = "error";
    iv.error = e instanceof Error ? e.message : String(e);
    update();
  } finally {
    iv.busy = false;
  }
  // 計算期間使用者換了地點：再跑一次
  if (iv.model && iv.status !== "error" && !iv.point.has(pointKey(iv.model, s.feed, s.place.lat, s.place.lon)) && inGrid(s.feed, s.place.lat, s.place.lon))
    void ensureIntensity(s, update);
}

/** 縣市係數：idle 時排入；同一模型＋參數只排一次（換 feed 會有新 key，會重排）
 *  匯出供測試；行為不變 */
export function scheduleCounties(s: State, update: () => void): void {
  const m = iv.model;
  if (!m) return;
  const key = modelKey(m, s.feed);
  if (countiesScheduledKey === key) return;
  countiesScheduledKey = key;
  ric(() => {
    void runCounties(s, update).catch((e: unknown) => {
      iv.status = "error";
      iv.error = e instanceof Error ? e.message : String(e);
      update();
    });
  });
}

/** 匯出供測試；行為不變 */
export async function runCounties(s: State, update: () => void): Promise<void> {
  const m = iv.model;
  if (!m) return;
  const key = modelKey(m, s.feed);
  if (iv.countiesKey !== key) {
    // 先看裝置上有沒有存過（同一模型、κ、b 不必重算）
    iv.countiesKey = key;
    const stored = loadCounties(key);
    iv.counties = stored ?? m.counties.map(() => null);
    iv.countiesFromStore = !!stored;
    iv.countiesMs = 0;
    update();
  }
  if (iv.counties && iv.counties.some((x) => x === null)) {
    for (let i = 0; i < m.counties.length; i++) {
      if (iv.counties[i] || iv.countiesKey !== modelKey(m, s.feed)) continue;
      const c = m.counties[i];
      const t0 = performance.now();
      iv.counties[i] = await fractions(m, s.feed, c.lat, c.lon);
      iv.countiesMs += performance.now() - t0;
      update();
    }
    if (iv.counties.every((x) => x !== null)) saveCounties(key, iv.counties as number[][][]);
  }
}

// ---------- 畫面 ----------

const TAG = `<span class="exp-tag">實驗功能</span>`;

const lvlText = (code: number) => `${LABELS[code]}以上`;

function caveats(): string {
  return `
    <details class="rk-more" data-fold="intensity-caveat"><summary>這個數字怎麼來、有什麼限制</summary>
      <div class="fold-body">
        <p><b>不是氣象署的震度預報，以氣象署發布為準。</b>這是把上面的地震機率，用地動預估式（Phung 2020、Liu & Tsai 2005）換算成「你這裡的搖晃達到某個震度」的機率，計算在手機上做。</p>
        <p>驗證：2024-04-03 花蓮地震 145 個測站，預測震度完全猜中 62%、差一級以內 98%。2024–2026 各縣市測站的實際次數，3 級、5 弱大致對得上。</p>
        <p><b>已知偏差：</b>① 中部（苗栗、臺中、彰化、南投、新竹縣）的「平常」機率偏高，因為長期背景包含 1999 集集地震後的活躍期，比近 6 年實際多 5–11 倍；② 中小規模地震造成的 4 級約低估 30%；③ 深度超過 50 公里的地震沒有算進來（台北、宜蘭影響較大）。</p>
        <p>所以絕對數字請當參考，看「和平常比的倍數」與縣市之間的相對高低比較可靠。</p>
        <a class="link" href="#/info">資料限制與完整說明 →</a>
      </div>
    </details>`;
}

/** 選定地點的震度卡（放在主卡片下方） */
export function intensityCard(s: State): string {
  const f = s.feed;
  if (!inGrid(f, s.place.lat, s.place.lon)) return "";
  const head = `<div class="rk-head"><b>這裡會搖多大？震度機率</b>${TAG}</div>`;
  const cap = `<p class="rk-cap">${esc(placeShort(s.place))}，${timeLabel(s.cond.T)}內，搖晃至少達到這個震度的機率（任何規模、任何地點的地震都算）</p>`;
  if (iv.status === "error") return `<section class="card intensity" id="intensity-card">${head}<p class="rk-flat">震度圖層暫時無法使用：${esc(iv.error)}</p></section>`;
  const A = iv.model ? iv.point.get(pointKey(iv.model, f, s.place.lat, s.place.lon)) : undefined;
  if (!iv.model || !A)
    return `<section class="card intensity" id="intensity-card">${head}${cap}<p class="rk-flat busy">計算中…（在手機上算，約需幾秒）</p></section>`;
  const codes = iv.model.settings.codes;
  const r = assessIntensity(f, A, codes, s.cond.T);
  const rows = SHOW.map((code) => {
    const k = codes.indexOf(code);
    const now = r.now[k], usual = r.usual[k];
    return `<tr><th scope="row">${lvlText(code)}</th><td><b>${pct(now)}</b></td><td>${pct(usual)}</td><td>${usual > 0 ? ratioText(now / usual) : "—"}</td></tr>`;
  });
  return `
  <section class="card intensity" id="intensity-card">${head}${cap}
    <table class="tbl itab"><thead><tr><th scope="col">震度</th><th scope="col">現在</th><th scope="col">平常</th><th scope="col">和平常比</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table>
    ${iv.pointMs !== null ? `<p class="rk-foot">在這台裝置上計算 ${(iv.pointMs / 1000).toFixed(1)} 秒</p>` : ""}
    ${caveats()}
  </section>`;
}

/** 20 縣市排行：依「4 級以上」的現在機率排序；列法參考氣象署地震報告的縣市震度表 */
export function intensityRankCard(s: State): string {
  const f = s.feed;
  const head = `<div class="rk-head"><b>全台縣市：${timeLabel(s.cond.T)}內震度 ${LABELS[RANK_CODE]}以上的機率</b>${TAG}</div>`;
  const m = iv.model;
  if (!m || !iv.counties) return `<section class="card rank intensity" id="intensity-rank">${head}<p class="rk-flat busy">等選定地點算完後開始計算…</p></section>`;
  const codes = m.settings.codes;
  const done = iv.counties.filter((x) => x).length;
  const rows = m.counties
    .map((c, i) => ({ c, A: iv.counties![i] }))
    .filter((x): x is { c: IntensityModel["counties"][number]; A: number[][] } => !!x.A)
    .map(({ c, A }) => ({ c, r: assessIntensity(f, A, codes, s.cond.T) }))
    .sort((a, b) => b.r.now[codes.indexOf(RANK_CODE)] - a.r.now[codes.indexOf(RANK_CODE)]);
  const k3 = codes.indexOf(3), k4 = codes.indexOf(4), k5 = codes.indexOf(5);
  const body = rows.map(({ c, r }) => `<tr><th scope="row">${esc(c.name)}</th><td><b>${pct(r.now[k4])}</b></td><td>${pct(r.now[k3])}</td><td>${pct(r.now[k5])}</td><td>${r.usual[k4] > 0 ? ratioText(r.now[k4] / r.usual[k4]) : "—"}</td></tr>`);
  const progress = done < m.counties.length ? `<p class="rk-flat busy">計算中 ${done}/${m.counties.length}（第一次需要一點時間，之後會記在這台裝置上）</p>` : "";
  return `
  <section class="card rank intensity" id="intensity-rank">${head}
    <p class="rk-cap">各縣市代表點，現在的機率（依 4 級以上排序）；「和平常比」是 4 級以上的倍數</p>
    ${progress}
    ${rows.length ? `<table class="tbl itab"><thead><tr><th scope="col">縣市</th><th scope="col">4 級以上</th><th scope="col">3 級以上</th><th scope="col">5 弱以上</th><th scope="col">和平常比</th></tr></thead><tbody>${body.join("")}</tbody></table>` : ""}
    <p class="rk-foot">統計機率，不是震度預報。中部的絕對機率已知偏高，請看相對高低。${done === m.counties.length
      ? iv.countiesFromStore ? "（縣市係數已記在這台裝置上）" : `（這台裝置計算 ${(iv.countiesMs / 1000).toFixed(0)} 秒，已記住）`
      : ""}</p>
  </section>`;
}
