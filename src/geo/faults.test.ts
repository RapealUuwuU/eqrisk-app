// 活動斷層圖層（docs/FAULTS.md）：資料檔和原始 geojson 一致、說明文字不編數字、措辭守規則。
import { describe, expect, it } from "vitest";
import raw from "../../public/faults/faults.json?raw";
import geoRaw from "../../data/faults/taiwan_faults.geojson?raw";
import { decodeLine, faultSheetHtml, PENDING_TEXT, summary, type Fault, type FaultData } from "./faults";

const data = JSON.parse(raw) as FaultData;
const geo = JSON.parse(geoRaw) as {
  features: { properties: { Name: string; Type: string; observe: string }; geometry: { coordinates: [number, number][] } }[];
};

describe("faults.json", () => {
  it("檔案在 110 KB 內", () => {
    expect(new TextEncoder().encode(raw).length).toBeLessThanOrEqual(110 * 1024);
  });

  it("每個 geojson 名稱都有一條斷層，分類一致", () => {
    const names = new Set(geo.features.map((f) => f.properties.Name));
    expect(data.faults.map((f) => f.name).sort()).toEqual([...names].sort());
    for (const f of data.faults) {
      const type = geo.features.find((g) => g.properties.Name === f.name)!.properties.Type;
      expect(f.cls).toBe(type === "第一類" ? 1 : 2);
    }
  });

  it("每條斷層都對到文字表（分支斷層借用主斷層）", () => {
    for (const f of data.faults) {
      expect(f.text_name, f.name).toBeTruthy();
      expect(f.counties && f.extent && f.geology, f.name).toBeTruthy();
      expect([2010, 2021]).toContain(f.year); // 多數是 2010 年度表；車瓜林、初鄉、口宵里是 2021
    }
    expect(data.faults.find((f) => f.name === "三義斷層之分支斷層")?.text_name).toBe("三義斷層");
    expect(data.faults.find((f) => f.name === "大茅埔- 雙冬斷層")?.text_name).toBe("大茅埔－雙冬斷層");
  });

  it("最大規模、發生機率沒有出處就是 null（不自己編數字）", () => {
    for (const f of data.faults) {
      for (const v of [f.max_mag, f.prob]) if (v !== null) expect(v.source.length).toBeGreaterThan(0);
    }
  });

  it("解碼後的線和原始座標相差不超過約 0.0001°（簡化＋四捨五入）", () => {
    const pts = data.lines.flatMap((l) => decodeLine(l.c, data.meta.scale));
    // 每條原始線的起訖點都在解碼後某一點的 0.00006° 內（四捨五入誤差 0.00005°）
    let checked = 0;
    for (const g of geo.features) {
      const cs = g.geometry.coordinates;
      for (const [x, y] of [cs[0], cs[cs.length - 1]]) {
        const near = pts.some(([la, lo]) => Math.abs(la - y) <= 6e-5 && Math.abs(lo - x) <= 6e-5);
        expect(near, `${g.properties.Name} ${x},${y}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(geo.features.length * 2);
    // 線段的推測／觀察旗標保留
    expect(data.lines.filter((l) => l.o === 1).length).toBeGreaterThan(0);
    expect(data.lines.filter((l) => l.o === 0).length).toBeGreaterThan(0);
  });
});

describe("點開的說明", () => {
  const base: Fault = data.faults.find((f) => f.name === "彰化斷層")!;

  it("有名稱、類別、縣市、範圍、地質特性、年度、來源；最大規模與機率顯示待查", () => {
    const html = faultSheetHtml(base, false);
    for (const s of ["彰化斷層", "第一類活動斷層", "彰化縣", "地質特性", "2010 年度表", "住宅地震保險基金", "政府資料開放授權條款", "推測或隱伏"]) expect(html).toContain(s);
    expect(html.split(PENDING_TEXT).length - 1).toBe(2);
    // 線圖和舊表分類不同時，另列舊表分類
    expect(html).toContain("2010 年文字表的分類：存疑性活動斷層");
  });

  it("看得出不是地震預報，不說安全", () => {
    const html = faultSheetHtml(base, true);
    expect(html).toContain("不是地震預報");
    expect(html).not.toMatch(/安全|無需注意/);
  });

  it("分支斷層註明借用主斷層的說明；只差連字號的不註明", () => {
    expect(faultSheetHtml(data.faults.find((f) => f.name === "三義斷層之分支斷層")!, true)).toContain("借用「三義斷層」");
    expect(faultSheetHtml(data.faults.find((f) => f.name === "大茅埔- 雙冬斷層")!, true)).not.toContain("借用");
  });

  it("資料文字經過跳脫", () => {
    const html = faultSheetHtml({ ...base, name: "<img src=x onerror=alert(1)>", geology: "<b>x</b>" }, true);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>x</b>");
  });

  it("有出處的數字會連同出處顯示", () => {
    const html = faultSheetHtml({ ...base, max_mag: { value: "6.6", source: "某報告" } }, true);
    expect(html).toContain("6.6");
    expect(html).toContain("某報告");
    expect(html.split(PENDING_TEXT).length - 1).toBe(1);
  });

  it("地質特性摘要取第一句，太長就截斷並保留全文", () => {
    expect(summary("第一句。第二句。")).toEqual({ head: "第一句。", rest: "第二句。" });
    const long = "甲".repeat(100);
    const s = summary(long, 60);
    expect(s.head).toBe("甲".repeat(60) + "…");
    expect(s.rest.length).toBe(40);
    expect(summary("短")).toEqual({ head: "短", rest: "" });
  });
});

describe("原始資料的缺字", () => {
  it("文字有「?」時註明是原始資料的缺字", () => {
    expect(faultSheetHtml(data.faults.find((f) => f.name === "車瓜林斷層")!, true)).toContain("原始資料就有的缺字");
    expect(faultSheetHtml(data.faults.find((f) => f.name === "車籠埔斷層")!, true)).not.toContain("缺字");
  });
});
