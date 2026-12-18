import * as turf from "@turf/turf";
import { getPortalTravesMode } from "./garduPortal";
import { haversineMeters } from "./geo";

export function isDualSutmSkutr(jenisJaringan: string): boolean {
  return (
    jenisJaringan.includes("SUTM") &&
    (jenisJaringan.includes("SKUTR") || jenisJaringan.includes("Underbuild"))
  );
}

export interface SisipPoleSupportLike {
  tinggi: number;
  isJtmSupport?: boolean;
}

/**
 * Menentukan apakah satu titik tiang mampu menopang jaringan Tegangan Menengah (SUTM/SKUTM).
 * Tiang sisipan < 11m (misal 7m/9m) adalah tiang TR dan tidak pernah memakai konstruksi JTM.
 */
export function poleSupportsJtm(
  jenisJaringan: string,
  sisipCfg?: SisipPoleSupportLike
): boolean {
  const hasJtm = jenisJaringan.includes("SUTM") || jenisJaringan === "SKUTM";
  if (!hasJtm) return false;
  if (!sisipCfg) return true;
  return sisipCfg.tinggi >= 11 && sisipCfg.isJtmSupport !== false;
}

const JTM_CODE_RE = /^(2x)?(A[123]|B3)(\s+(Pole|Branch))?$/i;

/**
 * Memecah string override konstruksi menjadi komponen JTM (sisi atas) dan JTR/SKUTR (sisi bawah).
 * Mendukung format gabungan "A2||FDE" maupun nilai tunggal legacy ("A2" atau "FDE").
 */
export function parseDualKonstruksiOverride(
  jenisJaringan: string,
  rawOverride?: string
): { jtmOverride?: string; jtrOverride?: string } {
  const raw = (rawOverride || "").trim();
  if (!raw) return {};

  if (raw.includes("||")) {
    const [tmPart, trPart] = raw.split("||");
    return {
      jtmOverride: tmPart.trim() || undefined,
      jtrOverride: trPart.trim() || undefined,
    };
  }

  if (isDualSutmSkutr(jenisJaringan)) {
    if (JTM_CODE_RE.test(raw)) return { jtmOverride: raw };
    return { jtrOverride: raw };
  }

  if (jenisJaringan.includes("SUTM")) return { jtmOverride: raw };
  return { jtrOverride: raw };
}

/**
 * Menggabungkan override JTM dan JTR menjadi satu nilai `konstruksiOverrides[idx]`.
 */
export function formatDualKonstruksiOverride(
  jtmOverride?: string,
  jtrOverride?: string
): string | undefined {
  const tm = (jtmOverride || "").trim();
  const tr = (jtrOverride || "").trim();
  if (!tm && !tr) return undefined;
  if (tm && tr) return `${tm}||${tr}`;
  return tm || tr;
}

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

    const rawOv = konstruksiOverrides[idx];
    const override = isDualSutmSkutr(jenisJaringan)
      ? parseDualKonstruksiOverride(jenisJaringan, rawOv).jtrOverride
      : rawOv;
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

export function isStatusExisting(status?: string): boolean {
  const s = (status || "").toLowerCase();
  return s.includes("exist") || s.includes("eksist");
}

export function layerHasJtm(jenisJaringan: string): boolean {
  return (
    jenisJaringan.includes("SUTM") ||
    jenisJaringan === "SKUTM" ||
    jenisJaringan === "SKTM"
  );
}

export function isJtmJunctionBranch(
  layer: { jenisJaringan: string; sisipPoles?: Record<number, SisipPoleSupportLike> } | undefined,
  poleIdx: number
): boolean {
  if (!layer) return false;
  return layerHasJtm(layer.jenisJaringan) && poleSupportsJtm(layer.jenisJaringan, layer.sisipPoles?.[poleIdx]);
}

export function filterJtmJunctionSets<
  T extends { hostLayerId: number; hostPoleIdx: number; branchLayerId: number; branchPoleIdx: number }
