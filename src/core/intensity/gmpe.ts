// 地動預估式（與破專題 pipeline/src/intensity/gmpe_phung2020.py、gmpe_liutsai2005.py 逐項相同；照論文自己實作）。
//
// Phung, Loh, Chao, Chiou & Huang (2020), Earthquake Spectra 36(3), DOI 10.1177/8755293020919415：PGA（RotD50，g）。
//   係數取論文表 2–5 的 PGA 列（對照表格圖片核對）；印刷矛盾依同作者 NCREE-19-011 報告：c4a = −0.5、深度項用 ΔZtor、
//   傾角項 cos²δ。OpenQuake 的實作（AGPL）沒有參考程式碼，只在破專題用它的數值當測試對照。
// Liu & Tsai (2005), BSSA 95(3)：ln Y = a·ln(X + h) + b·X + c·Mw + d，X 為震源距；TWN 區水平分量（PGA gal、PGV cm/s）。

const G_TO_GAL = 980.665;

const C = {
  c1: -1.4526, c2: 1.06, c3: 1.4379, cn: 12.1487, cm: 5.50455, c1a: 0.1379, c1c: 0.04273, c1b: 0.0, c1d: -0.1653,
  c7: 0.008, c7b: 0.021, c9: 0.9228, c9a: 0.1202, c9b: 6.8607, c11: -0.108, c11b: 0.196,
  c4: -2.1, c4a: -0.5, crb: 50.0, dp: -6.7852, c5: 6.4551, chm: 3.0956, c6: 0.4908, cg1: -0.0088, cg2: -0.0071, cg3: 4.2256,
  phi1: -0.5107, phi2: -0.1417, phi3: -0.007, phi4: 0.1022, tau: 0.373, phiSS: 0.4397, phiS2S: 0.3149,
};

/** 論文的斷層型態旗標：F_RV = 1 若 30° < λ < 150°；F_NM = 1 若 −120° < λ < −60° */
export function mechanismFlags(rakeDeg: number): [number, number] {
  return [rakeDeg > 30 && rakeDeg < 150 ? 1 : 0, rakeDeg > -120 && rakeDeg < -60 ? 1 : 0];
}

/** Ztor 的規模相依平均（論文式 2、3；km） */
export function ezTor(mw: number, fRv: number): number {
  if (fRv > 0.5) return Math.max(3.5384 - 2.6 * Math.max(mw - 5.853, 0), 0) ** 2;
  return Math.max(2.7482 - 1.7639 * Math.max(mw - 5.521, 0), 0) ** 2;
}

/** ln(PGA/gal) 中位數；沒有斷層幾何時 rx 傳負值（關掉上盤效應）。Z1.0 用 Vs30 推得的參考值（盆地項＝0）。 */
export function phungLnPgaGal(mw: number, rrup: number, rjb: number, rx: number, ztor: number, dipDeg: number,
  fRv: number, fNm: number, vs30: number): number {
  const cosD = Math.cos((dipDeg * Math.PI) / 180);
  const coshM = Math.cosh(2 * Math.max(mw - 4.5, 0));
  const fSof = (C.c1a + C.c1c / coshM) * fRv + (C.c1b + C.c1d / coshM) * fNm;
  const fZtor = (C.c7 + C.c7b / coshM) * (ztor - ezTor(mw, fRv));
  const fDip = (C.c11 + C.c11b / coshM) * cosD * cosD;
  const fMag = C.c2 * (mw - 6) + ((C.c2 - C.c3) / C.cn) * Math.log1p(Math.exp(C.cn * (C.cm - mw)));
  const fHw = rx >= 0
    ? C.c9 * cosD * (C.c9a + (1 - C.c9a) * Math.tanh(rx / C.c9b)) * (1 - Math.sqrt(rjb * rjb + ztor * ztor) / (rrup + 1))
    : 0;
  const cNs = (C.c5 + C.dp * Math.max((ztor - 20) / 50, 0)) * Math.cosh(C.c6 * Math.max(mw - C.chm, 0));
  const fDist = C.c4 * Math.log(rrup + cNs) + (C.c4a - C.c4) * Math.log(Math.sqrt(rrup * rrup + C.crb * C.crb))
    + (C.cg1 + C.cg2 / Math.cosh(Math.max(mw - C.cg3, 0))) * rrup;
  const ref = C.c1 + fSof + fZtor + fDip + fMag + fHw + fDist;
  const fLin = C.phi1 * Math.min(Math.log(vs30 / 1130), 0);
  const fNl = C.phi2 * (Math.exp(C.phi3 * (Math.min(vs30, 1130) - 360)) - Math.exp(C.phi3 * (1130 - 360)))
    * Math.log((Math.exp(ref) + C.phi4) / C.phi4);
  return ref + fLin + fNl + Math.log(G_TO_GAL);
}

