import { RAB_CATALOG_BY_ROW } from "./rabCatalogData";
import { getPortalTravesMode } from "../garduPortal";
import type {
  RabItemResult,
  RabWarning,
  RabSummary,
  RabCategory,
  TiangMaterial,
} from "./types";
import type {
  BoxAppConfig,
  GarduConfig,
  MapNote,
  PoleData,
  SchoorConfig,
  SisipPoleConfig,
  StandaloneBoxApp,
  UnderbuildHostRef,
  UpratingSpan,
} from "../../types/spark";
import { haversineMeters } from "../geo";
import {
  computePoleTypes,
  computeGroundedIndices,
  formatDualKonstruksiOverride,
  isDualSutmSkutr,
  isStatusExisting,
  parseDualKonstruksiOverride,
} from "../computePoleData";
import { sliceHostSpanGeometry } from "../underbuildUtils";
import type { BranchTapSpec } from "../networkGrouping";
import {
  buildBoxAppRabEntries,
  buildGarduUpratingRabEntries,
  buildSpecialWorkRabEntriesFromNote,
  inferBoxAppJenisFromKva,
  resolveCcoRow,
  resolveJointAlTensionRow,
  resolvePondasiBetonRow,
  resolveJtrOrSrCableSpec,
  resolveSrPoleSetRow,
  type RabTargetSheet,
} from "./specialWorkRab";

export interface LayerInputData {
  id: number;
  label: string;
  poles: [number, number][];
  line: [number, number][];
  jenisJaringan: string;
  statusJaringan: string;
  offsetSide?: number;
  jarakGawang?: number;
  tinggiTiang?: number;
  materialTiang?: string;
  kekuatanTiang?: number;
  posisiTiang?: "Tumpu" | "Topang-Sudut" | "Ujung";
  konduktorJenis?: "AAAC" | "AAAC/S";
  kabelTipe?: string;
  rabCategory?: "JTM" | "GARDU" | "JTR";
  gardus?: Record<number, GarduConfig>;
  boxApps?: Record<number, BoxAppConfig>;
  schoors?: Record<number, SchoorConfig>;
  konstruksiOverrides?: Record<number, string>;
  sisipPoles?: Record<number, SisipPoleConfig>;
  branchTapSpecs?: BranchTapSpec[];
  kondukturUkuran?: number;
  /** Ukuran kabel sisi TR pada jaringan ganda SUTM + SKUTR / SUTM + TR Underbuild */
  kondukturUkuranTr?: number;
  poleData?: PoleData[];
  manualLengthM?: number;
  boxAppCount?: number;
  boxAppKva?: number;
  /** Jumlah ujung SKUTR/Underbuild dari skematik yang terminasi langsung pada Standalone Box APP. */
  standaloneBoxAppEndpointCount?: number;
  /** Indeks tiang branch pada junction yang menempel pada host di layer lain (tidak dihitung ganda sebagai tiang baru). */
  suppressedBranchIdxs?: Set<number> | number[];
  /** Indeks tiang host pada layer ini yang menerima sambungan cabang junction. */
  junctionHostIdxs?: Set<number> | number[];
  /** Jika terisi, layer ini menumpang pada rentang tiang host (tidak mendirikan tiang baru). */
  underbuildHost?: UnderbuildHostRef;
  /** Pekerjaan uprating konduktor/tiang pada rentang tiang (jaringan existing). */
  upratingSpans?: UpratingSpan[];
  /** (internal) Sheet tujuan seluruh volume layer ini — dipakai layer virtual uprating. */
  rabSheet?: "pasang" | "bongkar";
  /** (internal) Bila terisi, hanya bagian ini yang dihitung (layer virtual uprating). */
  rabOnly?: { tiang?: boolean; konduktor?: boolean; konstruksi?: boolean; fitting?: boolean };
  /** (internal) Tidak ikut total panjang/tiang untuk pekerjaan umum. */
  excludeFromTotals?: boolean;
  /** (internal) Indeks tiang ber-arde (arrester) dari layer asli untuk layer virtual uprating. */
  groundedIdxsOverride?: number[];
  /** (internal) Tiang yang fitting kabelnya sudah ikut bongkar/pasang konstruksi uprating tiang. */
  fittingSkipIdxs?: number[];
}

/**
 * Ubah setiap rentang uprating pada layer existing menjadi pasangan layer virtual:
 * versi LAMA (spesifikasi existing) → sheet Bongkar, versi BARU → sheet Pasang.
 * Kode konstruksi tiap tiang diambil dari layer asli (rentang penuh) agar tiang di
 * tengah jaringan tidak dianggap ujung.
 */
function buildUpratingVirtualLayers(host: LayerInputData): LayerInputData[] {
  const spans = host.upratingSpans || [];
  if (spans.length === 0 || host.poles.length === 0) return [];
  const n = host.poles.length;
  const suppressed = toIdxSet(host.suppressedBranchIdxs);
  const hostIdxs = toIdxSet(host.junctionHostIdxs);
  const dual = isDualSutmSkutr(host.jenisJaringan);

  // Konstruksi tunggal hasil sambungan tipe sama (bukan cabang) ikut dipakai; override manual tetap prioritas
  const baseOverrides: Record<number, string> = {};
  (host.branchTapSpecs || []).forEach((t) => {
    if (t.isMerged && t.mergedHostCode) baseOverrides[t.poleIdx] = t.mergedHostCode;
  });
  Object.assign(baseOverrides, host.konstruksiOverrides || {});
  const jtmOv: Record<number, string> = {};
  const jtrOv: Record<number, string> = {};
  for (const [k, v] of Object.entries(baseOverrides)) {
    const parsed = parseDualKonstruksiOverride(host.jenisJaringan, v);
    if (parsed.jtmOverride) jtmOv[Number(k)] = parsed.jtmOverride;
    if (parsed.jtrOverride) jtrOv[Number(k)] = parsed.jtrOverride;
  }
  const tmCodes = dual ? computePoleTypes(host.poles, "SUTM", jtmOv, suppressed, hostIdxs) : null;
  const trCodes = dual ? computePoleTypes(host.poles, "SKUTR", jtrOv, suppressed, hostIdxs) : null;
  const singleCodes = dual
    ? null
    : computePoleTypes(host.poles, host.jenisJaringan, baseOverrides, suppressed, hostIdxs);
  // Tiang ber-arde mengikuti layer asli (bukan dihitung ulang dari potongan rentang)
  const hostGrounded =
    host.poleData && host.poleData.length === n
      ? new Set(host.poleData.map((pd, i) => (pd.isGrounded ? i : -1)).filter((i) => i >= 0))
      : computeGroundedIndices(
          host.poles,
          computePoleTypes(host.poles, host.jenisJaringan, host.konstruksiOverrides ?? {}, suppressed, hostIdxs)
        );

  // Tiang yang ikut uprating tiang: fittingnya sudah dihitung bersama konstruksi tiang baru
  const tiangUpratingIdxs = new Set<number>();
  spans.forEach((sp) => {
    if (!sp.tiang) return;
    const a = Math.max(0, Math.min(sp.startPoleIdx, sp.endPoleIdx));
    const b = Math.min(n - 1, Math.max(sp.startPoleIdx, sp.endPoleIdx));
    for (let i = a; i <= b; i++) tiangUpratingIdxs.add(i);
  });

  const out: LayerInputData[] = [];
  spans.forEach((span, sIdx) => {
    const lo = Math.max(0, Math.min(n - 1, Math.min(span.startPoleIdx, span.endPoleIdx)));
    const hi = Math.max(0, Math.min(n - 1, Math.max(span.startPoleIdx, span.endPoleIdx)));
    const geom = sliceHostSpanGeometry(host.poles, host.line || host.poles, lo, hi);
    const ovSlice: Record<number, string> = {};
    const sisipSlice: Record<number, SisipPoleConfig> = {};
    for (let i = lo; i <= hi; i++) {
      const k = i - lo;
      const code = dual
        ? formatDualKonstruksiOverride(tmCodes?.[i]?.short, trCodes?.[i]?.short)
        : singleCodes?.[i]?.short;
      if (code) ovSlice[k] = code;
      if (host.sisipPoles?.[i]) sisipSlice[k] = host.sisipPoles[i];
    }
    const range = `T${lo + 1}–T${hi + 1}`;
    const baseId = -1_000_000 - host.id * 100 - sIdx * 4;
    const base: LayerInputData = {
      ...host,
      upratingSpans: undefined,
      poles: geom.poles,
      line: geom.line,
      statusJaringan: "Perluasan",
      gardus: {},
      schoors: {},
      boxApps: undefined,
      boxAppCount: 0,
      branchTapSpecs: [],
      // Tiang titik sambung yang sudah dihitung di rentang layer lain tidak dihitung ganda
      suppressedBranchIdxs: (span.sharedPoleIdxs || []).filter((i) => i >= lo && i <= hi).map((i) => i - lo),
      junctionHostIdxs: [],
      poleData: undefined,
      manualLengthM: undefined,
      underbuildHost: undefined,
      konstruksiOverrides: ovSlice,
      sisipPoles: sisipSlice,
      excludeFromTotals: true,
      groundedIdxsOverride: Array.from(hostGrounded)
        .filter((i) => i >= lo && i <= hi)
        .map((i) => i - lo),
    };

    if (span.konduktor && geom.poles.length >= 2) {
      const sideJenis = dual ? (span.konduktor.side === "TR" ? "SKUTR" : "SUTM") : host.jenisJaringan;
      // Kode konstruksi sisi yang di-uprating saja (fitting penjepit kabel ikut diganti)
      const sideOv: Record<number, string> = {};
      const sideCodes = dual ? (sideJenis === "SKUTR" ? trCodes : tmCodes) : singleCodes;
      // Bila tiang ikut di-uprating, fitting sudah ikut bongkar/pasang bersama konstruksi tiang
      const withFitting = !span.tiang;
      const fittingSkipIdxs: number[] = [];
      for (let i = lo; i <= hi; i++) if (tiangUpratingIdxs.has(i)) fittingSkipIdxs.push(i - lo);
      for (let i = lo; i <= hi; i++) {
        const c = sideCodes?.[i]?.short;
        if (c) sideOv[i - lo] = c;
      }
      out.push({
        ...base,
        id: baseId,
        jenisJaringan: sideJenis,
        konstruksiOverrides: sideOv,
        fittingSkipIdxs,
        // Sisi TR jaringan ganda: konduktor lama = ukuran kabel TR
        kondukturUkuran:
          dual && sideJenis === "SKUTR" ? host.kondukturUkuranTr ?? host.kondukturUkuran : host.kondukturUkuran,
        label: `Uprating ${host.label} ${range} · bongkar konduktor lama`,
        rabSheet: "bongkar",
        rabOnly: { konduktor: true, fitting: withFitting },
      });
      out.push({
        ...base,
        id: baseId - 1,
        jenisJaringan: sideJenis,
        konstruksiOverrides: sideOv,
        fittingSkipIdxs,
        label: `Uprating ${host.label} ${range} · pasang konduktor baru`,
        konduktorJenis: span.konduktor.konduktorJenis ?? host.konduktorJenis,
        kondukturUkuran: span.konduktor.kondukturUkuran,
        kabelTipe: sideJenis === "SKUTR" || sideJenis.includes("SKUTR") ? undefined : host.kabelTipe,
        rabSheet: "pasang",
        rabOnly: { konduktor: true, fitting: withFitting },
      });
    }

    if (span.tiang) {
      out.push({
        ...base,
        id: baseId - 2,
        label: `Uprating ${host.label} ${range} · bongkar tiang & konstruksi lama`,
        rabSheet: "bongkar",
        rabOnly: { tiang: true, konstruksi: true },
      });
      out.push({
        ...base,
        id: baseId - 3,
        label: `Uprating ${host.label} ${range} · pasang tiang & konstruksi baru`,
        materialTiang: span.tiang.material,
        tinggiTiang: span.tiang.tinggi,
        kekuatanTiang: span.tiang.kekuatan,
        sisipPoles: {},
        rabSheet: "pasang",
        rabOnly: { tiang: true, konstruksi: true },
      });
    }
  });
  return out;
}

