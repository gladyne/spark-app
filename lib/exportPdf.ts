import type { PoleTypeResult } from "./computePoleData";
import type {
  PoleData,
  SchoorConfig,
  GarduConfig,
  Connection,
  JunctionInfo,
  MapNote,
} from "../types/spark";
import type { LayerStat } from "../components/modals/RekapModal";
import {
  buildSceneFromMapExport,
  exportVectorSceneToPdf,
  type VectorKopMeta,
} from "./vectorSchematicPdf";
import { fetchOsmRoadsForLayers, type GeoRoadSegment } from "./geoRoads";

export interface LayerDrawData {
  id: number;
  label: string;
  poles: [number, number][];
  line: [number, number][]; // route line from OSRM / lurus
  poleTypes: PoleTypeResult[]; // per-pole construction type
  jenisJaringan: string;
  statusJaringan: string;
  materialTiang?: string;
  tinggiTiang?: number;
  kondukturJenis?: "AAAC" | "AAAC/S";
  kondukturUkuran?: number;
  offsetSide?: number;
  gardus?: Record<number, GarduConfig>;
  schoors?: Record<number, SchoorConfig>;
  poleData?: PoleData[];
  konstruksiOverrides?: Record<number, string>;
  sisipPoles?: Record<number, import("../types/spark").SisipPoleConfig>;
  branchTapSpecs?: import("./networkGrouping").BranchTapSpec[];
}

export interface ExportPdfOptions {
  projectTitle: string;
  layers: LayerDrawData[];
  // stats for BOM panel
  poles: [number, number][];
  poleData: PoleData[];
  effectiveSchoors: Record<number, SchoorConfig>;
  gardus: Record<number, GarduConfig>;
  jenisJaringan: string;
  statusJaringan: string;
  totalLengthM: number;
  tinggiTiang: number;
  materialTiang: string;
  jarakGawang: number;
  kondukturUkuran: number;
  activeBranchCount: number;
  savedLayerStats: LayerStat[];
  connections?: Connection[];
  junctions?: JunctionInfo[];
  kopOverrides?: Partial<VectorKopMeta>;
  roads?: GeoRoadSegment[];
  mapNotes?: MapNote[];
}

/**
 * Mengekspor skematik jaringan langsung dari Peta (Map Mode) ke PDF vektor A4 Landscape
 * berstandar PLN dengan Kop resmi, Tabel Legend/BOM, geometri belokan riil lapangan,
 * koordinat GPS awal/akhir, dan penempatan label anti-tumpuk.
 */
export async function exportToPdf(opts: ExportPdfOptions): Promise<void> {
  let roads = opts.roads;
  if (!roads || roads.length === 0) {
    roads = await fetchOsmRoadsForLayers(opts.layers, 5500);
  }

  const scene = buildSceneFromMapExport({
    projectTitle: opts.projectTitle,
    layers: opts.layers,
    connections: opts.connections,
    junctions: opts.junctions,
    savedLayerStats: opts.savedLayerStats,
    poles: opts.poles,
    poleData: opts.poleData,
    effectiveSchoors: opts.effectiveSchoors,
    gardus: opts.gardus,
    jenisJaringan: opts.jenisJaringan,
    statusJaringan: opts.statusJaringan,
    totalLengthM: opts.totalLengthM,
    tinggiTiang: opts.tinggiTiang,
    materialTiang: opts.materialTiang,
    kondukturUkuran: opts.kondukturUkuran,
    activeBranchCount: opts.activeBranchCount,
    kopOverrides: opts.kopOverrides,
    roads,
    mapNotes: opts.mapNotes,
  });

  const safeTitle = (opts.projectTitle || "SKEMATIK_PLN")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "SKEMATIK_PLN";
  const dateStr = new Date().toISOString().slice(0, 10);
  await exportVectorSceneToPdf(scene, `SKEMATIK_${safeTitle}_${dateStr}.pdf`);
}