/** 同 phungLnPgaGal，但把只跟（規模、Ztor、傾角、型態、Vs30）有關的項先算好，迴圈裡只算距離項（積分用；對照測試確保一致）。
 *  回傳的函式參數：rrup、rjb、rx（rx < 0 關掉上盤效應）。 */
export function phungPrepared(mw: number, ztor: number, dipDeg: number, fRv: number, fNm: number, vs30: number) {
  const cosD = Math.cos((dipDeg * Math.PI) / 180);
  const coshM = Math.cosh(2 * Math.max(mw - 4.5, 0));
  const constPart = C.c1 + (C.c1a + C.c1c / coshM) * fRv + (C.c1b + C.c1d / coshM) * fNm
    + (C.c7 + C.c7b / coshM) * (ztor - ezTor(mw, fRv)) + (C.c11 + C.c11b / coshM) * cosD * cosD
    + C.c2 * (mw - 6) + ((C.c2 - C.c3) / C.cn) * Math.log1p(Math.exp(C.cn * (C.cm - mw)));
  const cNs = (C.c5 + C.dp * Math.max((ztor - 20) / 50, 0)) * Math.cosh(C.c6 * Math.max(mw - C.chm, 0));
  const gamma = C.cg1 + C.cg2 / Math.cosh(Math.max(mw - C.cg3, 0));
  const hw0 = C.c9 * cosD;
  const fLin = C.phi1 * Math.min(Math.log(vs30 / 1130), 0);
  const nlAmp = C.phi2 * (Math.exp(C.phi3 * (Math.min(vs30, 1130) - 360)) - Math.exp(C.phi3 * (1130 - 360)));
  const lnGal = Math.log(G_TO_GAL);
  const z2 = ztor * ztor;
  return (rrup: number, rjb: number, rx: number): number => {
    let ref = constPart + C.c4 * Math.log(rrup + cNs) + (C.c4a - C.c4) * 0.5 * Math.log(rrup * rrup + C.crb * C.crb) + gamma * rrup;
    if (rx >= 0) ref += hw0 * (C.c9a + (1 - C.c9a) * Math.tanh(rx / C.c9b)) * (1 - Math.sqrt(rjb * rjb + z2) / (rrup + 1));
    return ref + fLin + nlAmp * Math.log((Math.exp(ref) + C.phi4) / C.phi4) + lnGal;
  };
}

/** Phung 2020 的遍歷總標準差 √(τ² + φSS² + φS2S²) */
export const PHUNG_SIGMA = Math.hypot(C.tau, Math.hypot(C.phiSS, C.phiS2S));

const LT = { PGA: [-0.852, -0.0071, 1.027, 1.062, 1.24, 0.719], PGV: [-0.857, -0.0023, 1.486, -4.472, 1.34, 0.711] } as const;

/** Liu & Tsai (2005) TWN 水平分量：ln(PGA/gal) 或 ln(PGV/(cm/s)) */
export function liuTsaiLnY(mw: number, rhypo: number, imt: "PGA" | "PGV"): number {
  const [a, b, c, d, h] = LT[imt];
  return a * Math.log(rhypo + h) + b * rhypo + c * mw + d;
}

export const liuTsaiSigma = (imt: "PGA" | "PGV") => LT[imt][5];
