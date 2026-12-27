// 貢獻因子卡（P2，2026-11-24 使用者：「哪幾個地震或其他前兆造成現在偏高，各占幾 %，可以用圖表；前兆我不想放棄」）
//
// 倍數＝現在 ÷ 平常。「現在」＝長期背景＋每個近期地震的影響，可以逐項拆開（src/core/etas.ts contributions），
// 所以倍數也能寫成「背景 x 倍＋某地震 y 倍＋…」，加起來就是首頁那個數字。
// 前兆（地磁、b 值、電離層…）都經過事先登錄的檢定，目前沒有一項有證據，所以在模型裡是 0：照實列出來，
// 連到展示站的成績單，不為了好看而放進模型（那樣做會讓數字變不準）。
import type { State } from "../state";
import { contributions } from "../core/etas";
import { pointWeights } from "../core/hazard";
import { lastHazard } from "../data/feed";
import { coordText, epicenterText, loadedTowns } from "../geo/towns";
import { esc, twFull } from "../format";

const TOP = 5;
const SHOWCASE = "https://eq-showcase.i-can-predict-quakes.workers.dev/";

/** 前兆檢定的狀態（來源：破專題 docs/reports/precursor_registry.md 2026-11-28；同緯度、潮汐、颱風：觸發審計 2026-11-23「同緯度法則驗證」；兩點一線、遠方同時震、太陽風暴與第二～六批：docs/reports/folk_claims（BATCH2–6，2026-11-27～28，831e092）；兩點一線加州重考 F1C.md de0c88d） */
export const PRECURSORS: { name: string; status: string; note: string }[] = [
  { name: "地磁", status: "已檢定：沒有證據", note: "2,418 個地震，p = 0.517" },
  { name: "地磁（扣掉遠端參考站）", status: "已檢定：沒有證據", note: "扣掉全球共同擾動後，p = 0.090，方向和登錄相反" },
  { name: "b 值異常", status: "已檢定：沒有證據", note: "方向和登錄相反" },
  { name: "地震活動靜默", status: "已檢定：沒有證據", note: "p = 0.149" },
  { name: "GNSS 慢滑移", status: "已檢定：沒有證據", note: "花蓮–宜蘭 p = 0.662；南部 p = 0.89、花東縱谷 p = 0.99" },
  { name: "電離層 EIA", status: "已檢定：沒有證據", note: "資料下載前就登錄" },
  { name: "國外大地震觸發", status: "已檢定：沒有證據", note: "1000 公里外 M7 以上" },
  { name: "地電、地下水", status: "資料收集中", note: "2026-11 起每小時收集，還不夠檢定" },
  { name: "同緯度連動（沖繩→雲南）", status: "已檢定：沒有證據", note: "合併餘震、扣掉事後挑地點後 p = 0.53；北美重考 8 次對期望 13 次" },
  { name: "潮汐、颱風", status: "已檢定：沒有證據", note: "潮汐 p = 0.63；颱風過後 3 天 p = 0.13" },
  { name: "兩點一線取中心", status: "已檢定：有關聯，判斷不了原因", note: "兩震中點下個月較常有地震（69% 對 40%），1973–1994 年的舊資料也重現（25% 對 15%）。但中點離前兩震都近，本來就容易中：加州重考沒有比「離最近的地震近」預期的更常中（p = 0.50），縱谷比較明顯也幾乎只來自 2022 池上一個序列。它也說不出時間和大小" },
  { name: "大欺小、正三角形、時間比值", status: "已檢定：沒有證據", note: "偏大震端、正三角形頂點都沒有比較常中；時間比值有統計差異，但來自同一序列的節奏，不是固定倍數" },
  { name: "季節、大震前安靜期", status: "已檢定：沒有證據", note: "季節 p = 0.19；14 個大地震前半年沒有比較安靜（p = 0.71）；這組的正對照沒通過，靈敏度有限" },
  { name: "加速矩釋放、Z 值與 RTL 靜默", status: "已檢定：沒有證據", note: "37 個台灣 M6 以上大地震前：加速 p = 0.39、Z 值 p = 0.09、RTL p = 0.95" },
  { name: "庫侖應力（兩震夾擊）", status: "已檢定：沒有證據", note: "應力推向破裂的中點命中較多，但沒過門檻（p = 0.016），而且幾乎都是集集序列" },
  { name: "中震後餘震偏多、b 值紅綠燈", status: "已檢定：沒有證據", note: "全球 1,458 個 M6 級主震：餘震偏多的反而比模型預期少接到更大地震（p = 0.98）；b 值紅綠燈 p = 0.43" },
  { name: "震源往淺處移動", status: "已檢定：沒有證據", note: "用重新定位的深度，p = 0.64" },
  { name: "遠方同時震、三點一線", status: "已檢定：沒有證據", note: "相隔千公里一天內同時發生 8,256 對，巧合本來就約 8,694 對（p = 0.81）；三點一線 p = 0.49" },
  { name: "太陽風暴（磁暴）", status: "已檢定：沒有證據", note: "磁暴後一週全球 M6 以上主震是平常的 1.01 倍（p = 0.36）" },
];

