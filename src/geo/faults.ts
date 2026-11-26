// 活動斷層圖層的資料（public/faults/faults.json，由 scripts/build-faults.mjs 產生；說明見 docs/FAULTS.md）。
// 這裡只負責「讀檔、解碼、組出點開的說明文字」，不碰 Leaflet，方便測試。
import { esc } from "../format";

/** 有出處的補充數字（最大規模、發生機率）；沒有就是 null，畫面顯示「待查」 */
export interface SourcedValue {
  value: string;
  source: string;
}

export interface Fault {
  name: string;
  /** 線圖的分類：1＝第一類、2＝第二類 */
  cls: 1 | 2;
  /** 對到的文字表標題（分支斷層會借用主斷層的說明） */
  text_name: string | null;
  /** 文字表（2010）的分類原文，可能和線圖不同 */
  old_cls: string | null;
  region: string | null;
  counties: string | null;
  extent: string | null;
  geology: string | null;
  year: number | null;
  updated: string | null;
  /** 對應的 TEM 2020 孕震構造（docs/FAULTS.md §8）；沒有依據就是 null */
  tem: { no: number; name: string; via: string | null; basis: string } | null;
  /** 整條構造一次破裂時的規模（TEM 2020） */
  max_mag: SourcedValue | null;
  /** 平均多久發生一次（TEM PSHA2025 表 2 的再現週期） */
  ri: SourcedValue | null;
  /** 未來 50 年發生這種地震的機率（TEM 2020） */
  prob: SourcedValue | null;
  /** 考慮上次發生時間的 50 年機率（BPT，TEM PSHA2025 表 4）；表上沒有就是 null */
  bpt: SourcedValue | null;
}

export interface FaultLine {
  /** faults 的索引 */
  f: number;
  /** 1＝推測或隱伏，0＝觀察得到 */
  o: 0 | 1;
  /** [起點經度, 起點緯度, Δ經, Δ緯, …]，單位 1/scale 度 */
  c: number[];
}

export interface FaultData {
  v: number;
  meta: { lines_source: string; text_source: string; license: string; built: string; scale: number };
  faults: Fault[];
  lines: FaultLine[];
}

export const FAULTS_URL = `${import.meta.env.BASE_URL}faults/faults.json`;

/** 差分整數 → [緯度, 經度] 陣列（Leaflet 的順序） */
export function decodeLine(c: number[], scale: number): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, y = 0;
  for (let i = 0; i + 1 < c.length; i += 2) {
    x += c[i];
    y += c[i + 1];
    out.push([y / scale, x / scale]);
  }
  return out;
}

let pending: Promise<FaultData> | null = null;

/** 約 50 KB，使用者打開圖層才下載；看過後由 service worker 的執行期快取留著 */
export function loadFaults(url = FAULTS_URL): Promise<FaultData> {
  if (!pending) {
    pending = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<FaultData>;
    });
    pending.catch(() => (pending = null)); // 失敗（例如離線）：下次再試
  }
  return pending;
}

export const PENDING_TEXT = "待查（使用者查證中）";
export const CLASS_NAME = { 1: "第一類活動斷層", 2: "第二類活動斷層" } as const;

/** 地質特性只放第一句當摘要，全文收在「展開」裡 */
export function summary(text: string, max = 60): { head: string; rest: string } {
  const cut = text.indexOf("。");
  const end = cut >= 0 && cut < max ? cut + 1 : Math.min(max, text.length);
  const head = text.slice(0, end), rest = text.slice(end);
  return { head: rest && !head.endsWith("。") ? `${head}…` : head, rest };
}

const row = (label: string, html: string) => `<tr><th>${label}</th><td>${html}</td></tr>`;
const sourced = (v: SourcedValue | null) => (v ? `${esc(v.value)}<small>（${esc(v.source)}）</small>` : `<span class="fp-pending">${PENDING_TEXT}</span>`);