/** Paket tambahan setiap ada perluasan SKUTR: sambungan rumah baru + kabel SR NFA2X 2x10. */
export const SKUTR_PERLUASAN_SR_SET = 100;
export const SKUTR_PERLUASAN_SR_KABEL_M = 1000;
/** Katalog row 85: Pasang Kabel Udara SR NFA2X 2x10 mm² */
const SR_KABEL_2X10_ROW = 85;

export interface RabMapperOptions {
  includeCommissioning?: boolean;
  includeTestingDocs?: boolean;
  defaultIsolator?: "Porcelin" | "Polimer";
  mapNotes?: MapNote[];
  standaloneBoxApps?: StandaloneBoxApp[];
}

function normalizeMaterial(m?: string): TiangMaterial {
  if (!m) return "Beton";
  const lower = m.toLowerCase();
  if (lower.includes("baja") || lower.includes("besi") || lower.includes("steel")) return "Baja";
  return "Beton";
}

function toIdxSet(src?: Set<number> | number[]): Set<number> {
  if (!src) return new Set<number>();
  return src instanceof Set ? src : new Set(src);
}

function getBajaTierOffset(height: number, daN: number): number {
  if (height >= 14) return 1;
  if (height === 13) return 2;
  if (daN >= 350) return 3;
  return 4;
}

function getSkutmAssemblyRow(
  kind: "suspension" | "la" | "deadend",
  sizeMm2: number,
  material: TiangMaterial,
  height: number,
  daN: number
): number {
  const matOffset = material === "Beton" ? 0 : getBajaTierOffset(height, daN);
  if (kind === "suspension") return 658 + matOffset;
  const sizeOffset = sizeMm2 <= 95 ? 0 : sizeMm2 <= 150 ? 5 : 10;
  const baseRow = kind === "la" ? 663 : 678;
  return baseRow + sizeOffset + matOffset;
}

