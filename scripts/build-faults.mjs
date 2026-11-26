#!/usr/bin/env node
// 產生活動斷層圖層的資料檔 public/faults/faults.json（設計與來源見 docs/FAULTS.md）。
//
// 輸入（data/faults/，唯讀原始檔）：
//   taiwan_faults.geojson   線（Name、Type＝第一類／第二類、observe＝觀察／推測或隱伏）；經濟部地質調查及礦業管理中心「臺灣活動斷層分布圖」（data.gov.tw/dataset/5976，政府資料開放授權條款－第1版；使用者 2026-11-26 確認）
//   台灣地區活動斷層.csv     文字說明（Big5）；政府資料開放平臺 dataset/11445，
//                            財團法人住宅地震保險基金（金管會保險局），政府資料開放授權條款－第1版
//
// 做法：
//   1. 座標四捨五入到 0.0001°（約 11 m），再用 Douglas–Peucker 去掉偏離不到 0.0001° 的點。
//   2. 每段線存成「起點＋逐點差分」的整數（單位 0.0001°），檔案小很多，解碼見 src/geo/faults.ts。
//   3. 依名稱把 CSV 的說明併到每個斷層；對不上的名稱印出來（docs/FAULTS.md §4.2）。
//   4. 「最大規模」「平均幾年一次」「發生機率」取自 TEM PSHA2025（data/faults/psha2025.json，出處見該檔 _sources；
//      2026-11-26 起取代 TEM 2020，tem2020.json 只留來比對舊值）：
//      只有在 TEM 的論文或網站能找到對應依據的斷層才填（TEM_MAP，依據寫在每一筆的 basis），其餘一律 null（畫面顯示「待查」）。
//
// 用法：node scripts/build-faults.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data", "faults");
const OUT = join(ROOT, "public", "faults", "faults.json");
const SCALE = 10000; // 0.0001°
const MAX_BYTES = 110 * 1024;

/** geojson 名稱 → CSV 標題（不是只差標點的，要寫在這裡並在文件說明） */
const ALIAS = { 三義斷層之分支斷層: "三義斷層" };

/**
 * 原始 CSV 的缺字修正。CSV 檔裡這幾處本來就是「?」（0x3F，匯出時遺失，不是我們解碼的問題），
 * 依地調所彙刊第 34 號附錄原文補回（docs/FAULTS.md §11）。原始檔不改，只在這裡替換。
 */
const TEXT_FIX = {
  車瓜林斷層: [
    ["大?亭山", "大廍亭山", "地調所彙刊 34 附錄三〈車瓜林斷層〉"],
    ["可追跡約 ? 公里", "可追跡約 2 公里", "地調所彙刊 34 附錄三〈車瓜林斷層〉"],
  ],
  口宵里斷層: [["厚度 ??? 公尺", "厚度 2-4 公尺", "地調所彙刊 34 附錄二〈口宵里斷層〉"]],
};
/** 套用修正；要修的字串找不到就停下來（避免原始檔變了卻默默沒修） */
function fixText(title, text) {
  for (const [from, to] of TEXT_FIX[title] ?? []) {
    if (!text.includes(from)) continue;
    text = text.split(from).join(to);
    fixedCount++;
  }
  return text;
}
let fixedCount = 0;

/**
 * 地調所斷層 → TEM 2020 孕震構造（docs/FAULTS.md §8）。
 *   no：TEM 構造編號（Shyu et al. 2020 表 1）。
 *   via：TEM 把這條併進較大的構造計算時，畫面加註「TEM 以○○計算」。
 *   basis：對應的依據（同名，或 TEM 網站該構造說明頁的原文重點）。
 * 找不到依據的不要列（例如嶺頂、奇美、玉里、利吉、觸口、大尖山、左鎮、口宵里、車瓜林），畫面維持「待查」。
 */