>(
  targetLayerId: number,
  junctions: T[],
  allLayers: { id: number; jenisJaringan: string; sisipPoles?: Record<number, SisipPoleSupportLike> }[]
): { branchIdxs: Set<number>; hostIdxs: Set<number> } {
  const layerMap = new Map(allLayers.map((l) => [l.id, l]));
  const branchIdxs = new Set<number>();
  const hostIdxs = new Set<number>();
  for (const j of junctions) {
    const hLayer = layerMap.get(j.hostLayerId);
    const bLayer = layerMap.get(j.branchLayerId);
    if (!isJtmJunctionBranch(hLayer, j.hostPoleIdx) || !isJtmJunctionBranch(bLayer, j.branchPoleIdx)) {
      continue;
    }
    if (j.branchLayerId === targetLayerId) branchIdxs.add(j.branchPoleIdx);
    if (j.hostLayerId === targetLayerId) hostIdxs.add(j.hostPoleIdx);
  }
  return { branchIdxs, hostIdxs };
}

export interface JunctionLayerLike {
  id: number;
  poles: [number, number][];
  jenisJaringan: string;
  statusJaringan?: string;
  konstruksiOverrides?: Record<number, string>;
  sisipPoles?: Record<number, { material: string; tinggi: number; daN?: number; kekuatan?: number; isJtmSupport?: boolean }>;
}

export interface SameTypeJunctionMerge {
  /** Konstruksi tunggal tiang host bila sambungan tipe sama (bukan cabang) digabung */
  mergedCode: string | null;
  /** Kunci `${branchLayerId}-${branchPoleIdx}` sambungan yang digabung (tidak ditambah konstruksi cabang) */
  mergedKeys: Set<string>;
  /** Masih ada cabang sungguhan (arah berbeda / tipe berbeda) di tiang ini */
  hasRealBranch: boolean;
}

function bearingDeg(a: [number, number], b: [number, number]): number {
  return turf.bearing(turf.point([a[1], a[0]]), turf.point([b[1], b[0]]));
}

function bearingDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Sambungan dua jaringan TIPE & STATUS SAMA (Baru–Baru / Existing–Existing) di satu tiang
 * yang bukan percabangan → cukup SATU konstruksi:
 * - Sambung lurus (ujung host bertemu ujung jaringan lain): konstruksi dihitung seolah satu
 *   jaringan menerus (mis. S / LA, A1 / A2 / 2xA3 / B3 sesuai sudut & gawang).
 * - Menumpuk di jalur yang sama (arah cabang berimpit dengan jalur host): konstruksi host saja.
 * Cabang sungguhan (arah berbeda) atau tipe/status berbeda tetap digabung seperti biasa.
 */