function calculatePolylineLengthM(coords: [number, number][]): number {
  if (coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return total;
}

function resolveTiangKhsRow(
  mat: TiangMaterial,
  height: number,
  daN: number,
  warnings: RabWarning[],
  warnKey: string,
  layerLabel: string
): number {
  if (mat === "Beton") {
    if (height === 9 && daN === 200) return 19;
    if (height === 12 && daN === 200) return 20;
    if (height === 12 && daN === 350) return 21;
    if (height === 13 && daN === 350) return 22;
    if (height === 14 && daN === 350) return 23;
    const fallback = height <= 9 ? 19 : height === 12 ? 21 : height === 13 ? 22 : 23;
    warnings.push({
      id: warnKey,
      assetType: "Tiang Beton",
      layerLabel,
      message: `Tiang Beton ${height}m ${daN} daN disesuaikan ke standar terdekat di KHS (Row ${fallback}).`,
      recommendation: "Gunakan kombinasi standar: 9m 200daN, 12m 200/350daN, 13m 350daN, atau 14m 350daN.",
    });
    return fallback;
  }

  if (height === 7 && daN === 100) return 24;
  if (height === 9 && daN === 100) return 25;
  if (height === 9 && daN === 200) return 26;
  if (height === 11 && daN === 200) return 27;
  if (height === 12 && daN === 200) return 28;
  if (height === 12 && daN === 350) return 29;
  if (height === 13 && daN === 350) return 30;
  if (height === 14 && daN === 350) return 31;
  const fallback =
    height <= 7 ? 24 : height <= 9 ? 26 : height <= 11 ? 27 : height === 12 ? 29 : height === 13 ? 30 : 31;
  warnings.push({
    id: warnKey,
    assetType: "Tiang Baja",
    layerLabel,
    message: `Tiang Baja ${height}m ${daN} daN disesuaikan ke standar terdekat di KHS (Row ${fallback}).`,
    recommendation: "Gunakan kombinasi standar: 7m 100daN, 9m 100/200daN, 11m 200daN, 12m 200/350daN, 13m 350daN, 14m 350daN.",
  });
  return fallback;
}

export function calculateRabVolumes(
  inputLayers: LayerInputData[],
  rawOptions: RabMapperOptions = {}
): RabSummary {
  // Rentang uprating (konduktor/tiang) pada layer existing → layer virtual bongkar & pasang
  const layers: LayerInputData[] = [
    ...inputLayers,
    ...inputLayers.flatMap((l) => (l.rabSheet ? [] : buildUpratingVirtualLayers(l))),
  ];
  const options: RabMapperOptions = {
    ...rawOptions,
    includeCommissioning: rawOptions.includeCommissioning ?? true,
    includeTestingDocs: rawOptions.includeTestingDocs ?? true,
    defaultIsolator: rawOptions.defaultIsolator ?? "Porcelin",
  };
  // Map of row -> { volJtm, volGardu, volJtr, details }
  const rowVolumes = new Map<number, { volJtm: number; volGardu: number; volJtr: number; details: string[] }>();
  const bongkarVolumes = new Map<number, { volJtm: number; volGardu: number; volJtr: number; details: string[] }>();
  const perbaikanVolumes = new Map<number, { volJtm: number; volGardu: number; volJtr: number; details: string[] }>();
  const warnings: RabWarning[] = [];

  const addSheetVolume = (
    sheet: RabTargetSheet,
    row: number,
    qty: number,
    cat: RabCategory,
    detail: string
  ) => {
    if (qty <= 0) return;
    const catItem = RAB_CATALOG_BY_ROW.get(row);
    if (!catItem) {
      warnings.push({
        id: `unknown-row-${row}`,
        assetType: "Katalog",
        message: `Row ${row} tidak ditemukan dalam katalog referensi.`,
      });
      return;
    }

    const targetMap =
      sheet === "bongkar" ? bongkarVolumes : sheet === "perbaikan" ? perbaikanVolumes : rowVolumes;
    if (!targetMap.has(row)) {
      targetMap.set(row, { volJtm: 0, volGardu: 0, volJtr: 0, details: [] });
    }
    const entry = targetMap.get(row)!;
    if (cat === "JTM") entry.volJtm += qty;
    else if (cat === "GARDU") entry.volGardu += qty;
    else if (cat === "JTR") entry.volJtr += qty;

    entry.details.push(`${detail} (+${qty} ${catItem.satuan})`);
  };

  // Sheet aktif: layer virtual uprating "lama" diarahkan ke sheet Bongkar
  let activeSheet: RabTargetSheet = "pasang";
  const addVolume = (
    row: number,
    qty: number,
    cat: RabCategory,
    detail: string
  ) => addSheetVolume(activeSheet, row, qty, cat, detail);

  let totalJtmLengthM = 0;
  let totalJtrLengthM = 0;
  let totalPolesCount = 0;
  let totalGarduCount = 0;
  // Layer perluasan SKUTR (jaringan TR udara baru) → paket SR tambahan (sekali per RAB)
  let skutrPerluasanRef: { label: string; material: string; tinggi: number; kekuatan: number; lenM: number } | null = null;

  for (const layer of layers) {
    activeSheet = layer.rabSheet ?? "pasang";
    const isBongkarLayer = activeSheet === "bongkar";
    const doTiang = !layer.rabOnly || Boolean(layer.rabOnly.tiang);
    const doKonduktor = !layer.rabOnly || Boolean(layer.rabOnly.konduktor);
    const doKonstruksi = !layer.rabOnly || Boolean(layer.rabOnly.konstruksi);
    // Fitting penjepit kabel (assembly SKUTR/SKUTM + kumisan) — diganti saat uprating konduktor
    const doFitting = doKonstruksi || Boolean(layer.rabOnly?.fitting);
    const isExistingLayer = isStatusExisting(layer.statusJaringan);
    const isUnderbuildOverlay = Boolean(layer.underbuildHost);
    const sisipMap = layer.sisipPoles ?? {};
    const isOverhead = !layer.jenisJaringan.startsWith("SKTM") && !layer.jenisJaringan.startsWith("SKTR");
    const isJtmBase =
      layer.jenisJaringan.includes("SUTM") ||
      layer.jenisJaringan === "SKUTM" ||
      layer.jenisJaringan === "SKTM";
    const isSrLayer = layer.jenisJaringan === "SR";
    const isJtrBase =
      layer.jenisJaringan.includes("SKUTR") ||
      layer.jenisJaringan.includes("Underbuild") ||
      layer.jenisJaringan === "SKTR" ||
      isSrLayer;

    const defaultLayerCat: RabCategory = layer.rabCategory || (isJtrBase && !isJtmBase ? "JTR" : "JTM");

    const lineLenM = (layer.manualLengthM !== undefined && layer.manualLengthM > 0)
      ? layer.manualLengthM
      : calculatePolylineLengthM(layer.line && layer.line.length > 1 ? layer.line : layer.poles);
    if (!isExistingLayer && !layer.excludeFromTotals) {
      if (isJtmBase) totalJtmLengthM += lineLenM;
      if (isJtrBase) totalJtrLengthM += lineLenM;
    }

    const layerMaterial = normalizeMaterial(layer.materialTiang);
    const layerHeight = layer.tinggiTiang || (isJtrBase && !isJtmBase ? 9 : 12);
    const layerDaN = layer.kekuatanTiang || (layerHeight >= 12 ? 350 : 200);

    if (
      !layer.rabSheet &&
      !layer.excludeFromTotals &&
      !isExistingLayer &&
      isOverhead &&
      !isSrLayer &&
      (layer.jenisJaringan.includes("SKUTR") || layer.jenisJaringan.includes("Underbuild")) &&
      (!skutrPerluasanRef || lineLenM > skutrPerluasanRef.lenM)
    ) {
      skutrPerluasanRef = {
        label: layer.label,
        material: layerMaterial,
        tinggi: layer.tinggiTiang || 9,
        kekuatan: layer.kekuatanTiang || 200,
        lenM: lineLenM,
      };
    }

    const suppressedSet = toIdxSet(layer.suppressedBranchIdxs);
    const hostSet = toIdxSet(layer.junctionHostIdxs);
    // Ujung layer yang langsung terminasi ke Standalone Box APP (Tembok/Mandiri) tidak mendirikan tiang baru
    const appEndpointIdxs = new Set<number>();
    if (layer.poles && layer.poles.length > 0 && options.standaloneBoxApps && options.standaloneBoxApps.length > 0) {
      const endpointCandidates = layer.poles.length === 1 ? [0] : [0, layer.poles.length - 1];
      for (const epIdx of endpointCandidates) {
        if (suppressedSet.has(epIdx) || layer.gardus?.[epIdx] || sisipMap[epIdx]) continue;
        const epCoord = layer.poles[epIdx];
        const hitsStandaloneApp = options.standaloneBoxApps.some(
          (app) => haversineMeters(epCoord[0], epCoord[1], app.lat, app.lng) <= 2.5
        );
        if (hitsStandaloneApp) {
          appEndpointIdxs.add(epIdx);
        }
      }
    }
    const physicalPoleCount = layer.poles
      ? layer.poles.reduce((acc, _, idx) => (suppressedSet.has(idx) ? acc : acc + 1), 0)
      : 0;

    // Helper per-pole spec (mendukung tiang sisipan dengan spesifikasi khusus)
    const getPoleSpecAt = (idx: number) => {
      const sCfg = sisipMap[idx];
      if (!sCfg) {
        return {
          isSisip: false,
          mat: layerMaterial,
          height: layerHeight,
          daN: layerDaN,
          supportsJtm: isJtmBase,
        };
      }
      const sMat = normalizeMaterial(sCfg.material);
      const sHeight = sCfg.tinggi || (isJtrBase && !isJtmBase ? 9 : 12);
      const sDaN = sCfg.kekuatan || (sHeight >= 12 ? 350 : 200);
      const supportsJtm =
        (layer.jenisJaringan.includes("SUTM") || layer.jenisJaringan === "SKUTM") &&
        sCfg.isJtmSupport !== false &&
        sHeight >= 11;
      return {
        isSisip: true,
        mat: sMat,
        height: sHeight,
        daN: sDaN,
        supportsJtm,
      };
    };

    // ─── 1. TIANG (Mendirikan Tiang) ──────────────────────────────────────────
    // Underbuild mengikuti tiang host yang sudah ada sehingga tidak mendirikan tiang baru
    if (doTiang && isOverhead && !isUnderbuildOverlay && layer.poles && physicalPoleCount > 0) {
      for (let i = 0; i < layer.poles.length; i++) {
        if (suppressedSet.has(i) || appEndpointIdxs.has(i)) continue;
        const spec = getPoleSpecAt(i);
        // Pada jaringan Existing, hanya hitung tiang sisipan (tiang baru)
        if (isExistingLayer && !spec.isSisip) continue;

        totalPolesCount++;
        const poleCat: RabCategory = spec.isSisip
          ? (spec.supportsJtm ? "JTM" : (isJtrBase ? "JTR" : defaultLayerCat))
          : defaultLayerCat;
        const warnKey = `tiang-${spec.mat.toLowerCase()}-warn-${layer.id}-${spec.height}-${spec.daN}`;
        const tiangRow = resolveTiangKhsRow(spec.mat, spec.height, spec.daN, warnings, warnKey, layer.label);
        const tag = spec.isSisip ? `Tiang Sisipan #${i + 1} (${layer.label})` : `Layer "${layer.label}" (1 tiang ${spec.mat} ${spec.height}m)`;

        addVolume(tiangRow, 1, poleCat, tag);
        // Bongkar tiang lama (uprating): cukup tiangnya
        if (isBongkarLayer) {
          totalPolesCount--;
          continue;
        }
        addVolume(resolvePondasiBetonRow(spec.height, spec.daN), 1, poleCat, `Kaki tiang beton ${tag}`);
        addVolume(1042, 1, poleCat, `Penomoran tiang ${spec.isSisip ? `Sisipan #${i + 1}` : ""} "${layer.label}"`);
        addVolume(1054, 1, poleCat, `Penanda stiker ESDM tiang ${spec.isSisip ? `Sisipan #${i + 1}` : ""} "${layer.label}"`);
      }
    }

    // ─── 2. KONDUKTOR & KABEL ────────────────────────────────────────────────
    const roundedMeters = isExistingLayer || !doKonduktor ? 0 : Math.round(lineLenM);
    if (roundedMeters > 0) {
      const konduktorSize = layer.kondukturUkuran || (isJtmBase ? 70 : 70);
      const isAaacs = layer.konduktorJenis === "AAAC/S" || (!layer.konduktorJenis && layer.jenisJaringan.includes("SUTM"));
      const tmCircuitMult = layer.underbuildHost?.circuits ?? 1;

      // 2a. SUTM Konduktor
      if (layer.jenisJaringan.includes("SUTM")) {
        let condRow = 55; // Default AAAC/S 3x70 mm²
        if (isAaacs) {
          if (konduktorSize <= 50) condRow = 54;
          else if (konduktorSize <= 70) condRow = 55;
          else if (konduktorSize <= 95) condRow = 56;
          else if (konduktorSize <= 120) condRow = 57;
          else if (konduktorSize <= 150) condRow = 58;
          else condRow = 59;
        } else {
          // AAAC polos
          if (konduktorSize <= 35) condRow = 47;
          else if (konduktorSize <= 50) condRow = 48;
          else if (konduktorSize <= 70) condRow = 49;
          else if (konduktorSize <= 95) condRow = 50;
          else if (konduktorSize <= 120) condRow = 51;
          else if (konduktorSize <= 150) condRow = 52;
          else condRow = 53;
        }
        addVolume(condRow, roundedMeters * tmCircuitMult, "JTM", `Panjang SUTM "${layer.label}"`);
      }

      // 2b. SKUTM (MVTIC NFA2XSY-T)
      if (layer.jenisJaringan === "SKUTM") {
        let skutRow = 60; // 3x70+50mm²
        if (konduktorSize <= 70) skutRow = 60;
        else if (konduktorSize <= 95) skutRow = 61;
        else if (konduktorSize <= 150) skutRow = 62;
        else skutRow = 63;
        addVolume(skutRow, roundedMeters * tmCircuitMult, "JTM", `Panjang SKUTM "${layer.label}"`);
      }

      // 2c. SKTM (NA2XSEYBY Kabel Tanah TM)
      if (layer.jenisJaringan === "SKTM") {
        let sktmRow = 64; // 3 x 70mm²
        if (konduktorSize <= 70) sktmRow = 64;
        else if (konduktorSize <= 95) sktmRow = 65;
        else if (konduktorSize <= 150) sktmRow = 66;
        else if (konduktorSize <= 240) sktmRow = 67;
        else sktmRow = 68;
        addVolume(sktmRow, roundedMeters, "JTM", `Panjang SKTM "${layer.label}"`);

        // Galian tanah & pasir kabel tanah SKTM estimasi (panjang * 0.4m lebar * 0.8m kedalaman = 0.32 m3/m)
        const galianM3 = Math.round(roundedMeters * 0.32);
        if (galianM3 > 0) {
          addVolume(761, galianM3, "JTM", `Penggalian tanah SKTM "${layer.label}"`);
          addVolume(764, Math.round(roundedMeters * 0.08), "JTM", `Pengurugan pasir SKTM "${layer.label}"`);
          addVolume(765, Math.round(roundedMeters * 0.24), "JTM", `Penimbunan tanah SKTM "${layer.label}"`);
        }
      }

      // 2d. SKUTR (LVTC / NFA2X) & SR (Sambungan Rumah)
      const jtrCircuitMult =
        layer.underbuildHost?.circuits ?? (layer.jenisJaringan.includes("3 Jaringan") ? 2 : 1);
      if (layer.jenisJaringan.includes("SKUTR") || layer.jenisJaringan.includes("Underbuild") || isSrLayer) {
        const cableSpec = resolveJtrOrSrCableSpec({
          jenisJaringan: layer.jenisJaringan,
          kabelTipe: layer.kabelTipe,
          // Jaringan ganda TM + TR: ukuran kabel TR tersendiri (data lama ikut ukuran TM)
          kondukturUkuran: isDualSutmSkutr(layer.jenisJaringan)
            ? layer.kondukturUkuranTr ?? layer.kondukturUkuran
            : layer.kondukturUkuran,
        });
        const cableQty = roundedMeters * jtrCircuitMult * cableSpec.multiplier;
        addVolume(cableSpec.row, cableQty, "JTR", `${cableSpec.label} "${layer.label}"`);

        const isSkutrConductor =
          layer.jenisJaringan.includes("SKUTR") || layer.jenisJaringan.includes("Underbuild");
        if (isSkutrConductor && roundedMeters > 0 && !isBongkarLayer) {
          const skutrRunMeters = roundedMeters * jtrCircuitMult;
          const jointAlQty = Math.ceil(skutrRunMeters / 1000) * 4;
          const skutrMm2 =
            cableSpec.row === 81 ? 35
            : cableSpec.row === 82 ? 50
            : cableSpec.row === 84 ? 95
            : cableSpec.row === 85 ? 10
            : cableSpec.row === 87 ? 16
            : 70;
          const jointAlRow = resolveJointAlTensionRow(skutrMm2);
          addVolume(
            jointAlRow,
            jointAlQty,
            "JTR",
            `Joint Sleeve Tension AL (4x/1000m) ${cableSpec.label} "${layer.label}"`
          );
        }
      }

      // 2e. SKTR (NYFGbY Kabel Tanah TR)
      if (layer.jenisJaringan === "SKTR") {
        let sktrRow = 90; // 4x70 mm²
        if (konduktorSize <= 70) sktrRow = 90;
        else if (konduktorSize <= 95) sktrRow = 91;
        else sktrRow = 92;
        addVolume(sktrRow, roundedMeters, "JTR", `Panjang SKTR "${layer.label}"`);

        const galianTrM3 = Math.round(roundedMeters * 0.24);
        if (galianTrM3 > 0) {
          addVolume(897, galianTrM3, "JTR", `Penggalian tanah SKTR "${layer.label}"`);
          addVolume(901, Math.round(roundedMeters * 0.06), "JTR", `Pengurugan pasir SKTR "${layer.label}"`);
          addVolume(902, Math.round(roundedMeters * 0.18), "JTR", `Penimbunan kembali SKTR "${layer.label}"`);
        }
      }
    }

    // ─── 3. PENOPANG TIANG (SCHOOR) ──────────────────────────────────────────
    if (layer.schoors && !layer.rabOnly) {
      for (const [poleIdxStr, sch] of Object.entries(layer.schoors)) {
        const poleIdx = Number(poleIdxStr);
        if (suppressedSet.has(poleIdx)) continue;
        if (isExistingLayer && !sisipMap[poleIdx]) continue;
        const spec = getPoleSpecAt(poleIdx);
        const pMat = spec.mat;
        const pHeight = spec.height;
        const pDaN = spec.daN;
        let schRow: number | null = null;
        const isJtrSchoor = spec.isSisip ? !spec.supportsJtm && isJtrBase : defaultLayerCat === "JTR";
        const schCat: RabCategory = isJtrSchoor ? "JTR" : defaultLayerCat;

        if (sch.jenis === "Druck") {
          if (isJtrSchoor) {
            if (pMat === "Beton") schRow = 543; // JTR Beton 9/200
            else {
              if (pHeight <= 7) schRow = 548;
              else if (pHeight <= 9 && pDaN <= 100) schRow = 549;
              else if (pHeight <= 9) schRow = 550;
              else schRow = 551;
            }
          } else {
            // JTM Druck
            if (pMat === "Beton") {
              if (pHeight <= 12 && pDaN <= 200) schRow = 544;
              else if (pHeight <= 12) schRow = 545;
              else if (pHeight === 13) schRow = 546;
              else schRow = 547;
            } else {
              // Baja
              if (pHeight <= 12 && pDaN <= 200) schRow = 552;
              else if (pHeight <= 12) schRow = 553;
              else if (pHeight === 13) schRow = 554;
              else schRow = 555;
            }
          }
        } else if (sch.jenis === "Treck") {
          if (isJtrSchoor) {
            if (pMat === "Beton") schRow = 560; // JTR Beton 9/200
            else {
              if (pHeight <= 7) schRow = 568;
              else if (pHeight <= 9 && pDaN <= 100) schRow = 567;
              else if (pHeight <= 9) schRow = 566;
              else schRow = 565;
            }
          } else {
            // JTM Treckschoor Standar
            if (pMat === "Beton") {
              if (pHeight >= 14) schRow = 556;
              else if (pHeight === 13) schRow = 557;
              else if (pDaN >= 350) schRow = 558;
              else schRow = 559;
            } else {
              // Baja
              if (pHeight >= 14) schRow = 561;
              else if (pHeight === 13) schRow = 562;
              else if (pDaN >= 350) schRow = 563;
              else schRow = 564;
            }
          }
        } else if (sch.jenis === "Kontramast") {
          if (isJtrSchoor) {
            if (pMat === "Beton") schRow = 586;
            else {
              if (pHeight <= 7) schRow = 594;
              else if (pHeight <= 9 && pDaN <= 100) schRow = 593;
              else if (pHeight <= 9) schRow = 592;
              else schRow = 591;
            }
          } else {
            // JTM Kontramast
            if (pMat === "Beton") {
              if (pHeight >= 14) schRow = 582;
              else if (pHeight === 13) schRow = 583;
              else if (pDaN >= 350) schRow = 584;
              else schRow = 585;
            } else {
              if (pHeight >= 14) schRow = 587;
              else if (pHeight === 13) schRow = 588;
              else if (pDaN >= 350) schRow = 589;
              else schRow = 590;
            }
          }
        }

        if (schRow) {
          addVolume(schRow, 1, schCat, `Schoor ${sch.jenis} pada Tiang #${poleIdx + 1} (${layer.label})`);
        }

        // Druck Schoor & Kontramast membutuhkan 1 tiang penopang tambahan (Treck Schoor hanya kawat/angkur)
        if (isOverhead && (sch.jenis === "Druck" || sch.jenis === "Kontramast")) {
          const warnKey = `schoor-tiang-${pMat.toLowerCase()}-warn-${layer.id}-${pHeight}-${pDaN}`;
          const schTiangRow = resolveTiangKhsRow(pMat, pHeight, pDaN, warnings, warnKey, layer.label);
          const schLabel = sch.jenis === "Druck" ? "Druck Schoor" : "Kontramast";
          addVolume(schTiangRow, 1, schCat, `Tiang ${schLabel} pada Tiang #${poleIdx + 1} (${layer.label})`);
          addVolume(resolvePondasiBetonRow(pHeight, pDaN), 1, schCat, `Kaki tiang beton ${schLabel} Tiang #${poleIdx + 1} (${layer.label})`);
        }
      }
    }

    // ─── 4. TRAFO & GARDU DISTRIBUSI ──────────────────────────────────────────
    if (layer.gardus && !layer.rabOnly) {
      for (const [poleIdxStr, grd] of Object.entries(layer.gardus)) {
        const poleIdx = Number(poleIdxStr);
        const poleSpec = getPoleSpecAt(poleIdx);

        // Gardu Existing: lewati pengadaan gardu baru kecuali ada opsi Uprating Trafo
        if (grd.status === "Existing") {
          if (grd.uprating?.enabled) {
            const upEntries = buildGarduUpratingRabEntries(grd, {
              material: poleSpec.mat,
              tinggi: poleSpec.height,
              kekuatan: poleSpec.daN,
            });
            for (const item of upEntries) {
              addSheetVolume(
                item.sheet,
                item.row,
                item.qty,
                item.category,
                `${item.note || "Uprating Gardu"} (Tiang #${poleIdx + 1})`
              );
            }
            if (grd.uprating.upgradeCantolToPortal && grd.jenis === "Cantol") {
              const portalPoleRow = resolveTiangKhsRow(
                poleSpec.mat,
                Math.max(poleSpec.height, 12),
                350,
                warnings,
                `uprating-portal-pole-${layer.id}-${poleIdx}`,
                layer.label
              );
              addVolume(portalPoleRow, 1, "GARDU", `Tambahan Tiang ke-2 Portal Uprating Tiang #${poleIdx + 1}`);
              addVolume(
                resolvePondasiBetonRow(Math.max(poleSpec.height, 12), 350),
                1,
                "GARDU",
                `Kaki tiang beton Tiang ke-2 Portal Uprating Tiang #${poleIdx + 1}`
              );
            }
          }
          continue;
        }

        totalGarduCount++;

        // Gardu Portal baru: lokasi yang tadinya 1 tiang menjadi 2 tiang → tambah tiang ke-2 (+ kaki, nomor, stiker)
        if (grd.jenis === "Portal" && !isUnderbuildOverlay) {
          const p2Tag = `Tiang ke-2 Gardu Portal Tiang #${poleIdx + 1} (${layer.label})`;
          const p2Row = resolveTiangKhsRow(
            poleSpec.mat,
            poleSpec.height,
            poleSpec.daN,
            warnings,
            `portal-pole2-${layer.id}-${poleIdx}`,
            layer.label
          );
          addVolume(p2Row, 1, "GARDU", p2Tag);
          addVolume(resolvePondasiBetonRow(poleSpec.height, poleSpec.daN), 1, "GARDU", `Kaki tiang beton ${p2Tag}`);
          addVolume(1042, 1, "GARDU", `Penomoran ${p2Tag}`);
          addVolume(1054, 1, "GARDU", `Penanda stiker ESDM ${p2Tag}`);
          totalPolesCount++;
        }

        // 4a. Pasang Trafo (Row 38-46)
        const capNum = parseInt(grd.trafo.replace(/\D/g, "")) || 50;
        let trafoRow = 39; // 50 kVA
        if (capNum <= 25) trafoRow = 38;
        else if (capNum <= 50) trafoRow = 39;
        else if (capNum <= 100) trafoRow = 40;
        else if (capNum <= 160) trafoRow = 41;
        else if (capNum <= 200) trafoRow = 42;
        else if (capNum <= 250) trafoRow = 43;
        else if (capNum <= 400) trafoRow = 44;
        else if (capNum <= 630) trafoRow = 45;
        else trafoRow = 46;

        addVolume(trafoRow, 1, "GARDU", `Trafo ${capNum} kVA pada Tiang #${poleIdx + 1}`);

        // 4b. Rangka Dudukan Trafo 3 Phasa
        const isPortal = grd.jenis === "Portal";
        let rangkaTrafoRow = 795; // 1 Tiang Standar Beton 12/350
        if (!isPortal) {
          if (layerMaterial === "Beton") {
            if (layerHeight >= 14) rangkaTrafoRow = 793;
            else if (layerHeight === 13) rangkaTrafoRow = 794;
            else if (layerDaN >= 350) rangkaTrafoRow = 795;
            else rangkaTrafoRow = 796;
          } else {
            if (layerHeight >= 14) rangkaTrafoRow = 797;
            else if (layerHeight === 13) rangkaTrafoRow = 798;
            else if (layerDaN >= 350) rangkaTrafoRow = 799;
            else rangkaTrafoRow = 800;
          }
        } else {
          // 2 Tiang Portal
          if (layerMaterial === "Beton") {
            if (layerHeight >= 14) rangkaTrafoRow = 809;
            else if (layerHeight === 13) rangkaTrafoRow = 810;
            else if (layerDaN >= 350) rangkaTrafoRow = 811;
            else rangkaTrafoRow = 812;
          } else {
            if (layerHeight >= 14) rangkaTrafoRow = 813;
            else if (layerHeight === 13) rangkaTrafoRow = 814;
            else if (layerDaN >= 350) rangkaTrafoRow = 815;
            else rangkaTrafoRow = 816;
          }
        }
        addVolume(rangkaTrafoRow, 1, "GARDU", `Rangka Dudukan Trafo (${grd.jenis}) Tiang #${poleIdx + 1}`);

        // 4c. Rangka Dudukan LV Board & Unit LV Board
        if (!isPortal) {
          // 1 Tiang (2 Jurusan)
          let rkLvRow = layerMaterial === "Beton" ? (layerHeight >= 14 ? 817 : layerHeight === 13 ? 818 : 819) : (layerHeight >= 14 ? 821 : 823);
          addVolume(rkLvRow, 1, "GARDU", `Rangka LV Board 1 Tiang`);
          addVolume(116, 1, "GARDU", `LV Board 3P 2 Jurusan`);
          addVolume(1041, 1, "GARDU", `Pengecatan LV Board 2 Jurusan`);
          addVolume(1032, 1, "GARDU", `Pondasi Lantai Kerja Gardu 1 Tiang`);

          // Pipa In/Outlet Medium B 2.5"
          let pipaRow = layerMaterial === "Beton" ? 835 : 839;
          addVolume(pipaRow, 1, "GARDU", `Pipa In/Outlet Gardu 1 Tiang 2.5"`);

          // Cross Arm Cut Out & Arrester Gardu 1 Tiang
          addVolume(layerMaterial === "Beton" ? 773 : 776, 1, "GARDU", `Cross Arm Dudukan Cut Out Gardu 1 Tiang`);
          addVolume(layerMaterial === "Beton" ? 783 : 786, 1, "GARDU", `Cross Arm Dudukan Arrester Gardu 1 Tiang`);
        } else {
          // 2 Tiang (4 Jurusan)
          let rkLvRow = layerMaterial === "Beton" ? (layerHeight >= 14 ? 825 : layerHeight === 13 ? 826 : 827) : (layerHeight >= 14 ? 829 : 831);
          addVolume(rkLvRow, 1, "GARDU", `Rangka LV Board 2 Tiang`);
          addVolume(117, 1, "GARDU", `LV Board 3P 4 Jurusan`);
          addVolume(1040, 1, "GARDU", `Pengecatan LV Board 4 Jurusan`);
          addVolume(1033, 1, "GARDU", `Pondasi Lantai Kerja Gardu 2 Tiang`);

          // Pipa In/Outlet 3"
          let pipaRow = layerMaterial === "Beton" ? 875 : 879;
          addVolume(pipaRow, 1, "GARDU", `Pipa In/Outlet Gardu 2 Tiang 3"`);

          // Cross Arm Cut Out & Arrester Gardu 2 Tiang
          addVolume(layerMaterial === "Beton" ? 778 : 781, 1, "GARDU", `Cross Arm Dudukan Cut Out Gardu 2 Tiang`);
          addVolume(layerMaterial === "Beton" ? 788 : 791, 1, "GARDU", `Cross Arm Dudukan Arrester Gardu 2 Tiang`);
        }

        // Cut Out 20 kV & Lightning Arrester unit di Gardu (masing-masing 3 buah untuk 3 fasa)
        addVolume(36, 3, "GARDU", `Cut Out 20 kV (3 buah) Gardu Tiang #${poleIdx + 1}`);
        addVolume(37, 3, "GARDU", `Lightning Arrester 24 kV (3 buah) Gardu Tiang #${poleIdx + 1}`);

        // Arde Gardu + Body Trafo + LV Board (Kopel)
        let ardeGarduRow = layerMaterial === "Beton" ? 953 : 957; // BC 50mm²
        addVolume(ardeGarduRow, 1, "GARDU", `Arde Gardu Kopel Tiang #${poleIdx + 1}`);

        // Arde Titik Netral Sekunder Trafo
        addVolume(971, 1, "GARDU", `Arde Titik Netral Sekunder Trafo Tiang #${poleIdx + 1}`);

        // Tanda Kilat Besar Gardu
        addVolume(881, 1, "GARDU", `Tanda Kilat Besar Gardu`);

        // Penomoran Gardu
        addVolume(1043, 1, "GARDU", `Penomoran Gardu`);

        // Penanda Gardu ESDM
        addVolume(1055, 1, "GARDU", `Penanda Gardu Distribusi (Plat Besi) ESDM`);
      }
    }

    // ─── 5. CROSS ARM, ISOLATOR & AKSESORIS KONSTRUKSI TIANG ───────────────────
    const jtmTapArmedPoles = new Set<number>();
    const jtrKumisanArmedPoles = new Set<number>();
    if (doFitting && layer.poles && layer.poles.length > 0) {
      const isolatorType = options.defaultIsolator || "Porcelin";
      const isoTumpuRow = isolatorType === "Polimer" ? 34 : 32;
      const isoTarikRow = isolatorType === "Polimer" ? 35 : 33;
      // Sambungan tipe sama (bukan cabang) → konstruksi tunggal pada tiang host (override manual tetap prioritas)
      const effOverrides: Record<number, string> = {};
      (layer.branchTapSpecs || []).forEach((t) => {
        if (t.isMerged && t.mergedHostCode) effOverrides[t.poleIdx] = t.mergedHostCode;
      });
      Object.assign(effOverrides, layer.konstruksiOverrides ?? {});
      const poleTypes = computePoleTypes(
        layer.poles,
        layer.jenisJaringan,
        effOverrides,
        suppressedSet,
        hostSet
      );
      const jtmHostSet = layer.branchTapSpecs !== undefined
        ? new Set<number>(
            layer.branchTapSpecs
              .filter(
                (t) =>
                  !t.isMerged &&
                  getPoleSpecAt(t.poleIdx).supportsJtm &&
                  (t.jenisJaringan.includes("SUTM") || t.jenisJaringan === "SKUTM" || t.jenisJaringan === "SKTM")
              )
              .map(t => t.poleIdx)
          )
        : hostSet;
      const jtmOverrides: Record<number, string> = {};
      const jtrOverrides: Record<number, string> = {};
      {
        for (const [k, v] of Object.entries(effOverrides)) {
          const ki = Number(k);
          const parsed = parseDualKonstruksiOverride(layer.jenisJaringan, v);
          if (parsed.jtmOverride && getPoleSpecAt(ki).supportsJtm) jtmOverrides[ki] = parsed.jtmOverride;
          if (parsed.jtrOverride) jtrOverrides[ki] = parsed.jtrOverride;
        }
      }
      const jtmPoleTypes = layer.jenisJaringan.includes("SUTM")
        ? computePoleTypes(layer.poles, "SUTM", jtmOverrides, suppressedSet, jtmHostSet)
        : poleTypes;
      const groundedSet = layer.poleData && layer.poleData.length === layer.poles.length
        ? new Set(layer.poleData.map((pd, i) => (pd.isGrounded ? i : -1)).filter(i => i >= 0))
        : layer.groundedIdxsOverride
        ? new Set(layer.groundedIdxsOverride)
        : computeGroundedIndices(layer.poles, poleTypes);
      const konduktorSize = layer.kondukturUkuran || 70;
      const jtrCircuitMult =
        layer.underbuildHost?.circuits ?? (layer.jenisJaringan.includes("3 Jaringan") ? 2 : 1);
      const tapArmedJtrPoles = new Set(
        (layer.branchTapSpecs || [])
          .filter((t) => !t.isMerged && (t.jenisJaringan.includes("SKUTR") || t.jenisJaringan.includes("Underbuild")))
          .map((t) => t.poleIdx)
      );

      const emitSutmPoleKonstruksi = (
        jtmCode: string,
        pMat: TiangMaterial,
        pHeight: number,
        detailPrefix: string,
        mult: number,
        tapPoleIdx?: number
      ) => {
        if (jtmCode === "A1") {
          const a1Row = pMat === "Beton" ? 625 : (pHeight >= 14 ? 626 : pHeight === 13 ? 627 : 628);
          addVolume(a1Row, mult, "JTM", `Cross Arm Type A1 ${detailPrefix}`);
          addVolume(isoTumpuRow, 3 * mult, "JTM", `Isolator Tumpu 20 kV ${detailPrefix}`);
        } else if (jtmCode === "A2") {
          const a2Row = pMat === "Beton" ? 635 : (pHeight >= 14 ? 636 : pHeight === 13 ? 637 : 638);
          addVolume(a2Row, mult, "JTM", `Cross Arm Type A2 ${detailPrefix}`);
          addVolume(isoTarikRow, 3 * mult, "JTM", `Isolator Tarik 20 kV ${detailPrefix}`);
        } else if (jtmCode.includes("A3")) {
          const a3Row = pMat === "Beton" ? 640 : (pHeight >= 14 ? 641 : pHeight === 13 ? 642 : 643);
          const multiplier = (jtmCode === "2xA3" ? 2 : 1) * mult;
          addVolume(a3Row, multiplier, "JTM", `Cross Arm Type ${jtmCode} ${detailPrefix}`);
          addVolume(isoTarikRow, 3 * multiplier, "JTM", `Isolator Tarik 20 kV ${detailPrefix}`);
          if (tapPoleIdx !== undefined) jtmTapArmedPoles.add(tapPoleIdx);
        } else if (jtmCode.includes("B3")) {
          const b3Row = pMat === "Beton" ? 645 : (pHeight >= 14 ? 646 : pHeight === 13 ? 647 : 648);
          addVolume(b3Row, mult, "JTM", `Cross Arm Type B3 ${detailPrefix}`);
          addVolume(isoTarikRow, 6 * mult, "JTM", `Isolator Tarik 20 kV ${detailPrefix}`);
          if (tapPoleIdx !== undefined) jtmTapArmedPoles.add(tapPoleIdx);
        }
      };

      const fittingSkip = new Set(layer.fittingSkipIdxs || []);
      for (let i = 0; i < layer.poles.length; i++) {
        // Lewati tiang cabang pada titik sambung junction karena fisiknya milik host layer
        if (suppressedSet.has(i)) continue;
        if (!doKonstruksi && fittingSkip.has(i)) continue;
        if (appEndpointIdxs.has(i)) {
          if (isJtrBase && isOverhead && !isSrLayer && !isExistingLayer) {
            addVolume(887, jtrCircuitMult, "JTR", `Fixed Dead End Terminasi Box APP "${layer.label}"`);
          }
          continue;
        }
        const spec = getPoleSpecAt(i);
        // Pada jaringan Existing, hanya hitung aksesoris untuk tiang sisipan (tiang baru);
        // untuk konstruksi sambungan manual "+FDE"/"BDL+DE"/"LA" di tiang existing tetap hitung material barunya.
        if (isExistingLayer && !spec.isSisip) {
          const ov = (jtrOverrides[i] ?? effOverrides[i] ?? "").trim();
          const tapSuffixMatch =
            ov && ov.toUpperCase() !== "BDL+DE"
              ? ov.match(/\+(FDE|BDL\+DE|LA)$/i)
              : null;
          if (tapSuffixMatch && isJtrBase && isOverhead && !tapArmedJtrPoles.has(i)) {
            const newSuffix = tapSuffixMatch[1].toUpperCase();
            if (newSuffix === "BDL+DE") {
              addVolume(887, jtrCircuitMult, "JTR", `Fixed Dead End (BDL+DE) Baru Titik Sambung "${layer.label}" Tiang #${i + 1}`);
              addVolume(889, jtrCircuitMult, "JTR", `Bundle End Protection (BDL+DE) Baru Titik Sambung "${layer.label}" Tiang #${i + 1}`);
            } else if (newSuffix === "LA") {
              addVolume(886, jtrCircuitMult, "JTR", `Large Angle (LA) Baru Titik Sambung "${layer.label}" Tiang #${i + 1}`);
            } else {
              addVolume(887, jtrCircuitMult, "JTR", `Fixed Dead End (FDE) Baru Titik Sambung "${layer.label}" Tiang #${i + 1}`);
            }
          }
          continue;
        }

        const pMat = spec.mat;
        const pHeight = spec.height;
        const pDaN = spec.daN;
        const grdAtPole = layer.gardus?.[i];
        const hasGardu = Boolean(grdAtPole);
        const isGrounded = groundedSet.has(i);
        const kCode = effOverrides[i] || poleTypes[i]?.short || "";

        const tmCircuitMult = layer.underbuildHost?.circuits ?? 1;

        if (layer.jenisJaringan.includes("SUTM") && spec.supportsJtm) {
          // Uprating konduktor SUTM: cross arm & isolator tetap (tidak diganti)
          if (doKonstruksi) {
          const jtmCode =
            jtmOverrides[i] ||
            jtmPoleTypes[i]?.short ||
            ((i === 0 || i === layer.poles.length - 1) ? "A3 Pole" : "A1");

          emitSutmPoleKonstruksi(jtmCode, pMat, pHeight, `Tiang #${i + 1}`, tmCircuitMult, i);
          // Gardu Portal 2 Traves: traves Tiang 2 dihitung (default sama dengan Tiang 1).
          // 1 Traves (A1/B3): satu traves untuk kedua tiang, cukup konstruksi Tiang 1.
          if (
            grdAtPole &&
            grdAtPole.status !== "Existing" &&
            grdAtPole.jenis === "Portal" &&
            getPortalTravesMode(grdAtPole) === 2
          ) {
            emitSutmPoleKonstruksi(
              grdAtPole.pole2Konstruksi || jtmCode,
              pMat,
              pHeight,
              `Traves Tiang #2 Gardu Portal (Tiang #${i + 1})`,
              tmCircuitMult
            );
          }

          if (!hasGardu && isGrounded) {
            addVolume(37, 3, "JTM", `Lightning Arrester 24 kV JTM Tiang #${i + 1}`);
            addVolume(pMat === "Beton" ? 600 : 603, 1, "JTM", `Cross Arm Dudukan Arrester JTM Tiang #${i + 1}`);
            const ardeJtmRow = pMat === "Beton"
              ? (pHeight >= 14 ? 935 : pHeight === 13 ? 936 : pDaN >= 350 ? 937 : 938)
              : (pHeight >= 14 ? 939 : pHeight === 13 ? 940 : 941);
            addVolume(ardeJtmRow, 1, "JTM", `Arde Arrester JTM Tiang #${i + 1}`);
          }
          }
        } else if (layer.jenisJaringan === "SKUTM" && spec.supportsJtm) {
          const skutCode = kCode || "S";
          if (skutCode === "2xTrm") {
            addVolume(getSkutmAssemblyRow("deadend", konduktorSize, pMat, pHeight, pDaN), 2 * tmCircuitMult, "JTM", `Dead End Assembly MVTIC (2x) Tiang #${i + 1}`);
            addVolume(konduktorSize <= 120 ? 992 : 993, 2 * tmCircuitMult, "JTM", `Terminating Outdoor MVTIC (2x) Tiang #${i + 1}`);
          } else if (skutCode === "Trm") {
            addVolume(getSkutmAssemblyRow("deadend", konduktorSize, pMat, pHeight, pDaN), tmCircuitMult, "JTM", `Dead End Assembly MVTIC Tiang #${i + 1}`);
            addVolume(konduktorSize <= 120 ? 992 : 993, tmCircuitMult, "JTM", `Terminating Outdoor MVTIC Tiang #${i + 1}`);
          } else if (skutCode === "LA") {
            addVolume(getSkutmAssemblyRow("la", konduktorSize, pMat, pHeight, pDaN), tmCircuitMult, "JTM", `Large Angle Assembly MVTIC Tiang #${i + 1}`);
          } else {
            addVolume(getSkutmAssemblyRow("suspension", konduktorSize, pMat, pHeight, pDaN), tmCircuitMult, "JTM", `Suspension Assembly MVTIC Tiang #${i + 1}`);
          }

          if (doKonstruksi && !hasGardu && isGrounded) {
            addVolume(37, 3, "JTM", `Lightning Arrester 24 kV SKUTM Tiang #${i + 1}`);
            addVolume(pMat === "Beton" ? 600 : 603, 1, "JTM", `Cross Arm Arrester SKUTM Tiang #${i + 1}`);
            addVolume(pMat === "Beton" ? 937 : 941, 1, "JTM", `Arde Arrester SKUTM Tiang #${i + 1}`);
          }
        } else if (layer.jenisJaringan === "SKTM" && !isExistingLayer && doKonstruksi) {
          if (kCode === "TRM" || i === 0 || i === layer.poles.length - 1) {
            addVolume(konduktorSize <= 120 ? 992 : 993, 1, "JTM", `Terminating Outdoor 3 Core SKTM Titik #${i + 1}`);
            addVolume(767, 1, "JTM", `Patok Beton Tanda Kabel SKTM Titik #${i + 1}`);
          } else {
            const jntRow = konduktorSize <= 95 ? 997 : konduktorSize <= 185 ? 998 : 999;
            addVolume(jntRow, 1, "JTM", `Jointing Cold Shrink 3 Core SKTM Titik #${i + 1}`);
          }
        } else if (layer.jenisJaringan === "SKTR" && !isExistingLayer && doKonstruksi) {
          if (i === 0 || i === layer.poles.length - 1) {
            addVolume(904, 1, "JTR", `Pelindung Kabel Tanah TR Titik #${i + 1}`);
            addVolume(905, 1, "JTR", `Patok Beton Tanda Kabel SKTR Titik #${i + 1}`);
          }
        }

        // Aksesoris SKUTR / JTR / SR (termasuk jalur gabungan SUTM+SKUTR, Underbuild, SR, dan tiang sisipan JTR)
        if (isJtrBase && isOverhead) {
          if (isSrLayer) {
            const srCableSpec = resolveJtrOrSrCableSpec({
              jenisJaringan: layer.jenisJaringan,
              kabelTipe: layer.kabelTipe,
              kondukturUkuran: layer.kondukturUkuran,
            });
            const srPoleRow = resolveSrPoleSetRow({
              isThreePhase: srCableSpec.isThreePhaseSr,
              material: pMat,
              tinggi: pHeight,
              kekuatan: pDaN,
            });
            addVolume(
              srPoleRow,
              jtrCircuitMult,
              "JTR",
              `Material SR ${srCableSpec.isThreePhaseSr ? "3 Phasa" : "1 Phasa"} Tiang #${i + 1}`
            );
          } else {
            const jtrCode = isDualSutmSkutr(layer.jenisJaringan) || layer.jenisJaringan.includes("SUTM")
              ? (jtrOverrides[i] || computePoleTypes(layer.poles, "SKUTR", {}, suppressedSet, hostSet)[i]?.short || "S")
              : (jtrOverrides[i] || kCode || ((i === 0 || i === layer.poles.length - 1) ? "FDE" : "S"));

            if (jtrCode === "BDL+DE") {
              addVolume(887, jtrCircuitMult, "JTR", `Fixed Dead End Assembly JTR Tiang #${i + 1}`);
              addVolume(889, jtrCircuitMult, "JTR", `Bundle End Protection Assembly JTR Tiang #${i + 1}`);
            } else if (jtrCode === "FDE" || jtrCode === "FDE+FDE") {
              addVolume(887, jtrCircuitMult, "JTR", `Fixed Dead End Assembly JTR Tiang #${i + 1}`);
            } else if (jtrCode === "LA" || jtrCode.startsWith("LA+")) {
              addVolume(886, jtrCircuitMult, "JTR", `Large Angle Assembly JTR Tiang #${i + 1}`);
            } else {
              addVolume(885, jtrCircuitMult, "JTR", `Suspension Assembly JTR LVTC Tiang #${i + 1}`);
            }

            // Sistim Kumisan dihitung sesuai jumlah tiang terpasang JTR/SKUTR (di luar Druck Schoor & Treck Schoor)
            // Jaringan ganda TM + TR: kumisan mengikuti ukuran kabel TR
            const trKabelSize = isDualSutmSkutr(layer.jenisJaringan)
              ? layer.kondukturUkuranTr ?? konduktorSize
              : konduktorSize;
            const kumisanRow = trKabelSize <= 35 ? 890 : trKabelSize <= 50 ? 891 : 892;
            addVolume(kumisanRow, jtrCircuitMult, "JTR", `Sistim Kumisan JTR Tiang #${i + 1}`);
            jtrKumisanArmedPoles.add(i);
          }

          if (doKonstruksi && (!isJtmBase || !spec.supportsJtm) && isGrounded && !isSrLayer) {
            const ardeJtrRow = pMat === "Beton"
              ? 973
              : (pHeight <= 7 ? 977 : pDaN <= 100 ? 975 : pHeight >= 11 ? 976 : 974);
            addVolume(ardeJtrRow, 1, "JTR", `Arde JTR dengan BC Tiang #${i + 1}`);
          }
        }
      }

      if (doKonstruksi && !isExistingLayer && isJtrBase && isOverhead && !isSrLayer && (layer.standaloneBoxAppEndpointCount || 0) > 0) {
        addVolume(
          887,
          (layer.standaloneBoxAppEndpointCount || 0) * jtrCircuitMult,
          "JTR",
          `Fixed Dead End Terminasi Box APP "${layer.label}"`
        );
      }
    }

    // ─── 5a. MATERIAL SAMBUNGAN CABANG (TAP-OFF JUNCTION / SISIPAN) ──────────
    if (layer.branchTapSpecs && layer.branchTapSpecs.length > 0) {
      const isolatorType = options.defaultIsolator || "Porcelin";
      const isoTarikRow = isolatorType === "Polimer" ? 35 : 33;

      for (const tap of layer.branchTapSpecs) {
        // Sambungan tipe sama yang digabung: tidak ada material sambungan cabang
        if (tap.isMerged) continue;
        const spec = getPoleSpecAt(tap.poleIdx);
        const tapSize = tap.konduktorUkuran || (tap.jenisJaringan === "SR" ? 10 : 70);
        const hostSize = tap.hostKonduktorUkuran || layer.kondukturUkuran || 70;
        const ccoRow = resolveCcoRow(hostSize, tapSize);
        const tapPrefix = tap.isExistingHost ? "Baru Titik Sambung" : "Cabang";

        if (tap.jenisJaringan === "SR") {
          const srSpec = resolveJtrOrSrCableSpec({
            jenisJaringan: "SR",
            kabelTipe: tap.kabelTipe,
            kondukturUkuran: tap.konduktorUkuran,
          });
          const srPoleRow = resolveSrPoleSetRow({
            isThreePhase: srSpec.isThreePhaseSr,
            material: spec.mat,
            tinggi: spec.height,
            kekuatan: spec.daN,
          });
          const ccoQty = srSpec.isThreePhaseSr ? 4 : 2;
          addVolume(srPoleRow, 1, "JTR", `Material SR ${srSpec.isThreePhaseSr ? "3 Phasa" : "1 Phasa"} ${tapPrefix} "${layer.label}" Tiang #${tap.poleIdx + 1}`);
          addVolume(ccoRow, ccoQty, "JTR", `CCO Sambungan Junction SR (${tapPrefix}) "${layer.label}" Tiang #${tap.poleIdx + 1}`);
        } else if (tap.jenisJaringan.includes("SKUTR") || tap.jenisJaringan.includes("Underbuild")) {
          const jtrPrefix = tap.isExistingHost ? "Baru Titik Sambung" : "Cabang JTR";
          if (tap.konstruksiCode === "BDL+DE") {
            addVolume(887, 1, "JTR", `Fixed Dead End (BDL+DE) ${jtrPrefix} "${layer.label}" Tiang #${tap.poleIdx + 1}`);
            addVolume(889, 1, "JTR", `Bundle End Protection ${jtrPrefix} "${layer.label}" Tiang #${tap.poleIdx + 1}`);
          } else if (tap.konstruksiCode === "LA") {
            addVolume(886, 1, "JTR", `Large Angle (LA) ${jtrPrefix} "${layer.label}" Tiang #${tap.poleIdx + 1}`);
          } else {
            addVolume(887, 1, "JTR", `Fixed Dead End (FDE) ${jtrPrefix} "${layer.label}" Tiang #${tap.poleIdx + 1}`);
          }
          if (!jtrKumisanArmedPoles.has(tap.poleIdx)) {
            const kumisanRow = tapSize <= 35 ? 890 : tapSize <= 50 ? 891 : 892;
            addVolume(kumisanRow, 1, "JTR", `Sistim Kumisan Tap-Off JTR pada "${layer.label}"`);
            jtrKumisanArmedPoles.add(tap.poleIdx);
          }
          addVolume(ccoRow, 4, "JTR", `CCO Sambungan Junction JTR (${jtrPrefix}) "${layer.label}" Tiang #${tap.poleIdx + 1}`);
        } else if (tap.jenisJaringan === "SKTR") {
          addVolume(ccoRow, 4, "JTR", `CCO Sambungan Junction SKTR (${tapPrefix}) "${layer.label}" Tiang #${tap.poleIdx + 1}`);
        }

        if (tap.jenisJaringan.includes("SUTM") && spec.supportsJtm) {
          if (tap.isExistingHost && !jtmTapArmedPoles.has(tap.poleIdx)) {
            const a3Row = spec.mat === "Beton" ? 640 : (spec.height >= 14 ? 641 : spec.height === 13 ? 642 : 643);
            addVolume(a3Row, 1, "JTM", `Cross Arm Type A3 Tap-Off SUTM (${layer.label})`);
            addVolume(isoTarikRow, 3, "JTM", `Isolator Tarik 20 kV Tap-Off SUTM (${layer.label})`);
            jtmTapArmedPoles.add(tap.poleIdx);
          }
          const llcRow = tapSize <= 70 ? 149 : tapSize <= 150 ? 150 : 151;
          addVolume(llcRow, 3, "JTM", `Live Line Connector Tap-Off SUTM (${layer.label})`);
          addVolume(ccoRow, 3, "JTM", `CCO Sambungan Junction SUTM (${layer.label}) Tiang #${tap.poleIdx + 1}`);
        } else if (tap.jenisJaringan === "SKUTM" && spec.supportsJtm) {
          addVolume(getSkutmAssemblyRow("deadend", tapSize, spec.mat, spec.height, spec.daN), 1, "JTM", `Dead End Assembly Cabang SKUTM (${layer.label})`);
          addVolume(tapSize <= 120 ? 992 : 993, 1, "JTM", `Terminating Outdoor Cabang SKUTM (${layer.label})`);
          addVolume(ccoRow, 3, "JTM", `CCO Sambungan Junction SKUTM (${layer.label}) Tiang #${tap.poleIdx + 1}`);
        } else if (tap.jenisJaringan === "SKTM" && spec.supportsJtm) {
          addVolume(ccoRow, 3, "JTM", `CCO Sambungan Junction SKTM (${layer.label}) Tiang #${tap.poleIdx + 1}`);
        }
      }
    }

    // ─── 5b. BOX APP (KWH METER) ──────────────────────────────────────────────
    if (layer.boxApps && Object.keys(layer.boxApps).length > 0) {
      for (const [poleIdxStr, boxCfg] of Object.entries(layer.boxApps)) {
        const poleIdx = Number(poleIdxStr);
        const poleSpec = getPoleSpecAt(poleIdx);
        const entries = buildBoxAppRabEntries(boxCfg, {
          material: poleSpec.mat,
          tinggi: poleSpec.height,
          kekuatan: poleSpec.daN,
        });
        for (const item of entries) {
          addSheetVolume(
            item.sheet,
            item.row,
            item.qty,
            item.category,
            `${item.note || "Box APP"} pada "${layer.label}" (Tiang #${poleIdx + 1})`
          );
        }
      }
    } else if (layer.boxAppCount && layer.boxAppCount > 0) {
      const kvaStr = String(layer.boxAppKva || 197);
      const fallbackCfg: BoxAppConfig = {
        kva: kvaStr,
        jenisPengukuran: inferBoxAppJenisFromKva(kvaStr),
        dudukan: "Tiang",
      };
      const entries = buildBoxAppRabEntries(fallbackCfg, {
        material: layerMaterial,
        tinggi: layerHeight,
        kekuatan: layerDaN,
      });
      for (const item of entries) {
        addSheetVolume(item.sheet, item.row, layer.boxAppCount * item.qty, item.category, item.note || `Box APP (${kvaStr} kVA)`);
      }
    }
  }

  // ─── 5c. BOX APP MANDIRI (TEMBOK / STANDALONE) ─────────────────────────────
  if (options.standaloneBoxApps && options.standaloneBoxApps.length > 0) {
    for (const sBox of options.standaloneBoxApps) {
      const cfg = sBox.config || {};
      const effectiveCfg: BoxAppConfig = {
        ...cfg,
        dudukan: cfg.dudukan || "Tembok",
        oldDudukan: cfg.oldDudukan || cfg.dudukan || "Tembok",
      };
      const entries = buildBoxAppRabEntries(effectiveCfg);
      for (const item of entries) {
        addSheetVolume(item.sheet, item.row, item.qty, item.category, item.note || "Box APP Tembok");
      }
    }
  }

  activeSheet = "pasang";

  // ─── 5d. OUTLET / JURUSAN BARU & REHAB INLET (DARI CATATAN KHUSUS) ────────
  if (options.mapNotes && options.mapNotes.length > 0) {
    for (const note of options.mapNotes) {
      const specialEntries = buildSpecialWorkRabEntriesFromNote(note);
      for (const entry of specialEntries) {
        addSheetVolume(
          entry.sheet,
          entry.row,
          entry.qty,
          entry.category,
          `${entry.note || note.targetLabel || "Pekerjaan Tambahan"}`
        );
      }
    }
  }

  // ─── 5e. PAKET SAMBUNGAN RUMAH UNTUK PERLUASAN SKUTR ──────────────────────
  if (skutrPerluasanRef) {
    const srRow = resolveSrPoleSetRow({
      isThreePhase: false,
      material: skutrPerluasanRef.material,
      tinggi: skutrPerluasanRef.tinggi,
      kekuatan: skutrPerluasanRef.kekuatan,
    });
    addSheetVolume("pasang", srRow, SKUTR_PERLUASAN_SR_SET, "JTR", `Penambahan Sambungan Rumah (SR) Perluasan SKUTR "${skutrPerluasanRef.label}"`);
    addSheetVolume(
      "pasang",
      SR_KABEL_2X10_ROW,
      SKUTR_PERLUASAN_SR_KABEL_M,
      "JTR",
      `Kabel SR NFA2X 2x10 mm² Penambahan Sambungan Rumah Perluasan SKUTR "${skutrPerluasanRef.label}"`
    );
  }

  // ─── 6. PEKERJAAN UMUM, TAGGING, GAMBAR & KOMISIONING ─────────────────────
  if (totalPolesCount > 0 || totalGarduCount > 0 || totalJtmLengthM > 0 || totalJtrLengthM > 0) {
    if (totalPolesCount + totalGarduCount > 0) {
      // Tagging Koordinat Jaringan
      addVolume(1047, totalPolesCount + totalGarduCount, "JTM", `Tagging Koordinat (${totalPolesCount} tiang + ${totalGarduCount} gardu)`);
    }

    if (options.includeTestingDocs) {
      // Gambar Revisi As Built Drawing HVS A4
      addVolume(1049, 1, "JTM", `Gambar Revisi As Built Drawing`);
      // Foto Dokumentasi
      addVolume(1053, 1, "JTM", `Foto Dokumentasi Glosy A4`);
    }

    if (options.includeCommissioning) {
      // Komisioning JTM (kms)
      if (totalJtmLengthM > 0) {
        const jtmKms = Number((totalJtmLengthM / 1000).toFixed(3));
        addVolume(1050, jtmKms, "JTM", `Komisioning & Testing JTM (${jtmKms} kms)`);
      }
      // Komisioning JTR (kms)
      if (totalJtrLengthM > 0) {
        const jtrKms = Number((totalJtrLengthM / 1000).toFixed(3));
        addVolume(1051, jtrKms, "JTR", `Komisioning & Testing JTR (${jtrKms} kms)`);
      }
      // Komisioning Gardu (unit)
      if (totalGarduCount > 0) {
        addVolume(1052, totalGarduCount, "GARDU", `Komisioning Gardu (${totalGarduCount} unit)`);
      }
    }
  }

  // Build sorted results helper
  const buildSheetItems = (
    volMap: Map<number, { volJtm: number; volGardu: number; volJtr: number; details: string[] }>,
    rateFactor: number = 1,
    upahOnly: boolean = false
  ) => {
    const sheetItems: RabItemResult[] = [];
    let sheetTotalJtmItems = 0;
    let sheetTotalGarduItems = 0;
    let sheetTotalJtrItems = 0;
    let sheetTotalVolJtm = 0;
    let sheetTotalVolGardu = 0;
    let sheetTotalVolJtr = 0;
    let sheetSubBahan = 0;
    let sheetSubUpah = 0;
    let sheetSubJtm = 0;
    let sheetSubGardu = 0;
    let sheetSubJtr = 0;
    let sheetGrand = 0;
    let withPrice = 0;
    let missingPrice = 0;

    const sortedRows = Array.from(volMap.keys()).sort((a, b) => a - b);
    for (const row of sortedRows) {
      const catItem = RAB_CATALOG_BY_ROW.get(row)!;
      const vol = volMap.get(row)!;
      const totalVolume = Number((vol.volJtm + vol.volGardu + vol.volJtr).toFixed(3));

      if (vol.volJtm > 0) { sheetTotalJtmItems++; sheetTotalVolJtm += vol.volJtm; }
      if (vol.volGardu > 0) { sheetTotalGarduItems++; sheetTotalVolGardu += vol.volGardu; }
      if (vol.volJtr > 0) { sheetTotalJtrItems++; sheetTotalVolJtr += vol.volJtr; }

      const hsBahanRaw = !upahOnly && catItem.harga_satuan_bahan !== undefined ? catItem.harga_satuan_bahan : null;
      const hsUpahRaw = catItem.harga_satuan_upah !== undefined ? catItem.harga_satuan_upah : null;
      const hsBahan = hsBahanRaw !== null ? Math.round(hsBahanRaw * rateFactor) : null;
      const hsUpah = hsUpahRaw !== null ? Math.round(hsUpahRaw * rateFactor) : null;

      let hargaBahan: number | null = null;
      let hargaUpah: number | null = null;
      let jumlahHarga: number | null = null;

      if (hsBahan === null && hsUpah === null) {
        missingPrice++;
      } else {
        withPrice++;
        if (hsBahan !== null) {
          hargaBahan = totalVolume * hsBahan;
          sheetSubBahan += hargaBahan;
        }
        if (hsUpah !== null) {
          hargaUpah = totalVolume * hsUpah;
          sheetSubUpah += hargaUpah;
        }
        jumlahHarga = (hargaBahan || 0) + (hargaUpah || 0);
        sheetGrand += jumlahHarga;

        const unitRate = (hsBahan || 0) + (hsUpah || 0);
        if (vol.volJtm > 0) sheetSubJtm += vol.volJtm * unitRate;
        if (vol.volGardu > 0) sheetSubGardu += vol.volGardu * unitRate;
        if (vol.volJtr > 0) sheetSubJtr += vol.volJtr * unitRate;
      }

      sheetItems.push({
        row,
        section: catItem.section,
        subsection: catItem.subsection || null,
        description: catItem.description,
        satuan: catItem.satuan,
        volJtm: vol.volJtm,
        volGardu: vol.volGardu,
        volJtr: vol.volJtr,
        totalVolume,
        hargaSatuanBahan: hsBahan,
        hargaSatuanUpah: hsUpah,
        hargaBahan,
        hargaUpah,
        jumlahHarga,
        details: vol.details,
      });
    }

    return {
      items: sheetItems,
      totalJtmItems: sheetTotalJtmItems,
      totalGarduItems: sheetTotalGarduItems,
      totalJtrItems: sheetTotalJtrItems,
      totalVolumeJtm: sheetTotalVolJtm,
      totalVolumeGardu: sheetTotalVolGardu,
      totalVolumeJtr: sheetTotalVolJtr,
      subtotalBahan: sheetSubBahan,
      subtotalUpah: sheetSubUpah,
      subtotalJtm: sheetSubJtm,
      subtotalGardu: sheetSubGardu,
      subtotalJtr: sheetSubJtr,
      grandTotal: sheetGrand,
      totalItemsWithPrice: withPrice,
      totalItemsMissingPrice: missingPrice,
    };
  };

  const pasangBuilt = buildSheetItems(rowVolumes, 1, false);
  const bongkarBuilt = buildSheetItems(bongkarVolumes, 0.6, true);
  const perbaikanBuilt = buildSheetItems(perbaikanVolumes, 0.4, true);

  return {
    items: pasangBuilt.items,
    bongkarItems: bongkarBuilt.items,
    perbaikanItems: perbaikanBuilt.items,
    warnings,
    totalJtmItems: pasangBuilt.totalJtmItems,
    totalGarduItems: pasangBuilt.totalGarduItems,
    totalJtrItems: pasangBuilt.totalJtrItems,
    totalVolumeJtm: pasangBuilt.totalVolumeJtm,
    totalVolumeGardu: pasangBuilt.totalVolumeGardu,
    totalVolumeJtr: pasangBuilt.totalVolumeJtr,
    subtotalBahan: pasangBuilt.subtotalBahan,
    subtotalUpah: pasangBuilt.subtotalUpah,
    subtotalJtm: pasangBuilt.subtotalJtm,
    subtotalGardu: pasangBuilt.subtotalGardu,
    subtotalJtr: pasangBuilt.subtotalJtr,
    subtotalBongkar: bongkarBuilt.grandTotal,
    subtotalPerbaikan: perbaikanBuilt.grandTotal,
    grandTotal: pasangBuilt.grandTotal,
    grandTotalWithBongkarPerbaikan:
      pasangBuilt.grandTotal + bongkarBuilt.grandTotal + perbaikanBuilt.grandTotal,
    totalItemsWithPrice: pasangBuilt.totalItemsWithPrice,
    totalItemsMissingPrice: pasangBuilt.totalItemsMissingPrice,
  };
}
