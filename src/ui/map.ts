// 風險地圖（Leaflet）。底圖需要網路；沒網路時機率格子仍會畫出來。
//
// 這個 APP 每次狀態改變都整頁重畫（innerHTML），但地圖不能跟著重建——否則每按一個按鈕，
// 地圖就跳回全台視角、圖磚全部重抓。所以 Leaflet 的容器（host）由這個模組自己留著：
// 重畫前 detachMap() 把它拿出來，重畫後 mountMap() 再放回新的版面裡，只更新需要變的圖層。
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { State } from "../state";
import { cellProbabilities } from "../core/hazard";
import { LEVEL_EDGES, esc, twTime } from "../format";
import { resolveBasemap, tileUrl } from "./basemaps";
import { blur, rasterize, toField, SMOOTH_SIGMA, type Rgba } from "./smooth";
import { decodeLine, faultSheetHtml, loadFaults, type Fault, type FaultData } from "../geo/faults";

export interface MapHooks {
  /** 使用者點了地圖上的一個位置（點到地震圓點不算） */
  onPick(lat: number, lon: number): void;
}

// 機率：對數色階（淺藍→深紫），不用紅綠，避免和「狀態」顏色混淆
const P_STOPS = ["#e8f0f7", "#b9d3e8", "#7fb0d6", "#4d86bf", "#3a5da6", "#3b3a8f", "#2b1d6b"];
const P_LOG_MIN = -5, P_LOG_SPAN = 4.5; // 10⁻⁵（0.001%）到 10⁻⁰·⁵（約 32%）
const pStop = (logP: number) => Math.floor(Math.min(Math.max((logP - P_LOG_MIN) / P_LOG_SPAN, 0), 0.999) * P_STOPS.length);
/** 第 k 個顏色的下緣機率（百分比文字），圖例用 */
const pctEdge = (k: number) => {
  const v = 10 ** (P_LOG_MIN + (P_LOG_SPAN * k) / P_STOPS.length) * 100;
  return `${v < 0.01 ? v.toFixed(3) : v < 1 ? v.toFixed(2) : v.toFixed(0)}%`;
};
// 狀態色：與 style.css 深色主題一致（Okabe–Ito 獨立設計；lv3 為 vermillion 提亮版，深底 AA 4.5:1）。
// 畫布在底圖上繪製、不跟主題切換；選中等亮度的色階，明暗底圖上都還看得出來。
const LV_COLORS = ["#8a96a3", "#f0e442", "#e69f00", "#e06a10"];
const lvStop = (logRatio: number) => {
  const r = 10 ** logRatio;
  return r < LEVEL_EDGES[0] ? 0 : r < LEVEL_EDGES[1] ? 1 : r < LEVEL_EDGES[2] ? 2 : 3;
};
const P_OPACITY = 0.62;
const lvOpacity = (stop: number) => (stop === 0 ? 0.12 : 0.6); // 「和平常差不多」幾乎透明，才看得出哪裡偏高
const hexRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const P_RGB = P_STOPS.map(hexRgb), LV_RGB = LV_COLORS.map(hexRgb);

/** 平滑影像每格用幾個像素（20×25 格 → 480×約 630 像素，手機上算一次約十幾毫秒） */
const PX_PER_CELL = 24;

let map: L.Map | null = null;
let host: HTMLDivElement | null = null;
let hooks: MapHooks | null = null;
let base: L.TileLayer | null = null;
let baseKey = "";
let risk: L.LayerGroup | null = null; // 機率格子或平滑影像（在底圖上、地震圓點下）
let riskCanvas: L.Canvas | null = null;
let riskKey = "";
let marks: L.LayerGroup | null = null; // 地震圓點、你的圓與中心點
let circles: L.Circle[] = [];
let tileFailures = 0;
let lastState: State | null = null;

// 活動斷層圖層（docs/FAULTS.md）：開關放在 Leaflet 的控制項裡，跟著地圖容器保留，不經過 main.ts 的狀態，
// 所以每次開 APP 都是預設關。顏色用酒紅色：不是綠色、和「和平常比」的黃橘紅與機率的藍紫都分得開，
// 也和「你的範圍」的深色虛線不同。
const FAULT_COLOR = "#a3195b";
// 2026-11-26 使用者決定：地調所已取消第一類／第二類，線一律同樣粗（推測或隱伏段仍用虛線）
const FAULT_WEIGHT = { 1: 3, 2: 3 } as const;
const FAULT_DASH = { 1: "8 6", 2: "8 6" } as const;
// 右下角的來源標示要短（手機上太長會折行蓋到左下角的開關）；授權條款全名寫在圖例與點開的說明裡
const FAULT_ATTR = '斷層：<a href="https://data.gov.tw/dataset/5976" target="_blank" rel="noopener">地調所</a>';
let faultsOn = false;
let faultsLoading = false;
let faultsFailed = false;
let faultLayer: L.LayerGroup | null = null;
let faultBtn: HTMLButtonElement | null = null;

