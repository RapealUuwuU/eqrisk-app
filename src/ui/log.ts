// 驗證紀錄頁（#/log，P1）：像系統 log 一樣一行一則地震，回頭看它發生前模型說了什麼。
// 使用者 2026-11-24：「最想要事後自動對答案」「像看起來很屌的系統 log」「搜尋過去的地震驗證」。
//
// 誠實原則（和整個專題同一把尺）：
// - 每一行都同時給「亂猜對照」：同一地點、隨機時間，倍數一樣高的比例。只看命中率會被「本來就常偏高」騙。
// - 2015 年前是訓練期（模型參數看過這段），標出來，摘要預設只算考試期。
// - 這是事後重算，不是當時真的發布的數字；正式目錄之後的報告標「暫時資料」。
import type { VerifyLog, LogRow, CurvePoint } from "../data/verifylog";
import { verdictRatio } from "../data/verifylog";
import { esc } from "../format";

export type LogView =
  | { status: "idle" | "loading" }
  | { status: "ok"; log: VerifyLog }
  | { status: "error"; error: string };

export interface LogFilter {
  q: string;
  minM: number;
  period: "test" | "train" | "all";
  kind: "all" | "main" | "after";
  result: "all" | "hit" | "miss";
  year: string;
  limit: number;
}

export const defaultLogFilter = (): LogFilter => ({ q: "", minM: 5, period: "all", kind: "all", result: "all", year: "", limit: 100 });

/** 這一則有沒有歷史回放（M6 以上）：回傳可以點的時間點 */
export type ReplayLookup = (r: LogRow) => { id: string; label: string }[] | null;

export interface LogDetail {
  id: number;
  curve?: CurvePoint[] | null;
  loading?: boolean;
  error?: string;
}

const PAGE = 100;