const TEM_PAGE = "https://tem.tw/TEM2020/TEM_fault_model.html";
const same = "同名構造（Shyu et al. 2020 表 1）";
const TEM_MAP = {
  山腳斷層: { no: 1, basis: same },
  湖口斷層: { no: 4, basis: same },
  新竹斷層: { no: 6, basis: same },
  新城斷層: { no: 7, basis: same },
  獅潭斷層: { no: 13, basis: same },
  三義斷層: { no: 14, basis: same },
  三義斷層之分支斷層: { no: 14, via: true, basis: "地調所列為三義斷層的分支；TEM 只有一條三義斷層" },
  屯子腳斷層: { no: 15, basis: same },
  彰化斷層: { no: 16, basis: "TEM 彰化斷層說明頁：「本研究之彰化斷層涵蓋地調所的大甲斷層與彰化斷層，另加上往南延伸之竹山段」" },
  大甲斷層: { no: 16, via: true, basis: "TEM 彰化斷層說明頁：「本研究之彰化斷層涵蓋地調所的大甲斷層與彰化斷層」；莊怡蓉、徐澔德 2025（中興工程 166 期）p.5 亦說明大甲、清水、彰化斷層併為一條" },
  鐵砧山斷層: { no: 16, via: true, inferred: true, basis: "TEM 彰化斷層說明頁把「鐵砧山西側為斷層崖」當作彰化斷層的調查點；TEM 沒有明文寫併入地調所的鐵砧山斷層（推測對應）" },
  車籠埔斷層: { no: 17, basis: same },
  "大茅埔- 雙冬斷層": { no: 18, basis: same },
  九芎坑斷層: { no: 19, basis: same },
  梅山斷層: { no: 20, basis: same },
  木屐寮斷層: { no: 22, via: true, basis: "TEM 合為「木屐寮─六甲斷層」一條" },
  六甲斷層: { no: 22, via: true, basis: "TEM 合為「木屐寮─六甲斷層」一條" },
  新化斷層: { no: 24, basis: same },
  後甲里斷層: { no: 25, basis: same },
  旗山斷層: { no: 26, basis: same },
  小崗山斷層: { no: 27, basis: same },
  潮州斷層: { no: 29, basis: same },
  恆春斷層: { no: 30, basis: same },
  米崙斷層: { no: 32, basis: same },
  瑞穗斷層: { no: 33, via: true, basis: "TEM 縱谷斷層說明頁用瑞穗斷層的槽溝古地震資料估算縱谷斷層的速率" },
  池上斷層: { no: 33, via: true, basis: "TEM 縱谷斷層說明頁用池上斷層（鱉溪富池橋露頭）的資料估算縱谷斷層的速率" },
  鹿野斷層: { no: 35, basis: same },
  初鄉斷層: { no: 39, basis: "TEM 初鄉構造（機率圖標為「初鄉斷層」）" },
  口宵里斷層: { no: 47, basis: "TEM PSHA2025 表 2 新增 Kouhsiaoli fault（ID 47）" },
  車瓜林斷層: { no: 48, basis: "TEM PSHA2025 表 2 新增 Chekualin fault（ID 48-1）" },
};

