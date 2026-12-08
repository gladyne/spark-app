import * as turf from "@turf/turf";
import { haversineMeters } from "./geo";

export interface PoleTypeResult {
  short: string;
  long: string;
}

/** Menghitung tipe konstruksi per tiang untuk satu layer jaringan. */
export function computePoleTypes(
  poles: [number, number][],
  jenisJaringan: string,
  konstruksiOverrides: Record<number, string>,
  junctionBranchIdxs: Set<number>,  // indeks tiang di layer INI yang merupakan titik sambung ke layer lain
  junctionHostIdxs?: Set<number>    // indeks tiang host di layer INI yang menerima cabang junction
): PoleTypeResult[] {
  const n = poles.length;

  // Kumulatif jarak untuk SKUTM
  const skutmCumDists: number[] = [];
  if (jenisJaringan === "SKUTM" && n > 0) {
    skutmCumDists[0] = 0;
    for (let i = 1; i < n; i++) {
      skutmCumDists[i] = skutmCumDists[i - 1] + haversineMeters(poles[i-1][0], poles[i-1][1], poles[i][0], poles[i][1]);
    }
  }

  return poles.map((pos, idx) => {
    const isLast = idx === n - 1;
    const ptCurrent = turf.point([pos[1], pos[0]]);

    let maxSpan = 0;
    if (idx < n - 1) maxSpan = Math.max(maxSpan, turf.distance(ptCurrent, turf.point([poles[idx + 1][1], poles[idx + 1][0]]), { units: "meters" }));
    if (idx > 0) maxSpan = Math.max(maxSpan, turf.distance(ptCurrent, turf.point([poles[idx - 1][1], poles[idx - 1][0]]), { units: "meters" }));

    let angle = 0;
    if (idx > 0 && idx < n - 1) {
      const b1 = turf.bearing(turf.point([poles[idx - 1][1], poles[idx - 1][0]]), ptCurrent);
      const b2 = turf.bearing(ptCurrent, turf.point([poles[idx + 1][1], poles[idx + 1][0]]));
      let raw = b2 - b1;
      if (raw > 180) raw -= 360;
      else if (raw <= -180) raw += 360;
      angle = Math.abs(raw);
    }

    let short = ""; let long = "";

    if (jenisJaringan.includes("SKUTR") || jenisJaringan.includes("Underbuild")) {
      long = "Suspension Assy (S)"; short = "S";
      if (idx === 0) { long = "Fix Dead End (FDE)"; short = "FDE"; }
      else if (isLast) { long = "Bundle End Protect + FDE (BDL+DE)"; short = "BDL+DE"; }
      else if (angle > 15) { long = `Large Angle Assy (LA) - Belok ${angle.toFixed(1)}°`; short = "LA"; }
    } else if (jenisJaringan.includes("SUTM")) {
      long = "A1 (Lurus)"; short = "A1";
      // Titik sambung junction mendapat A3 Branch — lebih prioritas dari A3 Pole endpoint
      if (junctionBranchIdxs.has(idx) || junctionHostIdxs?.has(idx)) { long = "A3 Branch (Tiang Cabang)"; short = "A3 Branch"; }
      else if (idx === 0 || isLast) { long = "A3 Pole (Tiang Ujung)"; short = "A3 Pole"; }
      else {
        if (angle > 30) { long = `2xA3 (Belok ${angle.toFixed(1)}°)`; short = "2xA3"; }
        else if (angle >= 10 && angle <= 30) { long = `A2 (Belok ${angle.toFixed(1)}°)`; short = "A2"; }
        if ((idx + 1) % 10 === 0) { long = "A3 (Tiang Tarik)"; short = "A3"; }
      }
      if (maxSpan >= 70) { long = "B3 (Span >= 70m)"; short = "B3"; }
    } else if (jenisJaringan === "SKTM" || jenisJaringan === "SKTR") {
      if (idx === 0 || isLast) { short = "TRM"; long = "Terminasi"; }
      else { short = "JNT"; long = "Jointing"; }
    } else if (jenisJaringan === "SKUTM") {
      if (idx === 0 || isLast) { short = "Trm"; long = "Terminasi"; }
      else {
        const cumDist = skutmCumDists[idx] ?? 0;
        const mod1000 = cumDist % 1000;
        const mod500 = cumDist % 500;
        if (mod1000 < 25 || mod1000 > 975) { short = "2xTrm"; long = "2× Terminasi"; }
        else if (mod500 < 25 || mod500 > 475) { short = "Trm"; long = "Terminasi"; }
        else if (angle > 75) { short = "2xTrm"; long = `2× Terminasi (Belok ${angle.toFixed(1)}°)`; }
        else if (angle > 5) { short = "LA"; long = `LA (Belok ${angle.toFixed(1)}°)`; }
        else { short = "S"; long = "Suspension (S)"; }
      }
    }

    const override = konstruksiOverrides[idx];
    if (override) { short = override; long = override; }

    return { short, long };
  });
}