export function mountMap(s: State, h: MapHooks) {
  const slot = document.getElementById("map");
  if (!slot) return;
  hooks = h;
  lastState = s;
  if (!map || !host) {
    host = document.createElement("div");
    host.className = "map-host";
    slot.appendChild(host);
    map = L.map(host, { zoomControl: false, attributionControl: true, preferCanvas: true, minZoom: 5, maxZoom: 16 });
    // 一開始對準臺灣本島（比模型網格小一圈）：手機上地圖只有三百多像素高，對準整個網格會縮到太小
    const g = s.feed.grid;
    map.fitBounds([[g.lat_min + 0.9, g.lon_min + 1.0], [g.lat_max - 0.65, g.lon_max - 0.95]]);
    // 預設的前綴帶一面旗子，手機上太佔位置；保留 Leaflet 的名字與連結就好
    map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.control.scale({ imperial: false, position: "bottomleft", maxWidth: 90 }).addTo(map);
    addFaultControl(map);
    map.createPane("risk").style.zIndex = "350"; // 底圖（200）之上、圓點與線（400）之下
    riskCanvas = L.canvas({ pane: "risk" });
    risk = L.layerGroup().addTo(map);
    marks = L.layerGroup().addTo(map);
    map.on("click", (ev) => hooks?.onPick(ev.latlng.lat, ev.latlng.lng));
  } else {
    slot.appendChild(host);
    // 容器大小可能變了（進出全螢幕）：重新量尺寸，並保持畫面中心不動
    map.invalidateSize({ animate: false });
  }
  syncBase(s);
  drawRisk(s);
  drawMarks(s);
  drawLegend(s);
  showNote();
}

/** 整頁重畫前呼叫：先把地圖容器拿出來，免得跟著舊版面一起被丟掉 */
export function detachMap() {
  host?.remove();
}

function syncBase(s: State) {
  if (!map) return;
  const b = resolveBasemap(s.basemap);
  const url = tileUrl(b);
  const key = `${b.id}|${url}`;
  if (key === baseKey) return;
  baseKey = key;
  base?.remove();
  tileFailures = 0;
  base = L.tileLayer(url, {
    attribution: b.attribution,
    maxZoom: 16,
    maxNativeZoom: b.maxNativeZoom,
    subdomains: b.subdomains ?? "abc",
    className: b.className ?? "",
  });
  // 連續載入失敗（對方伺服器掛了、金鑰被拒、離線）就提示可以換底圖；只要有一張成功就收回
  base.on("tileerror", () => {
    tileFailures++;
    showNote();
  });
  base.on("tileload", () => {
    if (!tileFailures) return;
    tileFailures = 0;
    showNote();
  });
  base.addTo(map);
}

function showNote() {
  const el = document.getElementById("map-note");
  if (!el) return;
  const msg = faultsFailed
    ? "活動斷層資料載不出來（需要網路），可以稍後再按一次"
    : !navigator.onLine ? "目前離線：沒有底圖，機率仍可查看" : tileFailures >= 4 ? "這個底圖載不出來，可以按右上角換一個" : "";
  el.textContent = msg;
  el.hidden = !msg;
}

