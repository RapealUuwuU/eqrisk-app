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
//   4. 「最大規模」「發生機率」不在這兩個來源裡：只填 EXTRA 裡有出處的值，其餘一律 null（畫面顯示「待查」）。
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
 * 有出處的「最大規模」「發生機率」。使用者查證後再填，格式：
 *   "車籠埔斷層": { max_mag: { value: "…", source: "…" }, prob: { value: "…", source: "…" } }
 * 沒有出處就不要填。
 */
const EXTRA = {};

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
  const extra = EXTRA[name] ?? {};
  index.set(name, faults.length);
  faults.push({
    name,
    cls,
    text_name: r ? r[C.name] : null,
    old_cls: r ? r[C.cls] : null,
    region: r ? r[C.region] : null,
    counties: r ? r[C.counties] : null,
    extent: r ? r[C.extent].trim() : null,
    geology: r ? r[C.geology].trim() : null,
    year: r ? Number(r[C.year]) : null,
    updated: /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : null,
    max_mag: extra.max_mag ?? null,
    prob: extra.prob ?? null,
  });
}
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
    lines_source: "活動斷層線：geojson（出處待查；分類與經濟部地質調查及礦業管理中心活動斷層分布圖相符，推測）",
    text_source: "台灣地區活動斷層表（財團法人住宅地震保險基金），金融監督管理委員會保險局，政府資料開放平臺 https://data.gov.tw/dataset/11445",
    license: "文字表：政府資料開放授權條款－第1版（https://data.gov.tw/license）；斷層線：待查",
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
if (bytes > MAX_BYTES) {
  console.error(`檔案超過 ${MAX_BYTES / 1024} KB`);
  process.exit(1);
}