export function resolveSameTypeJunctionMerge(
  hostLayer: JunctionLayerLike & { underbuildHost?: unknown },
  hostIdx: number,
  allLayers: (JunctionLayerLike & { underbuildHost?: unknown })[],
  junctions: { hostLayerId: number; hostPoleIdx: number; branchLayerId: number; branchPoleIdx: number }[]
): SameTypeJunctionMerge {
  const result: SameTypeJunctionMerge = { mergedCode: null, mergedKeys: new Set(), hasRealBranch: false };
  const hostJ = junctions.filter((j) => j.hostLayerId === hostLayer.id && j.hostPoleIdx === hostIdx);
  const P = hostLayer.poles[hostIdx];
  if (hostJ.length === 0 || !P) return result;
  const hostNbs = [hostIdx - 1, hostIdx + 1]
    .filter((i) => i >= 0 && i < hostLayer.poles.length)
    .map((i) => hostLayer.poles[i]);
  const hostExist = isStatusExisting(hostLayer.statusJaringan) && !hostLayer.sisipPoles?.[hostIdx];
  const hostSimple = !isDualSutmSkutr(hostLayer.jenisJaringan) && !hostLayer.underbuildHost;
  let continuationCode: string | null = null;

  for (const j of hostJ) {
    const b = allLayers.find((l) => l.id === j.branchLayerId);
    const key = `${j.branchLayerId}-${j.branchPoleIdx}`;
    if (!b || b.poles.length < 2 || !hostSimple) {
      result.hasRealBranch = true;
      continue;
    }
    const bExist = isStatusExisting(b.statusJaringan) && !b.sisipPoles?.[j.branchPoleIdx];
    const sameType =
      b.jenisJaringan === hostLayer.jenisJaringan &&
      bExist === hostExist &&
      !isDualSutmSkutr(b.jenisJaringan) &&
      !b.underbuildHost;
    const bIdx = j.branchPoleIdx;
    const bIsEnd = bIdx === 0 || bIdx === b.poles.length - 1;
    if (!sameType || !bIsEnd) {
      result.hasRealBranch = true;
      continue;
    }
    const bNb = bIdx === 0 ? b.poles[1] : b.poles[bIdx - 1];
    const bBear = bearingDeg(P, bNb);
    const overlapsHost = hostNbs.some((h) => bearingDiff(bearingDeg(P, h), bBear) <= 15);
    if (overlapsHost) {
      result.mergedKeys.add(key);
      continue;
    }
    if (hostNbs.length === 1) {
      // Ujung host bertemu ujung jaringan lain → satu jaringan menerus
      const merged = computePoleTypes([hostNbs[0], P, bNb], hostLayer.jenisJaringan, {}, new Set(), new Set());
      continuationCode = merged[1]?.short || null;
      result.mergedKeys.add(key);
      continue;
    }
    result.hasRealBranch = true;
  }

  if (result.mergedKeys.size > 0) {
    result.mergedCode =
      continuationCode ??
      computePoleTypes(hostLayer.poles, hostLayer.jenisJaringan, hostLayer.konstruksiOverrides ?? {}, new Set(), new Set())[hostIdx]
        ?.short ??
      null;
  }
  return result;
}

export interface JunctionDisplayParts {
  fullCode: string;
  /** Bagian konstruksi eksisting yang tidak dihitung material baru (hitam), misal "LA" pada "LA+FDE". */
  existingPart: string;
  /** Bagian konstruksi baru hasil sambungan/perluasan (merah/oranye), misal "FDE" pada "LA+FDE". */
  newPart: string;
}

const KNOWN_TAP_SUFFIX_RE = /^(.*)\+(FDE|BDL\+DE|LA|S|A3 Branch|A3 Pole|2xA3|A3|A2|A1|B3|2xTrm|Trm|TRM|JNT)$/i;