function drawRisk(s: State) {
  if (!map || !risk) return;
  const f = s.feed, g = f.grid;
  const key = [f.issued_at, s.cond.m, s.cond.T, s.mapLayer, s.smooth].join("|");
  if (key === riskKey) return;
  riskKey = key;
  risk.clearLayers();

  const p = cellProbabilities(f, s.cond.m, s.cond.T, "full");
  const pb = cellProbabilities(f, s.cond.m, s.cond.T, "bg");
  const byRatio = s.mapLayer === "ratio";
  // 一律在對數空間處理：色階是對數的，內插後的等色帶才會均勻
  const logv = p.map((x, i) => Math.log10(Math.max(x, 1e-12) / (byRatio ? Math.max(pb[i], 1e-12) : 1)));
  const stopOf = byRatio ? lvStop : pStop;
  const rgb = byRatio ? LV_RGB : P_RGB;
  const opacityOf = byRatio ? lvOpacity : () => P_OPACITY;

  if (s.smooth <= 0) {
    // 原始格子：一格一個矩形，位置完全精確
    const d = g.deg, hex = byRatio ? LV_COLORS : P_STOPS;
    f.cells.lat.forEach((la, i) => {
      const lo = f.cells.lon[i], stop = stopOf(logv[i]);
      L.rectangle([[la, lo], [la + d, lo + d]], {
        stroke: false, fillColor: hex[stop], fillOpacity: opacityOf(stop), interactive: false, pane: "risk", renderer: riskCanvas!,
      }).addTo(risk!);
    });
    return;
  }
  // 平滑：把格子的值內插成一張影像貼上去（只是顯示效果，見 smooth.ts）
  const field = blur(toField(f, logv), SMOOTH_SIGMA[s.smooth] ?? 0);
  const ras = rasterize(field, PX_PER_CELL, (v): Rgba => {
    const stop = stopOf(v);
    return [rgb[stop][0], rgb[stop][1], rgb[stop][2], Math.round(opacityOf(stop) * 255)];
  });
  const cv = document.createElement("canvas");
  cv.width = ras.width;
  cv.height = ras.height;
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(ras.width, ras.height);
  img.data.set(ras.data);
  ctx.putImageData(img, 0, 0);
  L.imageOverlay(cv.toDataURL(), [[g.lat_min, g.lon_min], [g.lat_max, g.lon_max]], { interactive: false, pane: "risk" }).addTo(risk);
}

function drawMarks(s: State) {
  if (!map || !marks) return;
  marks.clearLayers();
  for (const e of s.feed.recent) {
    L.circleMarker([e.lat, e.lon], {
      radius: 1.5 + Math.max(e.ml - 2.5, 0) ** 1.6, color: "#111", weight: 1, fillColor: "#fff", fillOpacity: 0.7,
      bubblingMouseEvents: false, // 點地震圓點只看它的資訊，不要當成「換中心」
    })
      .bindPopup(`M${Number(e.ml).toFixed(1)}・深度 ${esc(String(e.depth_km))} km<br>${twTime(e.time)}（${esc(e.source)}）`)
      .addTo(marks);
  }
  // 你的範圍：白色粗線墊底＋深色虛線，淺色、深色、航照底圖上都看得到
  const center: L.LatLngTuple = [s.place.lat, s.place.lon];
  const radius = s.cond.radiusKm * 1000;
  circles = [
    L.circle(center, { radius, color: "#fff", weight: 4, opacity: 0.85, fill: false, interactive: false }),
    L.circle(center, { radius, color: "#0f1720", weight: 2, dashArray: "6 6", fill: false, interactive: false }),
  ];
  circles.forEach((c) => c.addTo(marks!));
  L.circleMarker(center, { radius: 6, color: "#fff", weight: 2.5, fillColor: "#1f6fb8", fillOpacity: 1, interactive: false }).addTo(marks);
}

/** 拖半徑滑桿時只改圓的大小，不重畫整頁（否則滑桿會被重建、拖不動） */
export function setRadiusLive(radiusKm: number) {
  for (const c of circles) c.setRadius(radiusKm * 1000);
}

/** 把視角移到指定的圓（按「我的位置」之後用） */
export function focusCircle(lat: number, lon: number, radiusKm: number) {
  map?.fitBounds(L.latLng(lat, lon).toBounds(Math.max(radiusKm, 5) * 2000), { padding: [28, 28], maxZoom: 12 });
}

function drawLegend(s: State) {
  const lg = document.getElementById("legend");
  if (!lg) return;
  // 圖例要說清楚「顏色代表什麼、單位是什麼」（2026-11-21 人因檢查）
  lg.innerHTML = riskLegend(s) + (faultsOn && faultLayer ? faultLegend() : "");
}

