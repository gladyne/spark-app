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

export interface UnderbuildRangeCapacity {
  maxJtrAllowed: number;
  maxTmAllowed: number;
  maxExistingJtr: number;
  maxExistingTm: number;
  remainingJtrSlots: number;
  bottleneckPoleIdx: number;
  bottleneckSpecLabel: string;
  ruleSummary: string;
}

/**
 * Menghitung kapasitas jaringan maksimal per tiang pada rentang host [fromIdx..toIdx]:
 * - Tiang min. 12m (TM): maksimal 3 jaringan TM dan 3 JTR
 * - Tiang TR 9m / 200 daN (atau >= 200 daN < 12m): maksimal 3 jaringan JTR
 * - Tiang TR 9m / 100 daN (atau < 200 daN < 12m): maksimal 2 jaringan JTR
 */
export function computeUnderbuildCapacityForRange(
  hostLayer: Pick<
    NetworkLayer,
    "id" | "jenisJaringan" | "poles" | "tinggiTiang" | "kekuatanTiang" | "sisipPoles"
  >,
  allLayers: Pick<NetworkLayer, "id" | "underbuildHost">[],
  fromIdx: number,
  toIdx: number,
  excludeUnderbuildLayerId?: number
): UnderbuildRangeCapacity {
  const n = hostLayer.poles.length;
  if (n === 0) {
    return {
      maxJtrAllowed: 3,
      maxTmAllowed: 0,
      maxExistingJtr: 0,
      maxExistingTm: 0,
      remainingJtrSlots: 3,
      bottleneckPoleIdx: 0,
      bottleneckSpecLabel: "-",
      ruleSummary: "Belum ada data tiang.",
    };
  }

  const lo = Math.max(0, Math.min(n - 1, Math.min(fromIdx, toIdx)));
  const hi = Math.max(0, Math.min(n - 1, Math.max(fromIdx, toIdx)));

  const jj = hostLayer.jenisJaringan || "";
  const isSutmOrSkutm = jj.includes("SUTM") || jj === "SKUTM";
  const baseHostTm = isSutmOrSkutm ? 1 : 0;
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

  let worstRemaining = Infinity;
  let bottleneckPoleIdx = lo;
  let bottleneckMaxJtr = 3;
  let bottleneckMaxTm = 3;
  let bottleneckUsedJtr = 0;
  let bottleneckUsedTm = 0;
  let bottleneckSpecLabel = "";
  let bottleneckRuleSummary = "";

  for (let pi = lo; pi <= hi; pi++) {
    const sisip = hostLayer.sisipPoles?.[pi];
    const pHeight = sisip ? sisip.tinggi : hostLayer.tinggiTiang || (isSutmOrSkutm ? 12 : 9);
    const pDaN = sisip ? sisip.kekuatan : hostLayer.kekuatanTiang || (pHeight >= 12 ? 350 : 200);

    let maxJtr = 2;
    let maxTm = 0;
    let ruleDesc = `Tiang ${pHeight}/${pDaN} (maks 2 JTR)`;
    if (pHeight >= 12) {
      maxJtr = 3;
      maxTm = 3;
      ruleDesc = `Tiang min. 12m (${pHeight}/${pDaN}): maks 3 TM + 3 JTR`;
    } else if (pHeight >= 9 && pDaN >= 200) {
      maxJtr = 3;
      maxTm = 0;
      ruleDesc = `Tiang TR ${pHeight}/200 daN: maks 3 JTR`;
    } else {
      maxJtr = 2;
      maxTm = 0;
      ruleDesc = `Tiang TR ${pHeight}/${pDaN} daN: maks 2 JTR`;
    }

    let usedJtr = baseHostJtr;
    for (const ub of overlayLayers) {
      const ref = ub.underbuildHost!;
      const uLo = Math.min(ref.startPoleIdx, ref.endPoleIdx);
      const uHi = Math.max(ref.startPoleIdx, ref.endPoleIdx);
      if (pi >= uLo && pi <= uHi) {
        usedJtr += ref.circuits || 1;
      }
    }

    const usedTm = sisip && sisip.isJtmSupport === false ? 0 : baseHostTm;
    const rem = Math.max(0, maxJtr - usedJtr);

    if (
      rem < worstRemaining ||
      (rem === worstRemaining && maxJtr < bottleneckMaxJtr)
    ) {
      worstRemaining = rem;
      bottleneckPoleIdx = pi;
      bottleneckMaxJtr = maxJtr;
      bottleneckMaxTm = maxTm;
      bottleneckUsedJtr = usedJtr;
      bottleneckUsedTm = usedTm;
      bottleneckSpecLabel = `${pHeight}m / ${pDaN} daN`;
      bottleneckRuleSummary = ruleDesc;
    }
  }

  return {
    maxJtrAllowed: bottleneckMaxJtr,
    maxTmAllowed: bottleneckMaxTm,
    maxExistingJtr: bottleneckUsedJtr,
    maxExistingTm: bottleneckUsedTm,
    remainingJtrSlots: worstRemaining === Infinity ? 0 : worstRemaining,
    bottleneckPoleIdx,
    bottleneckSpecLabel,
    ruleSummary: bottleneckRuleSummary,
  };
}

export interface BuildUnderbuildLayerParams {
  id: number;
  hostLayer: Pick<
    NetworkLayer,
    "id" | "label" | "poles" | "line" | "jarakGawang" | "tinggiTiang" | "materialTiang" | "kekuatanTiang"
  >;
  startPoleIdx: number;
  endPoleIdx: number;
  statusJaringan: "Perluasan" | "Existing";
  kondukturUkuran: number;
  circuits: 1 | 2 | 3;
  offsetSide: number;
  label?: string;
}

/**
 * Membentuk NetworkLayer khusus Underbuild SKUTR yang menumpang pada rentang tiang layer host.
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
  const defaultLabel = `Underbuild SKUTR (${params.hostLayer.label} T${tStart}–T${tEnd})`;

  return {
    id: params.id,
    label: (params.label || "").trim() || defaultLabel,
    poles: geom.poles,
    line: geom.line,
    jenisJaringan: "SKUTR",
    statusJaringan: params.statusJaringan,
    offsetSide: params.offsetSide,
    jarakGawang: params.hostLayer.jarakGawang || 40,
    tinggiTiang: params.hostLayer.tinggiTiang || 9,
    materialTiang: params.hostLayer.materialTiang || "Beton",
    kekuatanTiang: params.hostLayer.kekuatanTiang || 200,
    rabCategory: "JTR",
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
