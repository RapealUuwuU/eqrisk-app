// 常態分布工具（震度圖層用）。不依賴外部套件；精度以破專題 Python（scipy）的值測試（__fixtures__/parity.json）。

/** 標準常態 CDF Φ(x)。Marsaglia (2004) 級數：Φ(x) = 1/2 + φ(x)·(x + x³/3 + x⁵/(3·5) + …)，絕對誤差約 1e-15。 */
export function normCdf(x: number): number {
  // |x| > 8.3 時 Φ 與 0／1 的差 < 1e-16（雙精度的極限），直接回傳，省下長級數
  if (x < -8.3) return 0;
  if (x > 8.3) return 1;
  let s = x;
  let t = 0;
  let b = x;
  const q = x * x;
  let i = 1;
  while (s !== t) {
    t = s;
    i += 2;
    b *= q / i;
    s = t + b;
  }
  return 0.5 + s * Math.exp(-0.5 * q - 0.91893853320467274178);
}

/** 上尾機率 P(Z > x) */
export const normSf = (x: number) => normCdf(-x);

/** n 點高斯–勒讓德節點與權重（區間 [-1, 1]），用牛頓法求 Legendre 多項式的根（不靠寫死的常數）。 */
export function gaussLegendre(n: number): { x: number[]; w: number[] } {
  const x = new Array<number>(n);
  const w = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 0;
    for (let it = 0; it < 100; it++) {
      let p0 = 1;
      let p1 = z;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      dp = (n * (z * p1 - p0)) / (z * z - 1);
      const dz = p1 / dp;
      z -= dz;
      if (Math.abs(dz) < 1e-16) break;
    }
    x[i] = z;
    w[i] = 2 / ((1 - z * z) * dp * dp);
  }
  return { x, w };
}

const GL = gaussLegendre(24);

/**
 * 標準二元常態的上象限機率 P(X > h, Y > k)，相關係數 rho（|rho| < 0.95）。
 * Sheppard 公式：P = Φ(−h)Φ(−k) + (1/2π) ∫₀^{asin ρ} exp(−(h² + k² − 2hk sinθ) / (2cos²θ)) dθ，
 * 被積函數在 |ρ| < 0.95 時很平滑，24 點高斯–勒讓德已到 1e-12 以下（測試對照 scipy 的 Owen T 結果）。
 */
export function bvnUpper(h: number, k: number, rho: number): number {
  if (!(Math.abs(rho) < 0.95)) throw new RangeError("bvnUpper 只支援 |rho| < 0.95");
  const base = normCdf(-h) * normCdf(-k);
  if (rho === 0) return base;
  const top = Math.asin(rho);
  const half = top / 2;
  let sum = 0;
  for (let i = 0; i < GL.x.length; i++) {
    const th = half * GL.x[i] + half;
    const s = Math.sin(th);
    const c2 = 1 - s * s;
    sum += GL.w[i] * Math.exp(-(h * h + k * k - 2 * h * k * s) / (2 * c2));
  }
  const p = base + (sum * half) / (2 * Math.PI);
  return Math.min(1, Math.max(0, p));
}