/** 點一條斷層線時，底部面板的內容（HTML；所有資料文字都經過 esc） */
export function faultSheetHtml(f: Fault, observed: boolean): string {
  const cls = CLASS_NAME[f.cls];
  const geo = f.geology ? summary(f.geology) : null;
  const norm = (s: string) => s.replace(/[\s\-－‐–—]/g, "");
  const branch = f.text_name && norm(f.text_name) !== norm(f.name) ? `<p class="fp-note">文字表沒有這一條，以下說明借用「${esc(f.text_name)}」。</p>` : "";
  const old = f.old_cls && !f.old_cls.startsWith(cls.slice(0, 3)) ? `<br><small>${f.year ?? ""} 年文字表的分類：${esc(f.old_cls)}</small>` : "";
  const via = f.tem?.via ? `<br><small>${esc(f.tem.via)}</small>` : "";
  const yearText = f.year ? `${f.year} 年度表${f.updated ? `（更新日期 ${esc(f.updated)}）` : ""}` : "—";
  return `<div class="sheet-head"><h2 id="fault-sheet-title">${esc(f.name)}</h2><button class="x" type="button" data-fault-close aria-label="關閉">✕</button></div>
<div class="fault-pop">
  <p class="fp-sub">這一段：${observed ? "地表觀察得到" : "推測或隱伏（虛線）"}</p>
  ${branch}
  <table class="fp-tbl">
    ${row("舊分類", `${cls}${old}<br><small>地調所 2025 年 10 月起不再分第一類／第二類；分類只反映定年資料多寡，不代表危險高低。</small>`)}
    ${row("通過縣市", f.counties ? `${esc(f.counties)}<br><small>（${f.year ?? "當時"} 年的縣市名稱）</small>` : "—")}
    ${row("範圍", f.extent ? esc(f.extent) : "—")}
    ${row("地質特性", geo ? `${esc(geo.head)}${geo.rest ? `<details><summary>全文</summary>${esc(geo.rest)}</details>` : ""}` : "—")}
    ${row("最大規模", `${sourced(f.max_mag)}${f.max_mag ? `<br><small>整條構造一次破裂時的規模（依破裂面積推估）</small>${via}` : ""}`)}
    ${row("平均幾年一次", f.ri ? `${sourced(f.ri)}<br><small>平均值；實際間隔可長可短</small>` : sourced(null))}
    ${row("發生機率", `${sourced(f.prob)}${f.prob ? `<br><small>以平均再現週期換算、假設隨機發生（不考慮上次發生多久了）${f.tem?.via ? "；以整條構造計算" : ""}</small>` : ""}${f.bpt ? `<br>考慮上次發生時間（BPT）：${sourced(f.bpt)}` : ""}${f.prob ? `<br><small class="fp-longterm">長期地質機率（數十年尺度），不是短期地震預報</small>` : ""}`)}
    ${row("資料年度", yearText)}
  </table>
  ${/\?/.test(`${f.extent}${f.geology}`) ? `<p class="fp-note">文字裡的「?」是原始資料就有的缺字。</p>` : ""}
  <p class="fp-src">斷層線：經濟部地質調查及礦業管理中心「臺灣活動斷層分布圖」，<a href="https://data.gov.tw/dataset/5976" target="_blank" rel="noopener">政府資料開放平臺</a>，政府資料開放授權條款－第1版（另見 <a href="https://fault.gsmma.gov.tw/" target="_blank" rel="noopener">活動斷層觀測網</a>）。<br>
  文字：財團法人住宅地震保險基金「台灣地區活動斷層表」，<a href="https://data.gov.tw/dataset/11445" target="_blank" rel="noopener">政府資料開放平臺</a>，政府資料開放授權條款－第1版。</p>
  ${f.max_mag ? `<p class="fp-src">規模、再現週期與機率：臺灣地震模型 TEM PSHA2025（Gao et al. 2026，<a href="https://doi.org/10.1016/j.enggeo.2026.108903" target="_blank" rel="noopener">Engineering Geology 371:108903</a>），是學術模型的估計。</p>` : ""}
  <p class="fp-src">海域另有 54 條孕震構造（Chen &amp; Shyu 2026，<a href="https://doi.org/10.1785/0120250009" target="_blank" rel="noopener">BSSA 116:26–51</a>），不在本圖層。</p>
  <p class="fp-warn">斷層線只是參考：沒畫線的地方也可能發生地震，這不是地震預報。</p>
</div>`;
}