/** Menghitung indeks tiang yang mendapat Arrester (JTM/SKUTM) atau Grounding/Arde (JTR). */
export function computeGroundedIndices(
  poles: [number, number][],
  poleTypes: PoleTypeResult[]
): Set<number> {
  const groundedIndices = new Set<number>();
  const lastIdx = poles.length - 1;
  if (poles.length === 0) return groundedIndices;

  groundedIndices.add(lastIdx);
  let nextTarget = 9;
  while (nextTarget < lastIdx) {
    let gi = nextTarget;
    const isStraight = (i: number) => poleTypes[i]?.short === "S" || poleTypes[i]?.short === "A1";
    if (!isStraight(gi)) {
      let si = nextTarget - 1;
      while (si > 0 && !isStraight(si) && poleTypes[si]?.short !== "FDE" && poleTypes[si]?.short !== "A3") {
        si--;
      }
      gi = si > 0 ? si : nextTarget - 1;
    }
    if (lastIdx - gi >= 5) groundedIndices.add(gi);
    nextTarget += 10;
  }
  return groundedIndices;
}

/** Menghitung rekap tipe konstruksi (count per tipe) dari array poles. */
export function countPoleTypes(
  poles: [number, number][],
  jenisJaringan: string,
  konstruksiOverrides: Record<number, string>,
  junctionBranchIdxs: Set<number>,
  junctionHostIdxs?: Set<number>,
  suppressedIdxs?: Set<number>
): Record<string, { long: string; count: number }> {
  const types = computePoleTypes(poles, jenisJaringan, konstruksiOverrides, junctionBranchIdxs, junctionHostIdxs);
  const map: Record<string, { long: string; count: number }> = {};
  types.forEach(({ short, long }, idx) => {
    if (suppressedIdxs?.has(idx)) return;
    const key = short || "—";
    if (!map[key]) map[key] = { long: long || "—", count: 0 };
    map[key].count++;
  });
  return map;
}

export interface JunctionLayerLike {
  id: number;
  poles: [number, number][];
  jenisJaringan: string;
  statusJaringan?: string;
  konstruksiOverrides?: Record<number, string>;
  sisipPoles?: Record<number, { material: string; tinggi: number; daN?: number }>;
}

export interface JunctionDisplayParts {
  fullCode: string;
  /** Bagian konstruksi eksisting yang tidak dihitung material baru (hitam), misal "LA" pada "LA+FDE". */
  existingPart: string;
  /** Bagian konstruksi baru hasil sambungan/perluasan (merah/oranye), misal "FDE" pada "LA+FDE". */
  newPart: string;
}

const KNOWN_TAP_SUFFIX_RE = /^(.*)\+(FDE|BDL\+DE|LA|S|A3 Branch|A3 Pole|2xA3|A3|A2|A1|B3|2xTrm|Trm|TRM|JNT)$/i;

/**
 * Memecah label konstruksi pada tiang host junction menjadi bagian eksisting (hitam) vs baru (merah)
 * agar konsisten antara label visual (LA hitam + FDE merah) dan penghitungan material baru.
 */
