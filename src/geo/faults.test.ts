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

  it("有名稱、舊分類、縣市、範圍、地質特性、年度、來源", () => {
    const html = faultSheetHtml(base, false);
    for (const s of ["彰化斷層", "舊分類", "第一類活動斷層", "2025 年 10 月起不再分", "彰化縣", "地質特性", "2010 年度表", "住宅地震保險基金", "政府資料開放授權條款", "推測或隱伏"]) expect(html).toContain(s);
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

  it("TEM 找不到對應的斷層，最大規模與機率顯示待查", () => {
    const f = data.faults.find((x) => x.name === "觸口斷層")!;
    expect(f.tem).toBeNull();
    expect(faultSheetHtml(f, true).split(PENDING_TEXT).length - 1).toBe(3); // 最大規模、平均幾年一次、發生機率
  });

  it("有出處的數字會連同出處顯示", () => {
    const html = faultSheetHtml({ ...base, max_mag: { value: "6.6", source: "某報告" }, prob: null }, true);
    expect(html).toContain("6.6");
    expect(html).toContain("某報告");
    expect(html.split(PENDING_TEXT).length - 1).toBe(1);
  });
});

describe("TEM PSHA2025 的規模、再現週期與機率", () => {
  const get = (n: string) => data.faults.find((f) => f.name === n)!;

  it("數字和 Gao et al. 2026 表 2、表 4 一致（抽查）", () => {
    expect(get("車籠埔斷層").max_mag?.value).toBe("Mw 7.60 ± 0.25");
    expect(get("車籠埔斷層").ri?.value).toBe("平均約 728 年一次");
    expect(get("車籠埔斷層").bpt?.value).toBe("50 年內低於 0.01%（距上次 25 年）");
    expect(get("米崙斷層").max_mag?.value).toBe("Mw 6.56 ± 0.23");
    expect(get("米崙斷層").ri?.value).toBe("平均約 76 年一次");
    expect(get("米崙斷層").prob?.value).toBe("50 年內約 48%");
    expect(get("米崙斷層").bpt?.value).toBe("50 年內約 76%（距上次 73 年）");
    expect(get("米崙斷層").prob?.source).toContain("舊版 TEM 2020 機率圖為 88%");
    expect(get("山腳斷層").max_mag?.value).toBe("Mw 7.01 ± 0.25");
    expect(get("車瓜林斷層").ri?.value).toBe("平均約 159 年一次");
    expect(get("口宵里斷層").ri?.value).toBe("平均約 52 年一次");
    expect(get("車瓜林斷層").bpt).toBeNull();
  });

  it("50 年機率 = 1 − exp(−50/再現週期)，和表 4 的 Poisson 欄一致", () => {
    // 表 4 的 Poisson 欄用未四捨五入的再現週期（米崙約 75.9 年、車籠埔約 727.7 年），表 2 印成 76、728，所以只比到小數第 2 位
    const p = (ri: number) => 1 - Math.exp(-50 / ri);
    expect(p(76)).toBeCloseTo(0.482683, 2);
    expect(p(728)).toBeCloseTo(0.066393, 2);
    expect(get("車籠埔斷層").prob?.value).toBe("50 年內約 6.6%");
  });

  it("併入較大構造的斷層加註 TEM 以哪條計算；推測的對應要標明", () => {
    expect(get("大甲斷層").tem?.via).toBe("TEM 以「彰化斷層」整條計算");
    expect(get("瑞穗斷層").tem?.via).toBe("TEM 以「花東縱谷斷層」整條計算");
    expect(get("鐵砧山斷層").tem?.via).toContain("推測");
    expect(faultSheetHtml(get("池上斷層"), true)).toContain("TEM 以「花東縱谷斷層」整條計算");
    expect(get("車籠埔斷層").tem?.via).toBeNull();
  });

  it("每個數字都有出處；找不到依據的維持待查", () => {
    const pending = data.faults.filter((f) => !f.max_mag).map((f) => f.name).sort();
    expect(pending).toEqual(["利吉斷層", "嶺頂斷層", "大尖山斷層", "奇美斷層", "左鎮斷層", "玉里斷層", "觸口斷層"].sort());
    for (const f of data.faults) {
      if (f.max_mag) expect(f.max_mag.source).toContain("Gao et al. 2026");
      if (f.ri) expect(f.ri.source).toContain("表 2");
      if (f.prob) expect(f.prob.source).toContain("1 − exp(−50/");
      if (f.bpt) expect(f.bpt.source).toContain("表 4");
      if (f.max_mag) expect(f.tem?.basis.length).toBeGreaterThan(0);
    }
  });

  it("說明裡註明是學術模型的估計，不是預報", () => {
    const html = faultSheetHtml(get("米崙斷層"), true);
    expect(html).toContain("學術模型的估計");
    expect(html).toContain("長期地質機率（數十年尺度），不是短期地震預報");
    expect(html).toContain("假設隨機發生（不考慮上次發生多久了）");
    expect(html).toContain("考慮上次發生時間（BPT）");
    expect(html).toContain("海域另有 54 條孕震構造");
    expect(html).toContain("不是地震預報");
    expect(html).not.toMatch(/安全/);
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
    expect(faultSheetHtml(data.faults.find((f) => f.name === "奇美斷層")!, true)).toContain("原始資料就有的缺字");
  });

  it("車瓜林、口宵里的缺字已依地調所彙刊 34 附錄補回", () => {
    const g = (n: string) => data.faults.find((f) => f.name === n)!;
    expect(g("車瓜林斷層").geology).toContain("大廍亭山");
    expect(g("車瓜林斷層").geology).toContain("可追跡約 2 公里");
    expect(g("口宵里斷層").geology).toContain("厚度 2-4 公尺");
    for (const n of ["車瓜林斷層", "口宵里斷層"]) expect(`${g(n).extent}${g(n).geology}`).not.toContain("?");
    expect(faultSheetHtml(g("車瓜林斷層"), true)).not.toContain("缺字");
    expect(faultSheetHtml(data.faults.find((f) => f.name === "車籠埔斷層")!, true)).not.toContain("缺字");
  });
});