function riskLegend(s: State) {
  return (
    s.mapLayer === "p"
      ? `<b>每格的機率</b><span>&lt;${pctEdge(1)}</span>${P_STOPS.map((c) => `<i style="background:${c}"></i>`).join("")}<span>&gt;${pctEdge(P_STOPS.length - 1)}</span>` +
        `<small class="lg-note">一格約 22 km；顏色用對數刻度，每深一級約多 ${(10 ** (P_LOG_SPAN / P_STOPS.length)).toFixed(1)} 倍</small>`
      : `<b>和平常比</b>` +
        LV_COLORS.map((_, i) => `<i style="background:var(--lv${i})"></i><span>${["< 1.5 倍", "1.5–3", "3–10", "≥ 10 倍"][i]}</span>`).join("") +
        `<small class="lg-note">${["差不多以下", "高一些", "高不少", "遠高於"].map((t, i) => `${["< 1.5", "1.5–3", "3–10", "≥ 10"][i]}：${t}`).join("・")}</small>`
  );
}

// ---------- 活動斷層 ----------

/** 圖例用的一小段線（線型和地圖上一樣） */
const lineSwatch = (cls: 1 | 2, dashed: boolean) =>
  `<svg class="lg-line" viewBox="0 0 28 10" aria-hidden="true"><line x1="1" y1="5" x2="27" y2="5" stroke="#fff" stroke-opacity="0.8" stroke-width="${FAULT_WEIGHT[cls] + 3}"/>` +
  `<line x1="1" y1="5" x2="27" y2="5" stroke="${FAULT_COLOR}" stroke-width="${FAULT_WEIGHT[cls]}"${dashed ? ` stroke-dasharray="${FAULT_DASH[cls]}"` : ""}/></svg>`;

function faultLegend() {
  return (
    `<span class="lg-faults"><b>活動斷層</b>` +
    `<span>${lineSwatch(1, false)}實線＝地表觀察得到</span>` +
    `<span>${lineSwatch(1, true)}虛線＝推測或隱伏</span>` +
    `<small class="lg-note">點線看說明。地調所 2025 年 10 月起不再分第一類／第二類，所有斷層用同樣的線。只畫陸域斷層；海域另有 54 條孕震構造（Chen &amp; Shyu 2026, BSSA），不在本圖層。沒畫線的地方也可能發生地震；斷層線不是地震預報。` +
    `資料：經濟部地質調查及礦業管理中心「臺灣活動斷層分布圖」（線）、財團法人住宅地震保險基金「台灣地區活動斷層表」（文字），皆為政府資料開放授權條款－第1版。</small></span>`
  );
}

function addFaultControl(m: L.Map) {
  const Ctl = L.Control.extend({
    onAdd() {
      const box = L.DomUtil.create("div", "leaflet-control fault-ctl");
      faultBtn = L.DomUtil.create("button", "fault-btn", box) as HTMLButtonElement;
      faultBtn.type = "button";
      faultBtn.title = "顯示或隱藏活動斷層";
      L.DomEvent.disableClickPropagation(box);
      L.DomEvent.on(faultBtn, "click", () => void toggleFaults());
      syncFaultBtn();
      return box;
    },
  });
  new Ctl({ position: "bottomleft" }).addTo(m);
}

function syncFaultBtn() {
  if (!faultBtn) return;
  faultBtn.setAttribute("aria-pressed", String(faultsOn));
  faultBtn.classList.toggle("on", faultsOn);
  // 不放圖示：按鈕要窄，字放大時才不會和右下角的來源標示重疊（線型說明在圖例）
  faultBtn.textContent = faultsLoading ? "載入中…" : faultsOn ? "斷層：開" : "斷層：關";
}

async function toggleFaults() {
  if (!map || faultsLoading) return;
  faultsOn = !faultsOn;
  faultsFailed = false;
  if (faultsOn && !faultLayer) {
    faultsLoading = true;
    syncFaultBtn();
    try {
      faultLayer = buildFaultLayer(await loadFaults());
    } catch {
      faultsOn = false;
      faultsFailed = true;
    }
    faultsLoading = false;
  }
  if (faultLayer && map) {
    if (faultsOn) showFaults(map, faultLayer);
    else {
      closeFaultSheet();
      faultLayer.remove();
      map.attributionControl.removeAttribution(FAULT_ATTR);
    }
  }
  syncFaultBtn();
  showNote();
  if (lastState) drawLegend(lastState);
}

function showFaults(m: L.Map, layer: L.LayerGroup) {
  layer.addTo(m);
  m.attributionControl.addAttribution(FAULT_ATTR);
  // 斷層和地震圓點在同一張 canvas 上：壓到最底，圓點與你的範圍才會畫在線的上面。
  // 倒著送到最底，原本的順序（白邊 → 線 → 點擊區）就保留下來。
  const paths = layer.getLayers() as L.Path[];
  for (let i = paths.length - 1; i >= 0; i--) paths[i].bringToBack();
}

