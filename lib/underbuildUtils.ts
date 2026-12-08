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

  // Petakan tiap tiang host [0..n-1] secara monoton sepanjang baseLine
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
      // Jika sudah sangat dekat (< 1m) dengan vertex rute, berhenti awal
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
  circuits: 1 | 2;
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