/** Memecah kode konstruksi gabungan pada tiang eksisting (misal "S+FDE") menjadi bagian lama & baru. */
export function splitExistingNewKonstruksi(code: string): {
  existingPart: string;
  newPart: string;
} {
  const trimmed = (code || "").trim();
  if (!trimmed) return { existingPart: "", newPart: "" };
  if (trimmed.toUpperCase() === "BDL+DE") {
    return { existingPart: trimmed, newPart: "" };
  }
  const m = trimmed.match(KNOWN_TAP_SUFFIX_RE);
  if (m) {
    return { existingPart: m[1], newPart: m[2] };
  }
  return { existingPart: trimmed, newPart: "" };
}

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
  const isExistLayer = isStatusExisting(layer.statusJaringan);
  const sisipCfg = layer.sisipPoles?.[idx];
  const poleIsExisting = isExistLayer && !sisipCfg;
  const allowJtm = poleSupportsJtm(layer.jenisJaringan, sisipCfg);
  const parsedManual = parseDualKonstruksiOverride(layer.jenisJaringan, layer.konstruksiOverrides?.[idx]);
  const manualOverride = isDualSutmSkutr(layer.jenisJaringan)
    ? (allowJtm ? parsedManual.jtmOverride : parsedManual.jtrOverride)
    : layer.konstruksiOverrides?.[idx];

  // Sambungan tipe sama yang bukan cabang → satu konstruksi (tidak ditambah konstruksi cabang)
  const sameTypeMerge = resolveSameTypeJunctionMerge(layer, idx, allLayers, junctions);
  const hostJunctions = junctions.filter(
    (j) =>
      j.hostLayerId === layer.id &&
      j.hostPoleIdx === idx &&
      !sameTypeMerge.mergedKeys.has(`${j.branchLayerId}-${j.branchPoleIdx}`)
  );
  if (sameTypeMerge.mergedCode && !(layer.jenisJaringan.includes("SUTM") && sameTypeMerge.hasRealBranch)) {
    baseCode = sameTypeMerge.mergedCode;
  }

  const getBranchPart = (j: { branchLayerId: number; branchPoleIdx: number }) => {
    const bLayer = allLayers.find((l) => l.id === j.branchLayerId);
    if (!bLayer || bLayer.poles.length === 0) return { code: "", isExisting: false, isJtmBranch: false };
    const bManual = bLayer.konstruksiOverrides?.[j.branchPoleIdx];
    const bTypes = computePoleTypes(
      bLayer.poles,
      bLayer.jenisJaringan,
      bLayer.konstruksiOverrides ?? {},
      new Set(),
      new Set()
    );
    const code = bManual || bTypes[j.branchPoleIdx]?.short || "";
    const bExist = isStatusExisting(bLayer.statusJaringan) && !bLayer.sisipPoles?.[j.branchPoleIdx];
    const isJtmBranch = isJtmJunctionBranch(bLayer, j.branchPoleIdx);
    return { code, isExisting: bExist, isJtmBranch };
  };

  if (manualOverride) {
    if (!poleIsExisting) {
      return { fullCode: manualOverride, existingPart: "", newPart: manualOverride };
    }
    const { existingPart, newPart } = splitExistingNewKonstruksi(manualOverride);
    return { fullCode: manualOverride, existingPart, newPart };
  }

  if (hostJunctions.length === 0) {
    return poleIsExisting
      ? { fullCode: baseCode, existingPart: baseCode, newPart: "" }
      : { fullCode: baseCode, existingPart: "", newPart: baseCode };
  }

  const branchInfos = hostJunctions.map(getBranchPart).filter((b) => Boolean(b.code));
  const hasJtmBranch = branchInfos.some((b) => b.isJtmBranch);
  if (layer.jenisJaringan.includes("SUTM") && allowJtm && hasJtmBranch) {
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

export interface AffiliatedKonstruksiLayerLike {
  id: number;
  label: string;
  poles: [number, number][];
  jenisJaringan: string;
  statusJaringan: string;
  konstruksiOverrides?: Record<number, string>;
  gardus?: Record<
    number,
    {
      jenis: "Cantol" | "Portal";
      status?: "Baru" | "Existing";
      namaGardu?: string;
      pole2Konstruksi?: string;
      portalTraves?: 1 | 2;
    }
  >;
  sisipPoles?: Record<number, { material?: string; tinggi: number; kekuatan?: number; daN?: number; isJtmSupport?: boolean }>;
  underbuildHost?: {
    hostLayerId: number;
    startPoleIdx: number;
    endPoleIdx: number;
    circuits?: 1 | 2 | 3;
  };
}

export interface AffiliatedKonstruksiEntry {
  key: string;
  targetLayerId: number;
  targetPoleIdx: number;
  role: "tm" | "tr" | "single" | "gardu-pole2";
  badge: string;
  layerLabel: string;
  parentJenisJaringan: string;
  jenisJaringan: string;
  computedShort: string;
  computedLong: string;
  overrideValue: string | undefined;
}

/**
 * Mengumpulkan seluruh konstruksi yang menempel pada satu titik tiang fisik:
 * - Sisi atas (SUTM) dan sisi bawah (SKUTR) bila jaringan bertipe ganda (SUTM + SKUTR),
 * - Seluruh layer Underbuild yang menumpang pada tiang host ini,
 * - Seluruh ujung jaringan cabang/host yang tersambung melalui junction di titik ini.
 */
export function buildAffiliatedKonstruksiEntries(params: {
  targetLayerId: number;
  targetPoleIdx: number;
  allLayers: AffiliatedKonstruksiLayerLike[];
  resolvedJunctions: { hostLayerId: number; hostPoleIdx: number; branchLayerId: number; branchPoleIdx: number }[];
}): AffiliatedKonstruksiEntry[] {
  const { targetLayerId, targetPoleIdx, allLayers, resolvedJunctions } = params;
  const clicked = allLayers.find((l) => l.id === targetLayerId);
  if (!clicked || !clicked.poles[targetPoleIdx]) return [];

  let physicalLayer = clicked;
  let physicalIdx = targetPoleIdx;
  if (clicked.underbuildHost) {
    const host = allLayers.find((l) => l.id === clicked.underbuildHost!.hostLayerId);
    if (host) {
      const step = clicked.underbuildHost.endPoleIdx >= clicked.underbuildHost.startPoleIdx ? 1 : -1;
      const mappedIdx = clicked.underbuildHost.startPoleIdx + step * targetPoleIdx;
      if (mappedIdx >= 0 && mappedIdx < host.poles.length) {
        physicalLayer = host;
        physicalIdx = mappedIdx;
      }
    }
  }

  const entries: AffiliatedKonstruksiEntry[] = [];
  const seenKeys = new Set<string>();

  const getLayerJuncSets = (layerId: number) => {
    const branchIdxs = new Set<number>();
    const hostIdxs = new Set<number>();
    resolvedJunctions.forEach((j) => {
      if (j.branchLayerId === layerId) branchIdxs.add(j.branchPoleIdx);
      if (j.hostLayerId === layerId) hostIdxs.add(j.hostPoleIdx);
    });
    return { branchIdxs, hostIdxs };
  };

  const pushLayerPoleEntries = (
    layer: AffiliatedKonstruksiLayerLike,
    idx: number,
    badgePrefix: string
  ) => {
    if (idx < 0 || idx >= layer.poles.length) return;
    const { branchIdxs, hostIdxs } = getLayerJuncSets(layer.id);
    const jtmJunc = filterJtmJunctionSets(layer.id, resolvedJunctions, allLayers);
    const rawOv = layer.konstruksiOverrides?.[idx];
    const sisipCfg = layer.sisipPoles?.[idx];
    const grd = layer.gardus?.[idx];
    const allowJtm = poleSupportsJtm(layer.jenisJaringan, sisipCfg);
    const portalMode = grd?.jenis === "Portal" ? getPortalTravesMode(grd) : 1;
    const garduPole1Prefix = grd
      ? grd.jenis === "Portal"
        ? portalMode === 2
          ? "Traves Tiang #1 (Portal)"
          : "Gardu Portal • 1 Traves"
        : "Tiang Gardu (Cantol)"
      : "";
    const resolvedPrefix = [badgePrefix, garduPole1Prefix].filter(Boolean).join(" • ");
    const pushPortalPole2Entry = (defaultJenis: string) => {
      if (badgePrefix || grd?.jenis !== "Portal") return;
      // 1 Traves: kedua tiang memakai satu traves → tidak ada konstruksi Tiang 2 terpisah
      if (getPortalTravesMode(grd) !== 2) return;
      const p2Key = `${layer.id}:${idx}:gardu-pole2`;
      if (seenKeys.has(p2Key)) return;
      seenKeys.add(p2Key);
      entries.push({
        key: p2Key,
        targetLayerId: layer.id,
        targetPoleIdx: idx,
        role: "gardu-pole2",
        badge: "Traves Tiang #2 (Portal)",
        layerLabel: layer.label,
        parentJenisJaringan: layer.jenisJaringan,
        jenisJaringan: defaultJenis,
        computedShort: "(Sesuai T1)",
        computedLong: "Ikuti Tiang #1 atau pilih konstruksi khusus",
        overrideValue: grd.pole2Konstruksi,
      });
    };

    if (isDualSutmSkutr(layer.jenisJaringan)) {
      const parsed = parseDualKonstruksiOverride(layer.jenisJaringan, rawOv);
      const tmTypes = allowJtm ? computePoleTypes(layer.poles, "SUTM", {}, jtmJunc.branchIdxs, jtmJunc.hostIdxs) : null;
      const trTypes = computePoleTypes(layer.poles, "SKUTR", {}, branchIdxs, hostIdxs);
      const tmRes = tmTypes?.[idx] ?? { short: "A1", long: "A1" };
      const trRes = trTypes[idx] ?? { short: "S", long: "Suspension Assy (S)" };

      const tmKey = `${layer.id}:${idx}:tm`;
      if (allowJtm && !seenKeys.has(tmKey)) {
        seenKeys.add(tmKey);
        entries.push({
          key: tmKey,
          targetLayerId: layer.id,
          targetPoleIdx: idx,
          role: "tm",
          badge: resolvedPrefix ? `${resolvedPrefix} • Sisi Atas (SUTM)` : "Sisi Atas • JTM (SUTM)",
          layerLabel: layer.label,
          parentJenisJaringan: layer.jenisJaringan,
          jenisJaringan: "SUTM",
          computedShort: tmRes.short,
          computedLong: tmRes.long,
          overrideValue: parsed.jtmOverride,
        });
      }

      const trKey = `${layer.id}:${idx}:tr`;
      if (!seenKeys.has(trKey)) {
        seenKeys.add(trKey);
        entries.push({
          key: trKey,
          targetLayerId: layer.id,
          targetPoleIdx: idx,
          role: "tr",
          badge: resolvedPrefix
            ? `${resolvedPrefix} • Sisi Bawah (SKUTR)`
            : allowJtm
            ? "Sisi Bawah • JTR (SKUTR)"
            : `Sisip ${sisipCfg?.tinggi ?? 9}m • JTR (SKUTR)`,
          layerLabel: layer.label,
          parentJenisJaringan: layer.jenisJaringan,
          jenisJaringan: "SKUTR",
          computedShort: trRes.short,
          computedLong: trRes.long,
          overrideValue: parsed.jtrOverride,
        });
      }
      pushPortalPole2Entry(allowJtm ? "SUTM" : "SKUTR");
      return;
    }

    const effectiveJenis = sisipCfg && !allowJtm && (layer.jenisJaringan.includes("SUTM") || layer.jenisJaringan === "SKUTM")
      ? "SKUTR"
      : layer.jenisJaringan;
    const useJtmSets = layerHasJtm(effectiveJenis);
    const types = computePoleTypes(
      layer.poles,
      effectiveJenis,
      {},
      useJtmSets ? jtmJunc.branchIdxs : branchIdxs,
      useJtmSets ? jtmJunc.hostIdxs : hostIdxs
    );
    const res = types[idx] ?? (grd ? { short: "A1", long: "Tiang Gardu" } : undefined);
    if (!res?.short) return;
    const singleKey = `${layer.id}:${idx}:single`;
    if (seenKeys.has(singleKey)) return;
    seenKeys.add(singleKey);
    entries.push({
      key: singleKey,
      targetLayerId: layer.id,
      targetPoleIdx: idx,
      role: "single",
      badge: resolvedPrefix || (sisipCfg && !allowJtm ? `Sisip ${sisipCfg.tinggi}m • JTR (SKUTR)` : layer.jenisJaringan),
      layerLabel: layer.label,
      parentJenisJaringan: layer.jenisJaringan,
      jenisJaringan: effectiveJenis,
      computedShort: res.short,
      computedLong: res.long,
      overrideValue: rawOv,
    });
    pushPortalPole2Entry(effectiveJenis);
  };

  const pushUnderbuildsOnHost = (host: AffiliatedKonstruksiLayerLike, hostIdx: number) => {
    allLayers.forEach((ub) => {
      if (!ub.underbuildHost || ub.underbuildHost.hostLayerId !== host.id) return;
      const startIdx = ub.underbuildHost.startPoleIdx;
      const endIdx = ub.underbuildHost.endPoleIdx;
      const lo = Math.min(startIdx, endIdx);
      const hi = Math.max(startIdx, endIdx);
      if (hostIdx < lo || hostIdx > hi) return;
      const step = endIdx >= startIdx ? 1 : -1;
      const ubIdx = (hostIdx - startIdx) * step;
      if (ubIdx < 0 || ubIdx >= ub.poles.length) return;
      const isExistUb = (ub.statusJaringan || "").toLowerCase().includes("exist");
      const circuits = ub.underbuildHost.circuits ?? 1;
      const badge = `${isExistUb ? "Underbuild Existing" : "Underbuild Baru"} • ${ub.jenisJaringan}${circuits > 1 ? ` (${circuits}x)` : ""}`;
      pushLayerPoleEntries(ub, ubIdx, badge);
    });
  };

  pushLayerPoleEntries(physicalLayer, physicalIdx, "");
  pushUnderbuildsOnHost(physicalLayer, physicalIdx);

  resolvedJunctions.forEach((j) => {
    if (j.hostLayerId === physicalLayer.id && j.hostPoleIdx === physicalIdx) {
      const br = allLayers.find((l) => l.id === j.branchLayerId);
      if (br && !br.underbuildHost) {
        pushLayerPoleEntries(br, j.branchPoleIdx, `Cabang Tersambung • ${br.jenisJaringan}`);
      }
    } else if (j.branchLayerId === physicalLayer.id && j.branchPoleIdx === physicalIdx) {
      const host = allLayers.find((l) => l.id === j.hostLayerId);
      if (host && !host.underbuildHost) {
        pushLayerPoleEntries(host, j.hostPoleIdx, `Jaringan Induk • ${host.jenisJaringan}`);
        pushUnderbuildsOnHost(host, j.hostPoleIdx);
      }
    }
  });

  return entries;
}

/**
 * Menggabungkan perubahan dari beberapa entri KonstruksiModal menjadi peta update per layerId & poleIdx.
 */
export function buildUpdatedOverridesPerLayer(
  entries: AffiliatedKonstruksiEntry[],
  valuesByKey: Record<string, string | undefined>
): Map<number, Record<number, string | undefined>> {
  const byLayerPole = new Map<string, { layerId: number; poleIdx: number; parentJenis: string; tm?: string; tr?: string; single?: string; hasDual: boolean }>();

  entries.forEach((entry) => {
    if (entry.role === "gardu-pole2") return;
    const val = valuesByKey[entry.key];
    const lpKey = `${entry.targetLayerId}:${entry.targetPoleIdx}`;
    let rec = byLayerPole.get(lpKey);
    if (!rec) {
      rec = {
        layerId: entry.targetLayerId,
        poleIdx: entry.targetPoleIdx,
        parentJenis: entry.parentJenisJaringan,
        hasDual: entry.role === "tm" || entry.role === "tr",
      };
      byLayerPole.set(lpKey, rec);
    }
    if (entry.role === "tm") {
      rec.tm = val;
      rec.hasDual = true;
    } else if (entry.role === "tr") {
      rec.tr = val;
      rec.hasDual = true;
    } else {
      rec.single = val;
    }
  });

  const out = new Map<number, Record<number, string | undefined>>();
  byLayerPole.forEach((rec) => {
    let layerUpdates = out.get(rec.layerId);
    if (!layerUpdates) {
      layerUpdates = {};
      out.set(rec.layerId, layerUpdates);
    }
    layerUpdates[rec.poleIdx] = rec.hasDual
      ? formatDualKonstruksiOverride(rec.tm, rec.tr)
      : rec.single;
  });

  return out;
}

export function extractGarduPole2UpdatesPerLayer(
  entries: AffiliatedKonstruksiEntry[],
  valuesByKey: Record<string, string | undefined>
): Map<number, Record<number, string | undefined>> {
  const out = new Map<number, Record<number, string | undefined>>();
  entries.forEach((entry) => {
    if (entry.role !== "gardu-pole2") return;
    if (!(entry.key in valuesByKey)) return;
    let rec = out.get(entry.targetLayerId);
    if (!rec) {
      rec = {};
      out.set(entry.targetLayerId, rec);
    }
    rec[entry.targetPoleIdx] = valuesByKey[entry.key];
  });
  return out;
}