function buildFaultLayer(data: FaultData): L.LayerGroup {
  const casing: L.Polyline[] = [], ink: L.Polyline[] = [], hits: L.Polyline[] = [];
  const inkOf = new Map<number, L.Polyline[]>();
  for (const ln of data.lines) {
    const f = data.faults[ln.f];
    if (!f) continue;
    const pts = decodeLine(ln.c, data.meta.scale);
    const w = FAULT_WEIGHT[f.cls], dash = ln.o ? FAULT_DASH[f.cls] : undefined;
    // 白邊墊底：淺色、深色、航照底圖上都看得到
    casing.push(L.polyline(pts, { color: "#fff", opacity: 0.75, weight: w + 3, dashArray: dash, interactive: false }));
    const line = L.polyline(pts, { color: FAULT_COLOR, opacity: 0.95, weight: w, dashArray: dash, interactive: false });
    ink.push(line);
    inkOf.set(ln.f, [...(inkOf.get(ln.f) ?? []), line]);
    // 看不見的粗線當點擊區（手指點細線很難點中）；不往下傳，點線不會被當成「換中心」
    // opacity 不能是 0，否則瀏覽器不會對這條線派發 click 事件；設為 0.1 幾乎看不見但可點擊
    const hit = L.polyline(pts, { opacity: 0.1, weight: 16, bubblingMouseEvents: false });
    // 點開的說明用底部面板，不用 Leaflet 的彈出框：手機上地圖只有三百多像素高，彈出框會被地圖上的按鈕蓋住
    hit.on("click", () => openFaultSheet(f, !ln.o, inkOf.get(ln.f) ?? []));
    hits.push(hit);
  }
  return L.layerGroup([...casing, ...ink, ...hits]);
}

// ---------- 斷層說明的底部面板 ----------
// 沿用 APP 的 .scrim／.sheet 樣式，但由這個模組自己放在 <body> 下（不經過 main.ts 的整頁重畫與 sheet 狀態）。
let faultSheet: HTMLDivElement | null = null;
let faultScrim: HTMLDivElement | null = null;
let highlighted: { lines: L.Polyline[]; weight: number } | null = null;
let returnFocus: Element | null = null;

function ensureFaultSheet() {
  if (faultSheet) return;
  faultScrim = document.createElement("div");
  faultScrim.className = "scrim fault-scrim";
  faultScrim.addEventListener("click", closeFaultSheet);
  faultSheet = document.createElement("div");
  faultSheet.className = "sheet fault-sheet";
  faultSheet.setAttribute("role", "dialog");
  faultSheet.setAttribute("aria-modal", "true");
  faultSheet.setAttribute("aria-labelledby", "fault-sheet-title");
  faultSheet.addEventListener("click", (ev) => {
    if ((ev.target as HTMLElement).closest("[data-fault-close]")) closeFaultSheet();
  });
  // Esc 只關這個面板（不讓 main.ts 的 Esc 順便離開全螢幕）
  faultSheet.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    closeFaultSheet();
  });
  document.body.append(faultScrim, faultSheet);
  window.addEventListener("hashchange", closeFaultSheet);
}

function openFaultSheet(f: Fault, observed: boolean, lines: L.Polyline[]) {
  ensureFaultSheet();
  unhighlight();
  // 把同一條斷層的線加粗，看得出說的是哪一條
  highlighted = { lines, weight: FAULT_WEIGHT[f.cls] };
  lines.forEach((l) => l.setStyle({ weight: FAULT_WEIGHT[f.cls] + 2.5 }));
  returnFocus = document.activeElement;
  faultSheet!.innerHTML = faultSheetHtml(f, observed);
  faultSheet!.scrollTop = 0;
  faultScrim!.classList.add("show");
  faultSheet!.classList.add("show");
  faultSheet!.querySelector<HTMLButtonElement>("[data-fault-close]")?.focus({ preventScroll: true });
}

function unhighlight() {
  highlighted?.lines.forEach((l) => l.setStyle({ weight: highlighted!.weight }));
  highlighted = null;
}

function closeFaultSheet() {
  if (!faultSheet?.classList.contains("show")) return;
  unhighlight();
  faultSheet.classList.remove("show");
  faultScrim?.classList.remove("show");
  if (returnFocus instanceof HTMLElement && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
}