/** 首頁（非回放、手機上算的 Feed）才有；快取、回放、假資料都沒有計算輸入 */
export function contribCard(s: State, ratio: number): string {
  const lh = lastHazard;
  if (s.history || !lh || lh.issued_at !== s.feed.issued_at || !(ratio > 0)) return "";
  const f = s.feed, c = s.cond;
  const h = nearestHorizon(f.horizons_days, c.T);
  const w = pointWeights(f, s.place.lat, s.place.lon, c.radiusKm);
  const k = contributions(lh.input, lh.t0us, h, w);
  if (!(k.total > 0)) return "";
  const toX = (n: number) => (n / k.total) * ratio; // 換成「倍」：各項加起來＝首頁的倍數
  const top = k.events.slice(0, TOP);
  const rest = k.events.slice(TOP).reduce((a, e) => a + e.n, 0);
  const parts: { label: string; x: number; cls: string; sub?: string }[] = [
    { label: "長期背景", x: toX(k.bg), cls: "c-bg", sub: "這裡長期平均多常有地震" },
    ...top.map((e, i) => ({
      label: `M${e.ml.toFixed(1)}・${quakeWhen(e.t)}`,
      x: toX(e.n), cls: `c-q${i}`,
      sub: e.lat !== undefined && e.lon !== undefined ? place(e.lat, e.lon) : undefined,
    })),
  ];
  if (rest > 0) parts.push({ label: `其他 ${k.events.length - TOP} 個地震`, x: toX(rest), cls: "c-rest" });
  const shown = parts.filter((p) => p.x >= 0.005);
  const bar = shown.map((p) => `<span class="${p.cls}" style="width:${((p.x / ratio) * 100).toFixed(2)}%" title="${esc(p.label)}"></span>`).join("");
  const rows = shown
    .map((p) => `<li><i class="${p.cls}"></i><span class="cl">${esc(p.label)}${p.sub ? `<small>${esc(p.sub)}</small>` : ""}</span><b>${fmtX(p.x)} 倍</b><em>${((p.x / ratio) * 100).toFixed(0)}%</em></li>`)
    .join("");
  const T = f.horizons_days[h];
  return `
  <details class="fold contrib" data-fold="contrib">
    <summary>為什麼是這個數字？（貢獻因子）</summary>
    <div class="fold-body">
      <p>現在的 <b>${fmtX(ratio)} 倍</b>是下面幾項加起來的。倍數的「1」是平常；地震剛發生的地方，那個地震的份量會先變大，之後隨時間變小。</p>
      <div class="cbar" role="img" aria-label="${esc(shown.map((p) => `${p.label} ${fmtX(p.x)} 倍`).join("、"))}">${bar}</div>
      <ol class="clist">${rows}</ol>
      <p class="muted small">拆法：模型＝長期背景＋每個近期地震（一年內、M${f.params.m_ref} 以上）依大森定律衰減的影響，逐項相加。比例用 ${T < 1 ? `${Math.round(T * 24)} 小時` : `${T} 天`}的時間長度計算（${twFull(f.issued_at)}）。</p>
      <h4>前兆</h4>
      <ul class="plist">${PRECURSORS.map((p) => `<li><span>${esc(p.name)}</span><b>0 倍</b><em>${esc(p.status)}</em><small>${esc(p.note)}</small></li>`).join("")}</ul>
      <p class="muted small">前兆都是先寫好檢定方法、再看資料（事先登錄），目前沒有一項證實能在「近期地震」之外多提供資訊，所以模型裡不放；新的檢定通過了才會加進來。<a href="${SHOWCASE}#s2" target="_blank" rel="noopener">看前兆成績單 →</a></p>
    </div>
  </details>`;
}

function nearestHorizon(hs: number[], T: number): number {
  let best = 0;
  hs.forEach((v, i) => {
    if (Math.abs(Math.log(v / T)) < Math.abs(Math.log(hs[best] / T))) best = i;
  });
  return best;
}

function fmtX(x: number): string {
  return x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2);
}

function quakeWhen(tUs: number): string {
  const d = new Date(tUs / 1000);
  return d.toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric" }) +
    " " + d.toLocaleTimeString("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false });
}

function place(lat: number, lon: number): string {
  const idx = loadedTowns();
  return idx ? epicenterText(idx, lat, lon) : coordText(lat, lon);
}