export function resolveHostJunctionDisplayParts(
  layer: JunctionLayerLike,
  idx: number,
  baseCode: string,
  allLayers: JunctionLayerLike[],
  junctions: { hostLayerId: number; hostPoleIdx: number; branchLayerId: number; branchPoleIdx: number }[]
): JunctionDisplayParts {
  const isExistLayer = Boolean(layer.statusJaringan?.toLowerCase().includes("exist"));
  const poleIsExisting = isExistLayer && !layer.sisipPoles?.[idx];
  const manualOverride = layer.konstruksiOverrides?.[idx];

  const hostJunctions = junctions.filter(
    (j) => j.hostLayerId === layer.id && j.hostPoleIdx === idx
  );

  const getBranchPart = (j: { branchLayerId: number; branchPoleIdx: number }) => {
    const bLayer = allLayers.find((l) => l.id === j.branchLayerId);
    if (!bLayer || bLayer.poles.length === 0) return { code: "", isExisting: false };
    const bManual = bLayer.konstruksiOverrides?.[j.branchPoleIdx];
    const bTypes = computePoleTypes(
      bLayer.poles,
      bLayer.jenisJaringan,
      bLayer.konstruksiOverrides ?? {},
      new Set(),
      new Set()
    );
    const code = bManual || bTypes[j.branchPoleIdx]?.short || "";
    const bExist = Boolean(bLayer.statusJaringan?.toLowerCase().includes("exist")) && !bLayer.sisipPoles?.[j.branchPoleIdx];
    return { code, isExisting: bExist };
  };

  if (manualOverride) {
    if (!poleIsExisting) {
      return { fullCode: manualOverride, existingPart: "", newPart: manualOverride };
    }
    const m = manualOverride.match(KNOWN_TAP_SUFFIX_RE);
    if (m && manualOverride.toUpperCase() !== "BDL+DE") {
      return { fullCode: manualOverride, existingPart: m[1], newPart: m[2] };
    }
    return { fullCode: manualOverride, existingPart: manualOverride, newPart: "" };
  }

  if (hostJunctions.length === 0) {
    return poleIsExisting
      ? { fullCode: baseCode, existingPart: baseCode, newPart: "" }
      : { fullCode: baseCode, existingPart: "", newPart: baseCode };
  }

  const branchInfos = hostJunctions.map(getBranchPart).filter((b) => Boolean(b.code));
  if (layer.jenisJaringan.includes("SUTM")) {
    const hasNew = branchInfos.some((b) => !b.isExisting);
    if (!poleIsExisting || hasNew) {
      return { fullCode: "A3 Branch", existingPart: "", newPart: "A3 Branch" };
    }
    return { fullCode: "A3 Branch", existingPart: "A3 Branch", newPart: "" };
  }

  if (!poleIsExisting) {
    const allParts = [baseCode, ...branchInfos.map((b) => b.code)].filter(Boolean).join("+");
    return { fullCode: allParts, existingPart: "", newPart: allParts };
  }

  const existingParts = [
    baseCode,
    ...branchInfos.filter((b) => b.isExisting).map((b) => b.code),
  ].filter(Boolean);
  const newParts = branchInfos.filter((b) => !b.isExisting).map((b) => b.code);

  const existingPart = existingParts.join("+");
  const newPart = newParts.join("+");
  const fullCode = [existingPart, newPart].filter(Boolean).join("+");
  return { fullCode, existingPart, newPart };
}

/**
 * Menghitung konstruksi gabungan pada tiang host junction agar konsisten di Peta, Skematik, dan Export PDF:
 * - SUTM -> "A3 Branch" (sesuai override bila ada)
 * - SKUTR / Underbuild / lainnya -> menggabungkan konstruksi host + konstruksi cabang (misal "S+FDE", "LA+FDE")
 */
export function resolveHostJunctionDisplayCode(
  layer: JunctionLayerLike,
  idx: number,
  baseCode: string,
  allLayers: JunctionLayerLike[],
  junctions: { hostLayerId: number; hostPoleIdx: number; branchLayerId: number; branchPoleIdx: number }[]
): string {
  return resolveHostJunctionDisplayParts(layer, idx, baseCode, allLayers, junctions).fullCode;
}