export function filterRows(log: VerifyLog, f: LogFilter): LogRow[] {
  const q = f.q.trim().toLowerCase();
  const hit = log.rule.hit_ratio;
  return log.rows.filter((r) => {
    if (r.ml < f.minM) return false;
    if (f.period === "test" && r.train) return false;
    if (f.period === "train" && !r.train) return false;
    if (f.kind === "main" && r.parent !== null) return false;
    if (f.kind === "after" && r.parent === null) return false;
    if (f.year && !r.t.startsWith(f.year)) return false;
    if (f.result !== "all") {
      const v = verdictRatio(r);
      if (r.outside || v === null) return false;
      if (f.result === "hit" ? v < hit : v >= hit) return false;
    }
    if (q) {
      const hay = `${twDate(r.t)} ${r.place ?? ""} ${r.no ?? ""} m${r.ml.toFixed(1)}`.toLowerCase();
      if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export interface LogStats {
  n: number;
  scored: number;
  hit: number;
  ctrl: number;
  nCtrl: number;
}

/** 摘要：可計分的列（範圍內、有倍數）中，提前偏高的比例；對照組同一批列的隨機時間 */
export function logStats(rows: LogRow[], hitRatio: number): LogStats {
  let scored = 0, hit = 0, nCtrl = 0, ctrl = 0;
  for (const r of rows) {
    const v = verdictRatio(r);
    if (r.outside || v === null) continue;
    scored++;
    if (v >= hitRatio) hit++;
    if (r.rc !== null) {
      nCtrl++;
      if (r.rc >= hitRatio) ctrl++;
    }
  }
  return { n: rows.length, scored, hit: scored ? hit / scored : 0, ctrl: nCtrl ? ctrl / nCtrl : 0, nCtrl };
}

export function renderLog(view: LogView, f: LogFilter, detail: LogDetail | null, replays?: ReplayLookup): string {
  const intro = `
  <div class="card logintro">
    <h2>事後對答案</h2>
    <p>每一則氣象署地震報告，回頭看它發生<b>之前</b>，模型對震央周圍 50 公里、3 天內說的是幾倍。≥ 1.5 倍算「提前偏高」。</p>
    <ul class="notes plain">
      <li><b>一定要和亂猜比。</b>「亂猜對照」是同一個地點、隨機挑一個時間，倍數也 ≥ 1.5 的比例。提前偏高的比例要明顯高過它，才算模型真的有看出東西。</li>
      <li><b>主震看 1 小時前；餘震看 10 分鐘前</b>（主震剛發生後模型有沒有跟上）。餘震幾乎一定「中」，所以分開統計。</li>
      <li><b>不是當時真的發布的數字。</b>用事後整理的目錄、同一套 v1.2 參數重算，只用每個時間點之前的資料。2015 年以前是<b>訓練期</b>（參數看過這段資料），2015 年以後才是真正的考試。</li>
    </ul>
  </div>`;
  if (view.status === "error")
    return `${intro}<div class="card errcard" role="alert"><b>對答案紀錄載入失敗</b><p>${esc(view.error)}</p><button type="button" class="btn" data-act="log-retry">再試一次</button></div>`;
  if (view.status !== "ok")
    return `${intro}<div class="card logload" role="status" aria-live="polite"><span class="load-dots"></span><span>正在載入對答案紀錄（約 1–2 MB，視網路速度而定，通常幾秒鐘）…</span></div>`;
  const log = view.log;
  const years = [...new Set(log.rows.map((r) => r.t.slice(0, 4)))].sort().reverse();
  const sel = <T extends string | number>(key: string, cur: T, opts: [T, string][]) =>
    `<select data-logf="${key}" aria-label="${key}">${opts.map(([v, t]) => `<option value="${v}"${v === cur ? " selected" : ""}>${t}</option>`).join("")}</select>`;
  return `${intro}
  <div class="card logfilters">
    <input type="search" id="log-q" data-logf="q" value="${esc(f.q)}" placeholder="搜尋：地點、日期（2024-04-03）、編號" autocomplete="off">
    <div class="logsel">
      ${sel("minM", f.minM, [[3, "M3 以上"], [4, "M4 以上"], [5, "M5 以上"], [6, "M6 以上"], [7, "M7 以上"]])}
      ${sel("period", f.period, [["all", "全部期間"], ["test", "考試期 2015–"], ["train", "訓練期 –2014"]])}
      ${sel("kind", f.kind, [["all", "主震＋餘震"], ["main", "只看主震"], ["after", "只看餘震"]])}
      ${sel("result", f.result, [["all", "全部結果"], ["hit", "提前偏高"], ["miss", "沒看出來"]])}
      ${sel("year", f.year, [["", "全部年份"], ...years.map((y): [string, string] => [y, `${y} 年`])])}
    </div>
  </div>
  <div id="log-list">${renderLogList(log, f, detail, replays)}</div>
  ${log.liveCount ? `<p class="muted small">有 ${log.liveCount} 則是匯出紀錄最後一筆（${esc(twDate(log.liveSince ?? log.generated_at))}）之後的新地震，由手機用首頁同一份資料現算（標「手機現算」）：校準倍率用模型檔的固定值，沒有亂猜對照，也沒有時間曲線。</p>` : `<p class="muted small">新地震會在首頁資料更新後自動加進來（手機現算）。</p>`}
  <p class="muted small">資料：中央氣象署有感地震報告（含小區域有感）＋正式地震目錄（到 ${esc(twDate(log.catalog_end))}，之後是暫時資料）。模型 ${esc(log.model_version ?? "")}，κ = ${log.rule.kappa}。產生時間 ${esc(twDate(log.generated_at))}。</p>`;
}

export function renderLogList(log: VerifyLog, f: LogFilter, detail: LogDetail | null, replays?: ReplayLookup): string {
  const rows = filterRows(log, f);
  const hr = log.rule.hit_ratio;
  const main = rows.filter((r) => r.parent === null), after = rows.filter((r) => r.parent !== null);
  const sm = logStats(main, hr), sa = logStats(after, hr);
  const pct = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
  const statLine = (label: string, s: LogStats) =>
    s.scored
      ? `<div class="lstat"><span>${label}</span><b>${pct(s.hit)}</b><small>提前偏高（${s.scored.toLocaleString("zh-TW")} 則）</small><b class="ctrl">${pct(s.ctrl)}</b><small>亂猜對照</small><em>${verdictWord(s)}</em></div>`
      : "";
  const summary = `
  <div class="card logsum" aria-live="polite">
    <p class="muted small">符合條件 ${rows.length.toLocaleString("zh-TW")} 則${f.period !== "test" && rows.some((r) => r.train) ? "（含訓練期）" : ""}</p>
    ${statLine("主震", sm)}${statLine("餘震", sa)}
  </div>`;
  const shown = rows.slice(0, f.limit);
  const lines = shown.map((r) => logLine(log, r, detail?.id === r.id ? detail : null, replays)).join("");
  const more = rows.length > shown.length
    ? `<button type="button" class="btn" data-act="log-more">再顯示 ${Math.min(PAGE, rows.length - shown.length)} 則（還有 ${(rows.length - shown.length).toLocaleString("zh-TW")} 則）</button>`
    : "";
  return `${summary}<ol class="loglines">${lines || `<li class="muted">沒有符合條件的地震。</li>`}</ol>${more}`;
}

function verdictWord(s: LogStats): string {
  if (s.scored < 20) return "樣本太少";
  const d = s.hit - s.ctrl;
  if (d > 0.1) return "比亂猜好";
  if (d > -0.05) return "和亂猜差不多";
  return "比亂猜差";
}

function tag(r: LogRow, hr: number): { cls: string; text: string } {
  const v = verdictRatio(r);
  if (r.outside) return { cls: "out", text: "範圍外" };
  if (v === null) return { cls: "na", text: "—" };
  if (v >= 10) return { cls: "hit3", text: "遠高於" };
  if (v >= 3) return { cls: "hit2", text: "高不少" };
  if (v >= hr) return { cls: "hit1", text: "提前偏高" };
  return { cls: "miss", text: "沒看出來" };
}

function logLine(log: VerifyLog, r: LogRow, d: LogDetail | null, replays?: ReplayLookup): string {
  const t = tag(r, log.rule.hit_ratio);
  const x = (v: number | null) => (v === null ? "—" : `${fmtX(v)}×`);
  const flags = [r.train ? `<i class="lf tr">訓練期</i>` : "", r.parent !== null ? `<i class="lf af">餘震</i>` : "",
    r.provisional ? `<i class="lf pv">暫時資料</i>` : "", r.live ? `<i class="lf lv">手機現算</i>` : ""].join("");
  const open = d !== null;
  return `<li class="ll ${t.cls}${open ? " open" : ""}">
    <button type="button" class="llbtn" data-act="log-open" data-id="${r.id}" aria-expanded="${open}">
      <span class="lt">${esc(twDate(r.t))}</span>
      <span class="lm">M${r.ml.toFixed(1)}</span>
      <span class="lp">${esc(r.place ?? coord(r))}${r.int ? `・震度 ${esc(r.int)}` : ""}</span>
      <span class="lr">7天 ${x(r.r7d)} · 1天 ${x(r.r1d)} · ${r.parent !== null ? `10分 ${x(r.r10m)}` : `1時 ${x(r.r1h)}`}</span>
      <span class="lv">${t.text}</span>${flags}
    </button>
    ${open ? logDetail(log, r, d!, replays?.(r) ?? null) : ""}
  </li>`;
}

function logDetail(log: VerifyLog, r: LogRow, d: LogDetail, replay: { id: string; label: string }[] | null): string {
  const pp = (p: number | null) => (p === null ? "—" : p >= 0.01 ? `${(p * 100).toFixed(1)}%` : `${(p * 100).toFixed(2)}%`);
  const parent = r.parent !== null ? log.byId.get(r.parent) : undefined;
  const rows: [string, string][] = [
    ["發震時間", twDate(r.t)],
    ["位置", `${r.place ?? ""}（${coord(r)}）${r.dep !== null ? `，深度 ${r.dep} 公里` : ""}`],
    ["氣象署編號", r.no ?? "—"],
    ["倍數（7 天前／1 天前／1 小時前／10 分鐘前）", [r.r7d, r.r1d, r.r1h, r.r10m].map((v) => (v === null ? "—" : `${fmtX(v)} 倍`)).join("／")],
    [`1 小時前算的「3 天內、M${r.ml.toFixed(1)} 以上」機率`, `${pp(r.p1h)}（平常 ${pp(r.pbg1h)}）`],
    ["10 分鐘前的同一個機率", pp(r.p10m)],
    ["1 小時前，長期背景占模型的比例", r.bg1h === null ? "—" : `${Math.round(r.bg1h * 100)}%（其餘來自近期地震）`],
    ["亂猜對照（同地點、隨機時間的倍數）", r.rc === null ? "—" : `${fmtX(r.rc)} 倍`],
  ];
  if (parent) rows.push(["主震", `${twDate(parent.t)} M${parent.ml.toFixed(1)} ${parent.place ?? ""}`]);
  const chart = r.live
    ? `<p class="muted small">手機現算的新地震沒有時間曲線（要重新匯出才有）。</p>`
    : !r.hasCurve
    ? `<p class="muted small">M5 以上才有時間曲線。</p>`
    : d.loading ? `<p class="muted small">正在載入時間曲線…</p>`
    : d.error ? `<p class="muted small">時間曲線載入失敗：${esc(d.error)}</p>`
    : d.curve ? curveSvg(d.curve, log.rule.hit_ratio) : "";
  return `<div class="lldetail">
    <dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
    ${chart}
    <div class="llacts">
      ${replay?.length ? replay.map((x) => `<button type="button" class="btn sm" data-history="${esc(x.id)}">回放：${esc(x.label)}</button>`).join("") : ""}
      <button type="button" class="btn sm" data-act="log-goto" data-id="${r.id}">看這個地點現在的風險</button>
    </div>
  </div>`;
}

/** 倍數隨時間：橫軸是「離發震幾小時」（對稱對數刻度），縱軸是倍數（對數），紅線是地震發生的時間 */
export function curveSvg(pts: CurvePoint[], hit: number): string {
  const W = 320, H = 170, L = 34, R = 20, T = 10, B = 28;
  const sx = (h: number) => Math.sign(h) * Math.log10(1 + Math.abs(h));
  const xs = pts.map((p) => sx(p[0]));
  const x0 = Math.min(...xs, sx(-720)), x1 = Math.max(...xs, sx(168));
  const vals = pts.map((p) => p[1]).filter((v): v is number => v !== null && v > 0);
  const y0 = Math.min(-1, Math.floor(Math.log10(Math.min(...vals, 0.5)))), y1 = Math.max(1, Math.ceil(Math.log10(Math.max(...vals, 2))));
  const X = (h: number) => L + ((sx(h) - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v: number) => T + (1 - (Math.log10(v) - y0) / (y1 - y0)) * (H - T - B);
  const path = (seg: CurvePoint[]) => seg.filter((p) => p[1] !== null && p[1] > 0).map((p, i) => `${i ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]!).toFixed(1)}`).join("");
  const before = pts.filter((p) => p[0] < 0), after = pts.filter((p) => p[0] > 0);
  const yt: string[] = [];
  for (let e = y0; e <= y1; e++) yt.push(`<text x="${L - 4}" y="${Y(10 ** e) + 3}" text-anchor="end">${10 ** e >= 1 ? 10 ** e : (10 ** e).toFixed(Math.abs(e))}</text><line class="g" x1="${L}" x2="${W - R}" y1="${Y(10 ** e)}" y2="${Y(10 ** e)}"/>`);
  const xt = [[-720, "30天前"], [-24, "1天前"], [-1, "1時"], [24, "1天後"], [168, "7天後"]] as const;
  return `<figure class="lcurve">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="震央附近倍數隨時間變化：${esc(pts.map((p) => `${p[0]} 小時 ${p[1] === null ? "—" : fmtX(p[1])} 倍`).join("、"))}">
      ${yt.join("")}
      <line class="hitl" x1="${L}" x2="${W - R}" y1="${Y(hit)}" y2="${Y(hit)}"/><text class="hitt" x="${W - R}" y="${Y(hit) - 3}" text-anchor="end">${hit} 倍</text>
      <line class="eq" x1="${X(0)}" x2="${X(0)}" y1="${T}" y2="${H - B}"/><text class="eqt" x="${X(0) + 3}" y="${T + 9}">地震</text>
      <path class="cb" d="${path(before)}"/><path class="ca" d="${path(after)}"/>
      ${pts.filter((p) => p[1] !== null && p[1] > 0).map((p) => `<circle class="${p[0] < 0 ? "cb" : "ca"}" cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]!).toFixed(1)}" r="2.4"/>`).join("")}
      ${xt.map(([h, t]) => `<text x="${X(h)}" y="${H - 8}" text-anchor="middle">${t}</text>`).join("")}
    </svg>
    <figcaption>震央周圍 50 公里、3 天內的倍數（對數刻度）。紅線左邊是地震前，右邊是地震後。</figcaption>
  </figure>`;
}

function fmtX(x: number): string {
  return x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2);
}

function coord(r: LogRow): string {
  return `${r.lat.toFixed(2)}°N ${r.lon.toFixed(2)}°E`;
}

/** 台灣時間 YYYY-MM-DD HH:MM */
export function twDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}
