// 地圖色階（純邏輯，不碰 Leaflet）：從 ui/map.ts 抽出，讓色階可以單元測試。
// 機率用對數色階（淺藍→深紫），不用紅綠，避免和「狀態」顏色混淆。
import { LEVEL_EDGES } from "../format";

export const P_STOPS = ["#e8f0f7", "#b9d3e8", "#7fb0d6", "#4d86bf", "#3a5da6", "#3b3a8f", "#2b1d6b"];
export const P_LOG_MIN = -5, P_LOG_SPAN = 4.5; // 10⁻⁵（0.001%）到 10⁻⁰·⁵（約 32%）
export const pStop = (logP: number) => Math.floor(Math.min(Math.max((logP - P_LOG_MIN) / P_LOG_SPAN, 0), 0.999) * P_STOPS.length);
/** 第 k 個顏色的下緣機率（百分比文字），圖例用 */
export const pctEdge = (k: number) => {
  const v = 10 ** (P_LOG_MIN + (P_LOG_SPAN * k) / P_STOPS.length) * 100;
  return `${v < 0.01 ? v.toFixed(3) : v < 1 ? v.toFixed(2) : v.toFixed(0)}%`;
};
// 狀態色：與 style.css 深色主題一致（Okabe–Ito 獨立設計；lv3 為 vermillion 提亮版，深底 AA 4.5:1）。
// 畫布在底圖上繪製、不跟主題切換；選中等亮度的色階，明暗底圖上都還看得出來。
export const LV_COLORS = ["#8a96a3", "#f0e442", "#e69f00", "#e06a10"];
export const lvStop = (logRatio: number) => {
  const r = 10 ** logRatio;
  return r < LEVEL_EDGES[0] ? 0 : r < LEVEL_EDGES[1] ? 1 : r < LEVEL_EDGES[2] ? 2 : 3;
};
export const P_OPACITY = 0.62;
export const lvOpacity = (stop: number) => (stop === 0 ? 0.12 : 0.6); // 「和平常差不多」幾乎透明，才看得出哪裡偏高
export const hexRgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
export const P_RGB = P_STOPS.map(hexRgb), LV_RGB = LV_COLORS.map(hexRgb);
