import { haversineMeters } from "./geo";
import type { NetworkLayer } from "../types/spark";

export interface SlicedHostGeometry {
  poles: [number, number][];
  line: [number, number][];
  lengthM: number;
}

/**
 * Mengambil sub-poliline & sub-titik tiang dari layer host pada rentang [fromIdx..toIdx]
 * mengikuti belokan jalan di `hostLine`. Mendukung urutan terbalik (fromIdx > toIdx).
 */
export function sliceHostSpanGeometry(
  hostPoles: [number, number][],
  hostLine: [number, number][],
  fromIdx: number,
  toIdx: number
): SlicedHostGeometry {
  if (!hostPoles || hostPoles.length === 0) {
    return { poles: [], line: [], lengthM: 0 };
  }

  const clampIdx = (n: number) => Math.max(0, Math.min(hostPoles.length - 1, n));
  const rawA = clampIdx(fromIdx);
  const rawB = clampIdx(toIdx);
  const reverse = rawA > rawB;
  const lo = Math.min(rawA, rawB);
  const hi = Math.max(rawA, rawB);

  const forwardPoles = hostPoles.slice(lo, hi + 1).map((p): [number, number] => [p[0], p[1]]);
  const baseLine = hostLine && hostLine.length >= 2 ? hostLine : hostPoles;

  const lineIdxByPole: number[] = [];
  let cursor = 0;
  for (let pi = 0; pi < hostPoles.length; pi++) {
    const pole = hostPoles[pi];
    let bestIdx = cursor;
    let bestDist = Infinity;
    for (let li = cursor; li < baseLine.length; li++) {
      const d = haversineMeters(pole[0], pole[1], baseLine[li][0], baseLine[li][1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = li;
      }
      if (d < 0.8 && li >= cursor) break;
    }
    lineIdxByPole.push(bestIdx);
    cursor = bestIdx;
  }

  const lineLo = lineIdxByPole[lo] ?? 0;
  const lineHi = Math.max(lineLo, lineIdxByPole[hi] ?? baseLine.length - 1);
  let forwardLine = baseLine.slice(lineLo, lineHi + 1).map((p): [number, number] => [p[0], p[1]]);
  if (forwardLine.length < 2 && forwardPoles.length >= 2) {
    forwardLine = forwardPoles.map((p): [number, number] => [p[0], p[1]]);
  } else if (forwardLine.length > 0 && forwardPoles.length > 0) {
    forwardLine[0] = [forwardPoles[0][0], forwardPoles[0][1]];
    forwardLine[forwardLine.length - 1] = [
      forwardPoles[forwardPoles.length - 1][0],
      forwardPoles[forwardPoles.length - 1][1],
    ];
  }

  const poles = reverse ? [...forwardPoles].reverse() : forwardPoles;
  const line = reverse ? [...forwardLine].reverse() : forwardLine;

  let lengthM = 0;
  const pts = line.length >= 2 ? line : poles;
  for (let i = 1; i < pts.length; i++) {
    lengthM += haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  }

  return { poles, line, lengthM };
}

/**
 * Jenis jaringan "SUTM 2 Sirkit (TM + TM)" hanya dipakai saat menggambar draft.
 * Saat disimpan, layer menjadi SUTM biasa + 1 layer Underbuild SUTM di sepanjang jalur
 * (tiang tidak dobel; konduktor & konstruksi TM sirkit ke-2 dihitung dari layer underbuild).
 * Catatan: "SUTM Underbuild (2/3 Jaringan)" = SUTM + 1/2 jalur TR (LVTC), bukan TM + TM.
 */
export const SUTM_DOUBLE_CIRCUIT = "SUTM 2 Sirkit (TM + TM)";

/** Jenis efektif host untuk perhitungan (draft 2 sirkit diperlakukan sebagai SUTM + overlay SUTM). */
export function resolveHostJenisJaringan(jenisJaringan: string): string {
  return jenisJaringan === SUTM_DOUBLE_CIRCUIT ? "SUTM" : jenisJaringan;
}

export function isJtmNetworkType(jenisJaringan: string): boolean {
  return jenisJaringan.includes("SUTM") || jenisJaringan === "SKUTM" || jenisJaringan === "SKTM";
}

export function isJtrNetworkType(jenisJaringan: string): boolean {
  return (
    jenisJaringan.includes("SKUTR") ||
    jenisJaringan.includes("Underbuild") ||
    jenisJaringan === "SKTR" ||
    jenisJaringan === "SR"
  );
}

export interface UnderbuildRangeCapacity {
  maxJtrAllowed: number;
  maxTmAllowed: number;
  maxExistingJtr: number;
  maxExistingTm: number;
  remainingJtrSlots: number;
  remainingTmSlots: number;
  /** Sisa slot sirkuit yang valid untuk jenis jaringan Underbuild yang dipilih. */
  remainingSlotsForSelected: number;
  bottleneckPoleIdx: number;
  bottleneckSpecLabel: string;
  ruleSummary: string;
}

/**
 * Menghitung kapasitas jaringan maksimal per tiang pada rentang host [fromIdx..toIdx]:
 * - Tiang min. 12m (TM): maksimal 3 jaringan TM dan 3 JTR
 * - Tiang TR 9m / 200 daN (atau >= 200 daN < 12m): maksimal 3 jaringan JTR (0 TM)
 * - Tiang TR 9m / 100 daN (atau < 200 daN < 12m): maksimal 2 jaringan JTR (0 TM)
 */
export function computeUnderbuildCapacityForRange(
  hostLayer: Pick<
    NetworkLayer,
    "id" | "jenisJaringan" | "poles" | "tinggiTiang" | "kekuatanTiang" | "sisipPoles"
  >,
  allLayers: Pick<NetworkLayer, "id" | "jenisJaringan" | "underbuildHost">[],
  fromIdx: number,
  toIdx: number,
  targetUnderbuildJenis = "SKUTR",
  excludeUnderbuildLayerId?: number
): UnderbuildRangeCapacity {
  const n = hostLayer.poles.length;
  const needsTm = isJtmNetworkType(targetUnderbuildJenis);
  const needsJtr = isJtrNetworkType(targetUnderbuildJenis) || !needsTm;

  if (n === 0) {
    return {
      maxJtrAllowed: 3,
      maxTmAllowed: 0,
      maxExistingJtr: 0,
      maxExistingTm: 0,
      remainingJtrSlots: 3,
      remainingTmSlots: 0,
      remainingSlotsForSelected: needsTm ? 0 : 3,
      bottleneckPoleIdx: 0,
      bottleneckSpecLabel: "-",
      ruleSummary: "Belum ada data tiang.",
    };
  }

  const lo = Math.max(0, Math.min(n - 1, Math.min(fromIdx, toIdx)));
  const hi = Math.max(0, Math.min(n - 1, Math.max(fromIdx, toIdx)));

  const jj = hostLayer.jenisJaringan || "";
  const hostHasTm = isJtmNetworkType(jj);
  const baseHostTm = hostHasTm ? 1 : 0;
  let baseHostJtr = 0;
  if (jj === "SUTM + SKUTR" || jj === "SUTM Underbuild (2 Jaringan)") baseHostJtr = 1;
  else if (jj === "SUTM Underbuild (3 Jaringan)") baseHostJtr = 2;
  else if (jj.includes("SKUTR")) baseHostJtr = 1;

  const overlayLayers = allLayers.filter(
    (l) =>
      l.id !== excludeUnderbuildLayerId &&
      l.underbuildHost &&
      l.underbuildHost.hostLayerId === hostLayer.id
  );

  let worstForTarget = Infinity;
  let bottleneckPoleIdx = lo;
  let bottleneckMaxJtr = 3;
  let bottleneckMaxTm = 3;
  let bottleneckUsedJtr = 0;
  let bottleneckUsedTm = 0;
  let bottleneckRemJtr = 3;
  let bottleneckRemTm = 3;
  let bottleneckSpecLabel = "";
  let bottleneckRuleSummary = "";

  for (let pi = lo; pi <= hi; pi++) {
    const sisip = hostLayer.sisipPoles?.[pi];
    const pHeight = sisip ? sisip.tinggi : hostLayer.tinggiTiang || (hostHasTm ? 12 : 9);
    const pDaN = sisip ? sisip.kekuatan : hostLayer.kekuatanTiang || (pHeight >= 12 ? 350 : 200);

    let maxJtr = 2;
    let maxTm = 0;
    let ruleDesc = `Tiang TR ${pHeight}/${pDaN} daN: maks 2 JTR`;
    if (pHeight >= 12) {
      maxJtr = 3;
      maxTm = 3;
      ruleDesc = `Tiang min. 12m (${pHeight}/${pDaN}): maks 3 TM + 3 JTR`;
    } else if (pHeight >= 9 && pDaN >= 200) {
      maxJtr = 3;
      maxTm = 0;
      ruleDesc = `Tiang TR ${pHeight}/200 daN: maks 3 JTR (TM butuh min. 12m)`;
    } else {
      maxJtr = 2;
      maxTm = 0;
      ruleDesc = `Tiang TR ${pHeight}/${pDaN} daN: maks 2 JTR (TM butuh min. 12m)`;
    }

    let usedJtr = baseHostJtr;
    let usedTm = sisip && sisip.isJtmSupport === false ? 0 : baseHostTm;
    for (const ub of overlayLayers) {
      const ref = ub.underbuildHost!;
      const uLo = Math.min(ref.startPoleIdx, ref.endPoleIdx);
      const uHi = Math.max(ref.startPoleIdx, ref.endPoleIdx);
      if (pi >= uLo && pi <= uHi) {
        const cnt = ref.circuits || 1;
        const ubJ = ub.jenisJaringan || "SKUTR";
        if (isJtmNetworkType(ubJ)) usedTm += cnt;
        if (isJtrNetworkType(ubJ) || !isJtmNetworkType(ubJ)) usedJtr += cnt;
      }
    }

    const remJtr = Math.max(0, maxJtr - usedJtr);
    const remTm = Math.max(0, maxTm - usedTm);
    const remForTarget =
      needsTm && needsJtr
        ? Math.min(remTm, remJtr)
        : needsTm
        ? remTm
        : remJtr;

    if (
      remForTarget < worstForTarget ||
      (remForTarget === worstForTarget && maxJtr < bottleneckMaxJtr)
    ) {
      worstForTarget = remForTarget;
      bottleneckPoleIdx = pi;
      bottleneckMaxJtr = maxJtr;
      bottleneckMaxTm = maxTm;
      bottleneckUsedJtr = usedJtr;
      bottleneckUsedTm = usedTm;
      bottleneckRemJtr = remJtr;
      bottleneckRemTm = remTm;
      bottleneckSpecLabel = `${pHeight}m / ${pDaN} daN`;
      bottleneckRuleSummary = ruleDesc;
    }
  }

  return {
    maxJtrAllowed: bottleneckMaxJtr,
    maxTmAllowed: bottleneckMaxTm,
    maxExistingJtr: bottleneckUsedJtr,
    maxExistingTm: bottleneckUsedTm,
    remainingJtrSlots: bottleneckRemJtr,
    remainingTmSlots: bottleneckRemTm,
    remainingSlotsForSelected: worstForTarget === Infinity ? 0 : worstForTarget,
    bottleneckPoleIdx,
    bottleneckSpecLabel,
    ruleSummary: bottleneckRuleSummary,
  };
}

export interface CartesianPoint {
  x: number;
  y: number;
}

/**
 * Menggeser poliline 2D (pixel atau mm) secara tegak lurus dengan kompensasi miter
 * pada tikungan (dibatasi agar sudut tajam tidak mencuat jauh dari titik tiang).
 */
export function offsetCartesianPolyline<T extends CartesianPoint>(
  pts: T[],
  offsetDist: number
): CartesianPoint[] {
  const n = pts.length;
  if (n < 2 || Math.abs(offsetDist) < 1e-4) {
    return pts.map((p) => ({ x: p.x, y: p.y }));
  }

  return pts.map((pt, idx) => {
    let prevIdx = -1;
    for (let j = idx - 1; j >= 0; j--) {
      if (Math.hypot(pt.x - pts[j].x, pt.y - pts[j].y) > 0.01) {
        prevIdx = j;
        break;
      }
    }
    let nextIdx = -1;
    for (let j = idx + 1; j < n; j++) {
      if (Math.hypot(pts[j].x - pt.x, pts[j].y - pt.y) > 0.01) {
        nextIdx = j;
        break;
      }
    }

    const pPrev = prevIdx >= 0 ? pts[prevIdx] : null;
    const pNext = nextIdx >= 0 ? pts[nextIdx] : null;

    let n1x = 0, n1y = 0, has1 = false;
    if (pPrev) {
      const dx1 = pt.x - pPrev.x;
      const dy1 = pt.y - pPrev.y;
      const l1 = Math.hypot(dx1, dy1);
      if (l1 > 1e-6) {
        n1x = -dy1 / l1;
        n1y = dx1 / l1;
        has1 = true;
      }
    }

    let n2x = 0, n2y = 0, has2 = false;
    if (pNext) {
      const dx2 = pNext.x - pt.x;
      const dy2 = pNext.y - pt.y;
      const l2 = Math.hypot(dx2, dy2);
      if (l2 > 1e-6) {
        n2x = -dy2 / l2;
        n2y = dx2 / l2;
        has2 = true;
      }
    }

    let nx = 0, ny = 0, scale = 1;
    if (has1 && has2) {
      const mx = n1x + n2x;
      const my = n1y + n2y;
      const mLen = Math.hypot(mx, my);
      if (mLen < 0.05) {
        nx = n1x;
        ny = n1y;
      } else {
        nx = mx / mLen;
        ny = my / mLen;
        const dot = nx * n1x + ny * n1y;
        scale = Math.min(1.5, 1 / Math.max(0.45, dot));
      }
    } else if (has2) {
      nx = n2x;
      ny = n2y;
    } else if (has1) {
      nx = n1x;
      ny = n1y;
    }

    return {
      x: pt.x + nx * offsetDist * scale,
      y: pt.y + ny * offsetDist * scale,
    };
  });
}

export interface BuildUnderbuildLayerParams {
  id: number;
  hostLayer: Pick<
    NetworkLayer,
    "id" | "label" | "poles" | "line" | "jarakGawang" | "tinggiTiang" | "materialTiang" | "kekuatanTiang"
  >;
  startPoleIdx: number;
  endPoleIdx: number;
  jenisJaringan: string;
  statusJaringan: "Perluasan" | "Existing";
  kondukturJenis?: "AAAC" | "AAAC/S";
  kondukturUkuran: number;
  kabelTipe?: string;
  circuits: 1 | 2 | 3;
  offsetSide: number;
  rabCategory?: "JTM" | "GARDU" | "JTR";
  label?: string;
}

/**
 * Membentuk NetworkLayer khusus Underbuild (bisa SUTM, SKUTM, SKUTR, dll.) yang menumpang pada rentang tiang host.
 */
export function buildUnderbuildLayer(params: BuildUnderbuildLayerParams): NetworkLayer {
  const geom = sliceHostSpanGeometry(
    params.hostLayer.poles,
    params.hostLayer.line,
    params.startPoleIdx,
    params.endPoleIdx
  );
  const tStart = params.startPoleIdx + 1;
  const tEnd = params.endPoleIdx + 1;
  const jenis = params.jenisJaringan || "SKUTR";
  const defaultLabel = `Underbuild ${jenis} (${params.hostLayer.label} T${tStart}–T${tEnd})`;
  const isJtm = isJtmNetworkType(jenis);
  const isJtr = isJtrNetworkType(jenis);
  const resolvedRabCat =
    params.rabCategory ?? (isJtm && !isJtr ? "JTM" : isJtr && !isJtm ? "JTR" : undefined);

  return {
    id: params.id,
    label: (params.label || "").trim() || defaultLabel,
    poles: geom.poles,
    line: geom.line,
    jenisJaringan: jenis,
    statusJaringan: params.statusJaringan,
    offsetSide: params.offsetSide,
    jarakGawang: params.hostLayer.jarakGawang || (isJtm ? 50 : 40),
    tinggiTiang: params.hostLayer.tinggiTiang || (isJtm ? 12 : 9),
    materialTiang: params.hostLayer.materialTiang || "Beton",
    kekuatanTiang: params.hostLayer.kekuatanTiang || (isJtm ? 350 : 200),
    konduktorJenis: params.kondukturJenis,
    kabelTipe: params.kabelTipe,
    rabCategory: resolvedRabCat,
    kondukturUkuran: params.kondukturUkuran,
    gardus: {},
    schoors: {},
    konstruksiOverrides: {},
    autoSchoor: false,
    autoSchoorThreshold: 15,
    underbuildHost: {
      hostLayerId: params.hostLayer.id,
      startPoleIdx: params.startPoleIdx,
      endPoleIdx: params.endPoleIdx,
      circuits: params.circuits,
    },
  };
}
