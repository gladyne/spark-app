import type {
  SchematicKop,
  SchematicNode,
  SurveyFormData,
} from "../../types/schematic";
import { getDefaultSurveyData } from "../../types/schematic";
import type { Connection, JunctionInfo } from "../../types/spark";
import { resolveTitikPengambilanKeys, type RoadLayerLike } from "../geoRoads";

export interface AutoSurveyMetadata {
  namaPekerjaan?: string;
  titikKoordinat?: string;
  nomorGambar?: string;
}

const PLACEHOLDER_JOB_NAMES = new Set([
  "",
  "-",
  "memuat project...",
  "draft baru",
  "proyek tanpa judul",
  "project peta",
  "pembangunan jaringan distribusi",
]);

export function isPlaceholderJobName(value?: string | null): boolean {
  const normalized = (value || "").trim().toLowerCase();
  return PLACEHOLDER_JOB_NAMES.has(normalized);
}

/**
 * Format Nomor Gambar standar sementara: JAR/{index gambar}/{MM}/{YYYY}
 * Contoh: JAR/01/12/2026
 */
export function formatNomorGambarDefault(
  imageIndex: number = 1,
  date: Date = new Date()
): string {
  const safeIdx = Number.isFinite(imageIndex) && imageIndex >= 1 ? Math.floor(imageIndex) : 1;
  const idxStr = String(safeIdx).padStart(2, "0");
  const monthStr = String(date.getMonth() + 1).padStart(2, "0");
  const yearStr = String(date.getFullYear());
  return `JAR/${idxStr}/${monthStr}/${yearStr}`;
}

/**
 * Hitung indeks proyek (1-based, urut waktu dibuat terlama -> terbaru) untuk penomoran gambar.
 */
export function computeProjectDrawIndex(
  projects: Array<{ id: string; createdAt?: string | Date }>,
  projectId?: string
): number {
  if (!projectId || !Array.isArray(projects) || projects.length === 0) return 1;
  const sorted = [...projects].sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  });
  const pos = sorted.findIndex((p) => p.id === projectId);
  return pos >= 0 ? pos + 1 : 1;
}

export function formatTitikPengambilanCoord(lat: number, lng: number): string {
  return `${lat.toFixed(6)} / ${lng.toFixed(6)}`;
}

/**
 * Mengambil koordinat GPS Titik Pengambilan dari node skematik (isStartPoint) atau layer peta.
 */
export function extractTitikPengambilanCoord(
  nodes: SchematicNode[] = [],
  mapLayers: RoadLayerLike[] = [],
  junctions: JunctionInfo[] = [],
  connections: Connection[] = []
): string {
  // 1. Prioritas: resolver Titik Pengambilan langsung dari layer peta
  const validMapLayers = mapLayers.filter((l) => l.poles && l.poles.length > 0);
  if (validMapLayers.length > 0) {
    const startKeys = resolveTitikPengambilanKeys(validMapLayers, junctions, connections);
    for (const l of validMapLayers) {
      for (let i = 0; i < l.poles.length; i++) {
        if (startKeys.has(`${l.id}-${i}`)) {
          const [lat, lng] = l.poles[i];
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            return formatTitikPengambilanCoord(lat, lng);
          }
        }
      }
    }
  }

  // 2. Node skematik yang ditandai sebagai Titik Pengambilan (isStartPoint)
  const startNode = nodes.find(
    (n) => n.isStartPoint && typeof n.lat === "number" && typeof n.lng === "number"
  );
  if (startNode) {
    return formatTitikPengambilanCoord(startNode.lat!, startNode.lng!);
  }

  // 3. Fallback: node eksisting / tiang pertama yang memiliki koordinat GPS
  const fallbackNode =
    nodes.find(
      (n) => n.type === "tiang-existing" && typeof n.lat === "number" && typeof n.lng === "number"
    ) || nodes.find((n) => typeof n.lat === "number" && typeof n.lng === "number");
  if (fallbackNode) {
    return formatTitikPengambilanCoord(fallbackNode.lat!, fallbackNode.lng!);
  }

  if (validMapLayers.length > 0 && validMapLayers[0].poles[0]) {
    const [lat, lng] = validMapLayers[0].poles[0];
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return formatTitikPengambilanCoord(lat, lng);
    }
  }

  return "";
}

/**
 * Mengisi field metadata survei yang masih kosong/placeholder tanpa menimpa editan manual pengguna.
 */
export function applyAutoSurveyMetadata(
  currentSurvey: SurveyFormData | undefined,
  currentKop: SchematicKop,
  auto: AutoSurveyMetadata
): { surveyData: SurveyFormData; kop: SchematicKop; changed: boolean } {
  const baseSurvey = currentSurvey || getDefaultSurveyData(currentKop);
  const curSurveyKop = baseSurvey.kop;

  const cleanAutoNama = !isPlaceholderJobName(auto.namaPekerjaan)
    ? auto.namaPekerjaan!.trim()
    : "";
  const cleanAutoCoord = (auto.titikKoordinat || "").trim();
  const cleanAutoNomor = (auto.nomorGambar || "").trim();

  let nextSurveyNama = curSurveyKop.namaPekerjaan || "";
  let nextKopNama = currentKop.namaPekerjaan || "";
  let nextTitikCoord = curSurveyKop.titikKoordinat || "";
  let nextSurveyNomor = curSurveyKop.nomorGambar || "";
  let nextKopNomor = currentKop.nomorGambar || "";

  let changed = false;

  if (cleanAutoNama) {
    if (isPlaceholderJobName(nextSurveyNama)) {
      nextSurveyNama = cleanAutoNama;
      changed = true;
    }
    if (isPlaceholderJobName(nextKopNama)) {
      nextKopNama = cleanAutoNama;
      changed = true;
    }
  } else if (!isPlaceholderJobName(nextKopNama) && isPlaceholderJobName(nextSurveyNama)) {
    nextSurveyNama = nextKopNama;
    changed = true;
  }

  if (cleanAutoCoord && (!nextTitikCoord.trim() || nextTitikCoord.trim() === "-")) {
    nextTitikCoord = cleanAutoCoord;
    changed = true;
  }

  if (cleanAutoNomor) {
    if (!nextSurveyNomor.trim() || nextSurveyNomor.trim() === "-") {
      nextSurveyNomor = cleanAutoNomor;
      changed = true;
    }
    if (!nextKopNomor.trim() || nextKopNomor.trim() === "-") {
      nextKopNomor = cleanAutoNomor;
      changed = true;
    }
  }

  const nextKop: SchematicKop = {
    ...currentKop,
    namaPekerjaan: nextKopNama,
    nomorGambar: nextKopNomor,
  };

  const nextSurvey: SurveyFormData = {
    ...baseSurvey,
    kop: {
      ...curSurveyKop,
      namaPekerjaan: nextSurveyNama,
      titikKoordinat: nextTitikCoord,
      nomorGambar: nextSurveyNomor,
    },
  };

  return { surveyData: nextSurvey, kop: nextKop, changed };
}
