import type { PoleTypeResult } from "./computePoleData";
import type {
  BoxAppConfig,
  Connection,
  GarduConfig,
  JunctionInfo,
  MapAnnotation,
  MapNote,
  PoleData,
  SchoorConfig,
  StandaloneBoxApp,
} from "../types/spark";
import type { LayerStat } from "../components/modals/RekapModal";
import {
  buildSceneFromMapExport,
  exportVectorSceneToPdf,
  type VectorKopMeta,
} from "./vectorSchematicPdf";
import { fetchOsmRoadsForLayers, type GeoRoadSegment } from "./geoRoads";
import { calculateRabVolumes } from "./rab/rabMapper";
import type { RabSummary } from "./rab/types";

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
  kondukturUkuranTr?: number;
  kabelTipe?: string;
  offsetSide?: number;
  gardus?: Record<number, GarduConfig>;
  boxApps?: Record<number, BoxAppConfig>;
  schoors?: Record<number, SchoorConfig>;
  poleData?: PoleData[];
  konstruksiOverrides?: Record<number, string>;
  sisipPoles?: Record<number, import("../types/spark").SisipPoleConfig>;
  underbuildHost?: import("../types/spark").UnderbuildHostRef;
  branchTapSpecs?: import("./networkGrouping").BranchTapSpec[];
  garduTiang2?: { start?: boolean; end?: boolean };
  upratingSpans?: import("../types/spark").UpratingSpan[];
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
  projectId?: string;
  schematicState?: {
    kop?: Partial<import("../types/schematic").SchematicKop>;
    surveyData?: import("../types/schematic").SurveyFormData;
    updatedAt?: number;
  };
  kopOverrides?: Partial<VectorKopMeta>;
  roads?: GeoRoadSegment[];
  mapNotes?: MapNote[];
  mapAnnotations?: MapAnnotation[];
  standaloneBoxApps?: StandaloneBoxApp[];
  rabSummary?: RabSummary;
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
    projectId: opts.projectId,
    schematicState: opts.schematicState,
    kopOverrides: opts.kopOverrides,
    roads,
    mapNotes: opts.mapNotes,
    mapAnnotations: opts.mapAnnotations,
    standaloneBoxApps: opts.standaloneBoxApps,
  });

  const resolvedRabSummary: RabSummary | undefined =
    opts.rabSummary ??
    (opts.layers.length > 0
      ? calculateRabVolumes(
          opts.layers.map((l) => ({
            id: l.id,
            label: l.label,
            poles: l.poles,
            line: l.line,
            jenisJaringan: l.jenisJaringan,
            statusJaringan: l.statusJaringan,
            materialTiang: l.materialTiang,
            tinggiTiang: l.tinggiTiang,
            kondukturJenis: l.kondukturJenis,
            kondukturUkuran: l.kondukturUkuran,
            kondukturUkuranTr: l.kondukturUkuranTr,
            kabelTipe: l.kabelTipe,
            offsetSide: l.offsetSide,
            gardus: l.gardus,
            schoors: l.schoors,
            poleData: l.poleData,
            konstruksiOverrides: l.konstruksiOverrides,
            sisipPoles: l.sisipPoles,
            underbuildHost: l.underbuildHost,
            upratingSpans: l.upratingSpans,
            branchTapSpecs: l.branchTapSpecs,
          })),
          {
            mapNotes: opts.mapNotes,
            standaloneBoxApps: opts.standaloneBoxApps,
          }
        )
      : undefined);

  const safeTitle = (opts.projectTitle || "SKEMATIK_PLN")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "SKEMATIK_PLN";
  const dateStr = new Date().toISOString().slice(0, 10);
  await exportVectorSceneToPdf(scene, `SKEMATIK_${safeTitle}_${dateStr}.pdf`, resolvedRabSummary);
}