const tem = JSON.parse(readFileSync(join(SRC, "tem2020.json"), "utf8"));
const temByNo = new Map(tem.structures.map((s) => [s.no, s]));
const psha = JSON.parse(readFileSync(join(SRC, "psha2025.json"), "utf8"));
const pshaByNo = new Map(psha.structures.map((s) => [s.no, s]));
/** PSHA2025 新增或改名的構造（其餘沿用 TEM 2020 的中文名） */
const ZH = { 23: "北中洲構造", 46: "南中洲構造", 47: "口宵里斷層", 48: "車瓜林斷層" };
const T2 = "Gao et al. 2026（TEM PSHA2025），Engineering Geology 371:108903，表 2";
const T4 = "Gao et al. 2026（TEM PSHA2025）表 4";
/** 小機率要看得出大小：<0.01% 一律寫「低於 0.01%」 */
const pct = (p) => (p < 1e-4 ? "低於 0.01%" : p < 0.01 ? `${(p * 100).toFixed(2)}%` : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`);
/** 這條斷層的 TEM PSHA2025 數字（沒有依據就是 {}） */
function temExtra(name) {
  const m = TEM_MAP[name];
  if (!m) return {};
  const s = pshaByNo.get(m.no);
  if (!s) throw new Error(`TEM_MAP 指到 PSHA2025 沒有的構造 ${m.no}`);
  const zh = (ZH[s.no] ?? temByNo.get(s.no)?.zh ?? s.en).replace("-", "─");
  const where = `構造 ${s.row}「${zh}」`;
  const via = m.via ? `TEM 以「${zh}」整條計算${m.inferred ? "（對應為推測）" : ""}` : null;
  // 以平均再現週期換算 50 年機率（Poisson）：P = 1 − exp(−50/RI)
  const p50 = 1 - Math.exp(-50 / s.ri_yr);
  const old = temByNo.get(s.no)?.p50;
  const b = s.bpt;
  return {
    tem: { no: s.no, name: zh, via, basis: m.basis },
    max_mag: { value: `Mw ${s.mw_wc.toFixed(2)} ± ${s.mw_wc_pm.toFixed(2)}`, source: `${T2}；${where}；Wells & Coppersmith 公式（另一公式 Y&M 為 ${s.mw_ym.toFixed(2)}）` },
    ri: { value: `平均約 ${s.ri_yr.toLocaleString("en-US")} 年一次`, source: `${T2}；${where}；由 Mw(Y&M) 與平均地質滑移速率 ${s.slip_mm_yr} mm/yr 算出` },
    prob: {
      value: `50 年內${p50 < 1e-4 ? "" : "約 "}${pct(p50)}`,
      source: `由${T2}的平均再現週期 ${s.ri_yr} 年換算：1 − exp(−50/${s.ri_yr})${old ? `；舊版 TEM 2020 機率圖為 ${old}（該圖考慮上次發生時間，定義不同）` : ""}`,
    },
    bpt: b ? { value: `50 年內${b.p50_bpt < 1e-4 ? "" : "約 "}${pct(b.p50_bpt)}（距上次 ${b.time_elapsed_yr} 年）`, source: `${T4}；${where}；同表的隨機假設（Poisson）為 ${pct(b.p50_poisson)}` } : null,
  };
}

// ---------- 讀檔 ----------
const geo = JSON.parse(readFileSync(join(SRC, "taiwan_faults.geojson"), "utf8"));
const csvText = new TextDecoder("big5").decode(readFileSync(join(SRC, "台灣地區活動斷層.csv")));

/** 簡單的 CSV 解析（支援雙引號欄位內的逗號與換行） */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") row.push(cell), (cell = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim()));
}

const [header, ...body] = parseCsv(csvText.replace(/^﻿/, ""));
const col = (label) => {
  const i = header.findIndex((h) => h.replace(/[：:]$/, "").trim() === label);
  if (i < 0) throw new Error(`CSV 找不到欄位「${label}」：${header.join(",")}`);
  return i;
};
const C = { year: col("年度"), region: col("分區"), name: col("標題"), cls: col("斷層分類"), counties: col("通過縣市"), extent: col("斷層範圍"), geology: col("地質特性"), updated: col("資料更新日期") };
for (const r of body) if (r.length !== header.length) throw new Error(`CSV 欄數不對（${r.length}）：${r.join(",").slice(0, 60)}`);

/** 名稱正規化：去掉空白，各種連字號統一 */
const norm = (s) => s.replace(/\s+/g, "").replace(/[-－‐–—]/g, "－");
const csvByName = new Map(body.map((r) => [norm(r[C.name]), r]));

// ---------- 斷層屬性 ----------
const names = [...new Set(geo.features.map((f) => f.properties.Name))];
const faults = [];
const index = new Map();
const unmatched = [];
const classDiff = [];
const usedCsv = new Set();
for (const name of names) {
  const feats = geo.features.filter((f) => f.properties.Name === name);
  const types = new Set(feats.map((f) => f.properties.Type));
  if (types.size !== 1) throw new Error(`${name} 的線段分類不一致：${[...types].join("、")}`);
  const type = [...types][0];
  const cls = type === "第一類" ? 1 : type === "第二類" ? 2 : 0;
  if (!cls) throw new Error(`${name} 的分類無法辨識：${type}`);
  const key = norm(ALIAS[name] ?? name);
  const r = csvByName.get(key);
  if (!r) unmatched.push(`${name}（CSV 沒有對應的列）`);
  else {
    usedCsv.add(key);
    if (name !== r[C.name]) unmatched.push(`${name} → ${r[C.name]}（${ALIAS[name] ? "手動對照" : "正規化後相同"}）`);
    if (!r[C.cls].startsWith(type)) classDiff.push(`${name}：線圖 ${type}、2010 表 ${r[C.cls]}`);
  }
  const d = r?.[C.updated] ?? "";
  const extra = temExtra(name);
  index.set(name, faults.length);
  faults.push({
    name,
    cls,
    text_name: r ? r[C.name] : null,
    old_cls: r ? r[C.cls] : null,
    region: r ? r[C.region] : null,
    counties: r ? r[C.counties] : null,
    extent: r ? fixText(r[C.name], r[C.extent].trim()) : null,
    geology: r ? fixText(r[C.name], r[C.geology].trim()) : null,
    year: r ? Number(r[C.year]) : null,
    updated: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : null,
    tem: extra.tem ?? null,
    max_mag: extra.max_mag ?? null,
    ri: extra.ri ?? null,
    prob: extra.prob ?? null,
    bpt: extra.bpt ?? null,
  });
}
for (const k of Object.keys(TEM_MAP)) if (!index.has(k)) throw new Error(`TEM_MAP 的「${k}」不在線圖名稱裡`);
const noTem = faults.filter((f) => !f.max_mag).map((f) => f.name);
const expectFix = Object.values(TEXT_FIX).flat().length;
if (fixedCount !== expectFix) throw new Error(`缺字修正只套用了 ${fixedCount}／${expectFix} 處，請檢查原始 CSV`);
const csvOnly = body.filter((r) => !usedCsv.has(norm(r[C.name]))).map((r) => r[C.name]);

// ---------- 線：量化、簡化、差分 ----------
/** Douglas–Peucker（整數座標，容許誤差 tol 個單位） */
function simplify(pts, tol) {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let far = -1, best = tol;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > best) (best = d), (far = i);
    }
    if (far > 0) (keep[far] = 1), stack.push([a, far], [far, b]);
  }
  return pts.filter((_, i) => keep[i]);
}

let nIn = 0, nOut = 0;
const lines = [];
for (const f of geo.features) {
  if (f.geometry.type !== "LineString") throw new Error(`不支援的幾何：${f.geometry.type}`);
  nIn += f.geometry.coordinates.length;
  const q = [];
  for (const [x, y] of f.geometry.coordinates) {
    const p = [Math.round(x * SCALE), Math.round(y * SCALE)];
    const last = q[q.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) q.push(p);
  }
  const s = simplify(q, 1);
  if (s.length < 2) continue;
  nOut += s.length;
  const c = [s[0][0], s[0][1]];
  for (let i = 1; i < s.length; i++) c.push(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  lines.push({ f: index.get(f.properties.Name), o: f.properties.observe === "觀察" ? 0 : 1, c });
}
const obsKinds = new Set(geo.features.map((f) => f.properties.observe));
for (const k of obsKinds) if (k !== "觀察" && k !== "推測或隱伏") throw new Error(`observe 的值無法辨識：${k}`);

const out = {
  v: 1,
  meta: {
    lines_source: "經濟部地質調查及礦業管理中心「臺灣活動斷層分布圖」（data.gov.tw/dataset/5976）",
    text_source: "台灣地區活動斷層表（財團法人住宅地震保險基金），金融監督管理委員會保險局，政府資料開放平臺 https://data.gov.tw/dataset/11445",
    license: "線（data.gov.tw/dataset/5976）與文字表（dataset/11445）：政府資料開放授權條款－第1版（https://data.gov.tw/license）",
    tem_source: "最大規模、再現週期、BPT：Gao et al. 2026, Engineering Geology 371:108903, doi:10.1016/j.enggeo.2026.108903, 表 2、表 4；50 年機率由表 2 再現週期換算（數字只引用並註明出處）",
    built: new Date().toISOString().slice(0, 10),
    scale: SCALE,
  },
  faults,
  lines,
};
const json = JSON.stringify(out);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, json + "\n");

const bytes = Buffer.byteLength(json);
console.log(`斷層 ${faults.length} 條、線段 ${lines.length} 段；點數 ${nIn} → ${nOut}；${(bytes / 1024).toFixed(1)} KB → ${OUT}`);
console.log(`名稱對照（${unmatched.length}）：\n  ${unmatched.join("\n  ") || "（無）"}`);
console.log(`CSV 有、線圖沒有（${csvOnly.length}）：${csvOnly.join("、") || "（無）"}`);
console.log(`分類不一致（${classDiff.length}，畫面以線圖為準，舊表分類另列）：\n  ${classDiff.join("\n  ") || "（無）"}`);
console.log(`TEM PSHA2025 對應到 ${faults.length - noTem.length} 條；仍待查（${noTem.length}）：${noTem.join("、")}`);
if (bytes > MAX_BYTES) {
  console.error(`檔案超過 ${MAX_BYTES / 1024} KB`);
  process.exit(1);
}
