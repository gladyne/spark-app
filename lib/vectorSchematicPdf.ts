import type { jsPDF } from "jspdf";
import type {
  SchematicData,
  SchematicKop,
  SchematicNode,
  SchematicEdge,
  SchematicObstacle,
  SurveyFormData,
} from "../types/schematic";
import { isPlaceholderJobName } from "./schematic/surveyMetadata";
import type {
  BoxAppConfig,
  Connection,
  GarduConfig,
  JunctionInfo,
  MapAnnotation,
  MapNote,
  NetworkLayer,
  PoleData,
  SchoorConfig,
  StandaloneBoxApp,
} from "../types/spark";
import { DEFAULT_NOTE_OFFSET, getMapNoteStyle, getWorksBadgeText } from "./mapNoteStyles";
import {
  formatGarduUpratingText,
  formatMapNoteSummaryLines,
  getNoteWorks,
  sanitizeNoteTargetLabel,
} from "./rab/specialWorkRab";
import {
  computeGroundedIndices,
  computePoleTypes,
  filterJtmJunctionSets,
  isDualSutmSkutr,
  isStatusExisting,
  layerHasJtm,
  poleSupportsJtm,
  parseDualKonstruksiOverride,
  resolveHostJunctionDisplayCode,
  resolveHostJunctionDisplayParts,
  type PoleTypeResult,
} from "./computePoleData";
import { resolveJunctionSets } from "./networkGrouping";
import { collectPortalHosts, findPortalHostAt, getPortalTravesLabel, PORTAL_PDF_GAP_MM } from "./garduPortal";
import {
  describeUpratingKonduktorBaru,
  describeUpratingKonduktorLama,
  describeUpratingTiang,
  findTiangUpratingAt,
  getUpratingSymbolLayout,
  resolveUpratingSideJenis,
} from "./uprating";
import { sliceHostSpanGeometry } from "./underbuildUtils";
import {
  arrowHeadPolygon,
  ellipsePolygon,
  getObstacleBounds,
  isBoxObstacle,
  isLineShapeKind,
  polylineMidpoint,
  rectEdgePointToward,
  trimPolylineForArrows,
  NOTE_FONT_PX,
} from "./schematic/annotations";
import type { LayerStat } from "../components/modals/RekapModal";
import { haversineMeters } from "./geo";
import {
  buildCombinedMapRoads,
  resolveTitikPengambilanKeys,
  type GeoRoadSegment,
} from "./geoRoads";
import { getLayerColor } from "./layerColors";
import { offsetCartesianPolyline } from "./underbuildUtils";
import {
  SPARK_ASSET_COLORS,
  getCableStyle,
  getNodeLabelConfig,
  getUpratingTrafoTriangles,
} from "./assetStyles";
import type { RabSummary, RabItemResult } from "./rab/types";
import {
  UP3_KOP_LAYOUT,
  renderKupangSheetChrome,
  createPdfCanvasAdapter,
  createSvgCanvasAdapter,
  formatKupangDate,
  type VectorKopPersetujuan,
  type VectorCanvasTarget,
} from "./schematic/kopUp3KupangRenderer";

// ─── Public Scene Types ───────────────────────────────────────────────────────

export interface RectBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface VectorKopMeta {
  unitHeader: string;
  ulpName: string;
  projectTitle: string;
  disurveyOleh: string;
  tglSurvey: string;
  diperiksaOleh: string;
  tglPeriksa: string;
  disetujuiOleh: string;
  tglSetuju: string;
  paperSizeLabel: string;
  pageLabel: string;
  customLogoUrl?: string;
  dataPelanggan?: string;
  alamat?: string;
  permohonan?: string;
  daya?: string;
  keterangan?: string;
  titikKoordinat?: string;
  nomorGambar?: string;
  revisi?: string;
  halaman?: string;
  tanggal?: string;
  persetujuan?: [VectorKopPersetujuan, VectorKopPersetujuan, VectorKopPersetujuan];
  networkSummary?: {
    jtm: {
      namaPenyulang: string;
      titikPengambilan: string;
      konstruksiPengambilan: string;
      konduktorPengambilan: string;
      ukuranKonduktor: string;
    };
    gardu: {
      kodeGardu: string;
      kapasitasGardu: string;
      bebanGardu: string;
      tipePhbTr: string;
    };
    jtr: {
      jurusanPengambilan: string;
      konstruksiEksisting: string;
      kabelPowerEksisting: string;
      ukuranKabelPower: string;
      jarakGarduKeLokasi: string;
    };
  };
  pengukuran?: {
    kodeGardu: string;
    kodeJtr: string;
    bebanUtama: { r: string; s: string; t: string; n: string };
    bebanJurusan: { nama: string; r: string; s: string; t: string; n: string };
    tegUtama: { rn: string; sn: string; tn: string; rs: string; rt: string; st: string };
    tegJurusan: { nama: string; rn: string; sn: string; tn: string; rs: string; rt: string; st: string };
    jtrRn: string;
    jtrSn: string;
    jtrTn: string;
    teganganApp: string;
    idpel: string;
  };
}

export type VectorSymbolType =
  | "tiang-existing-beton"
  | "tiang-existing-baja"
  | "tiang-rencana-beton"
  | "tiang-rencana-baja"
  | "kabel-existing"
  | "kabel-existing-tr"
  | "kabel-rencana-tm"
  | "kabel-rencana-tr"
  | "kabel-skutr-perluasan"
  | "kabel-skutm"
  | "kabel-sktm"
  | "kabel-sktr"
  | "konstruksi-box"
  | "schoor-treck"
  | "schoor-druck"
  | "schoor-kontramast"
  | "arrester"
  | "grounding"
  | "gardu-portal"
  | "gardu-cantol"
  | "gardu-uprating"
  | "box-app"
  | "obstacle-building"
  | "obstacle-road"
  | "obstacle-alley"
  | "obstacle-fence"
  | "uprating-bongkar"
  | "uprating-konduktor"
  | "uprating-tiang";

export interface VectorLegendRow {
  simbolType: VectorSymbolType;
  simbolCode?: string;
  uraian: string;
  vol: string;
  sat: string;
}

export interface VectorObstacleItem {
  kind: "building" | "road" | "alley" | "fence";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotationDeg?: number;
  color?: string;
  points?: { x: number; y: number }[];
  roadWidth?: number;
  label?: string;
}

export interface VectorEdgeStroke {
  pts: { x: number; y: number }[];
  stroke: string;
  strokeWidthMm: number;
  dashPatternMm?: [number, number];
}

export interface VectorSpanLabel {
  midX: number;
  midY: number;
  angleDeg: number; // SVG clockwise degrees (-90 < angle <= 90)
  worldX: number;
  worldY: number;
  text: string;
  color: string;
  fontSizePt: number;
  box: RectBox;
}

export interface VectorNodeItem {
  id: string;
  x: number;
  y: number;
  kind: "pole" | "gardu" | "box-app" | "treck-schoor" | "druck-schoor" | "kontramast";
  isExisting: boolean;
  isBaja: boolean;
  isLast: boolean;
  isTerminasi?: boolean;
  terminasiLabel?: string;
  isJointing?: boolean;
  radiusMm: number;
  garduJenis?: "Portal" | "Cantol";
  garduStatus?: "Baru" | "Existing";
  upratingTrafo?: boolean;
  rotationDeg?: number;
  offsetXMm?: number;
  offsetYMm?: number;
  schoor?: {
    jenis: "Treck" | "Druck" | "Kontramast";
    tipe?: "Standar" | "Tolak Pinggang";
    rotationDeg: number;
  };
  groundingKind?: "arrester" | "grounding";
  groundingAngleDeg?: number;
  boxKva?: number;
  boxStatus?: "Baru" | "Existing" | "Perubahan Daya";
  isStartPoint?: boolean;
}

export interface VectorTextSegment {
  text: string;
  color: string;
}

export interface VectorTextLine {
  text: string;
  color: string;
  fontSizePt: number;
  bold?: boolean;
  segments?: VectorTextSegment[];
}

export interface VectorPlacedLabel {
  x: number;
  y: number;
  lines: VectorTextLine[];
  align: "left" | "center" | "right";
  leader?: { x1: number; y1: number; x2: number; y2: number };
  box: RectBox;
}

export interface VectorNoteCallout {
  anchorX: number;
  anchorY: number;
  box: RectBox;
  badgeText: string;
  targetLabel?: string;
  lines: string[];
  fontSizePt: number;
  bgHex: string;
  borderHex: string;
  textHex: string;
  badgeBgHex: string;
}

/** Simbol pendukung (garis, panah, kotak, elips) & box catatan teks — koordinat dalam mm kertas. */
export interface VectorAnnotation {
  kind: "line" | "arrow" | "double-arrow" | "rect" | "ellipse" | "note";
  points?: { x: number; y: number }[];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rotationDeg?: number;
  stroke: string;
  strokeWidthMm: number;
  dashed?: boolean;
  fill?: string;
  textLines?: string[];
  fontSizePt?: number;
  textColor?: string;
  anchor?: { x: number; y: number };
}

export interface VectorSchematicScene {
  pageWidthMm: number;  // 297
  pageHeightMm: number; // 210
  outerMarginMm: number; // 6
  kop: VectorKopMeta;
  kopRect: { x: number; y: number; w: number; h: number };
  legendRect: { x: number; y: number; w: number; h: number; rowH: number; headerH: number };
  legendRows: VectorLegendRow[];
  drawArea: { x: number; y: number; w: number; h: number };
  obstacles: VectorObstacleItem[];
  edges: VectorEdgeStroke[];
  spanLabels: VectorSpanLabel[];
  nodes: VectorNodeItem[];
  nodeLabels: VectorPlacedLabel[];
  gpsLabels: VectorPlacedLabel[];
  noteCallouts?: VectorNoteCallout[];
  annotations?: VectorAnnotation[];
}

export interface MapLayerInput {
  id: number;
  label: string;
  poles: [number, number][];
  line: [number, number][];
  poleTypes: PoleTypeResult[];
  jenisJaringan: string;
  statusJaringan: string;
  materialTiang?: string;
  tinggiTiang?: number;
  kondukturJenis?: "AAAC" | "AAAC/S";
  kondukturUkuran?: number;
  /** Ukuran kabel sisi TR pada jaringan ganda SUTM + SKUTR / SUTM + TR Underbuild */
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
  /** Ujung tersambung di Tiang 2 Gardu Portal (tampilan saja). */
  garduTiang2?: { start?: boolean; end?: boolean };
  /** Uprating konduktor/tiang pada rentang tiang (jaringan existing). */
  upratingSpans?: import("../types/spark").UpratingSpan[];
}

export interface MapVectorExportInput {
  projectTitle: string;
  layers: MapLayerInput[];
  connections?: Connection[];
  junctions?: JunctionInfo[];
  savedLayerStats?: LayerStat[];
  poles?: [number, number][];
  poleData?: PoleData[];
  effectiveSchoors?: Record<number, SchoorConfig>;
  gardus?: Record<number, GarduConfig>;
  jenisJaringan?: string;
  statusJaringan?: string;
  totalLengthM?: number;
  tinggiTiang?: number;
  materialTiang?: string;
  kondukturUkuran?: number;
  activeBranchCount?: number;
  projectId?: string;
  schematicState?: {
    kop?: Partial<SchematicKop>;
    surveyData?: SurveyFormData;
    updatedAt?: number;
  };
  kopOverrides?: Partial<VectorKopMeta>;
  roads?: GeoRoadSegment[];
  mapNotes?: MapNote[];
  mapAnnotations?: MapAnnotation[];
  standaloneBoxApps?: StandaloneBoxApp[];
}

// ─── Color & Geometry Utilities ───────────────────────────────────────────────

const NAMED_COLORS: Record<string, [number, number, number]> = {
  black: [17, 24, 39],
  blue: [37, 99, 235],
  red: [220, 38, 38],
  darkgreen: [21, 128, 61],
  green: [22, 163, 74],
  gray: [100, 116, 139],
  grey: [100, 116, 139],
  white: [255, 255, 255],
};

export function parseColorRgb(color: string): [number, number, number] {
  if (!color) return [15, 23, 42];
  const lower = color.trim().toLowerCase();
  if (NAMED_COLORS[lower]) return NAMED_COLORS[lower];
  const clean = lower.replace("#", "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r, g, b];
  }
  if (clean.length === 6) {
    const num = parseInt(clean, 16);
    if (!isNaN(num)) {
      return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
    }
  }
  return [15, 23, 42];
}

function adjustColorBrightness(hex: string, percent: number): string {
  const [r0, g0, b0] = parseColorRgb(hex);
  const r = Math.min(255, Math.max(0, r0 + Math.round(255 * (percent / 100))));
  const g = Math.min(255, Math.max(0, g0 + Math.round(255 * (percent / 100))));
  const b = Math.min(255, Math.max(0, b0 + Math.round(255 * (percent / 100))));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function boxesOverlap(a: RectBox, b: RectBox, pad = 0): boolean {
  return !(
    a.x2 + pad <= b.x1 ||
    a.x1 - pad >= b.x2 ||
    a.y2 + pad <= b.y1 ||
    a.y1 - pad >= b.y2
  );
}

function pointToSegmentDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  box: RectBox,
  pad = 0
): boolean {
  const rx1 = box.x1 - pad;
  const rx2 = box.x2 + pad;
  const ry1 = box.y1 - pad;
  const ry2 = box.y2 + pad;

  if (Math.max(x1, x2) < rx1 || Math.min(x1, x2) > rx2) return false;
  if (Math.max(y1, y2) < ry1 || Math.min(y1, y2) > ry2) return false;

  // Check if either endpoint is inside
  if ((x1 >= rx1 && x1 <= rx2 && y1 >= ry1 && y1 <= ry2) ||
      (x2 >= rx1 && x2 <= rx2 && y2 >= ry1 && y2 <= ry2)) {
    return true;
  }

  // Sample along segment for fast reliable clearance check
  const len = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(4, Math.ceil(len / 1.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sx = x1 + (x2 - x1) * t;
    const sy = y1 + (y2 - y1) * t;
    if (sx >= rx1 && sx <= rx2 && sy >= ry1 && sy <= ry2) return true;
  }
  return false;
}

function boxIntersectsCircle(box: RectBox, cx: number, cy: number, r: number): boolean {
  const closestX = Math.max(box.x1, Math.min(cx, box.x2));
  const closestY = Math.max(box.y1, Math.min(cy, box.y2));
  return Math.hypot(cx - closestX, cy - closestY) < r;
}

function estimateTextWidthMm(text: string, fontSizePt: number, bold = false): number {
  const charFactor = bold ? 0.56 : 0.51;
  return Math.max(1.5, text.length * fontSizePt * 0.3528 * charFactor);
}

// ─── Collision-Aware Label Solver ─────────────────────────────────────────────

interface SegmentRef {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface CircleRef {
  x: number;
  y: number;
  r: number;
}

function findBestLabelPlacement({
  anchorX,
  anchorY,
  anchorR,
  preferredAnglesDeg,
  distancesMm,
  widthMm,
  heightMm,
  drawArea,
  poleCircles,
  segments,
  placedBoxes,
  padMm = 0.8,
}: {
  anchorX: number;
  anchorY: number;
  anchorR: number;
  preferredAnglesDeg: number[];
  distancesMm: number[];
  widthMm: number;
  heightMm: number;
  drawArea: { x: number; y: number; w: number; h: number };
  poleCircles: CircleRef[];
  segments: SegmentRef[];
  placedBoxes: RectBox[];
  padMm?: number;
}): { cx: number; cy: number; box: RectBox; dist: number } {
  const minX = drawArea.x + 1.5;
  const maxX = drawArea.x + drawArea.w - 1.5;
  const minY = drawArea.y + 1.5;
  const maxY = drawArea.y + drawArea.h - 1.5;

  let bestScore = Infinity;
  let bestResult: { cx: number; cy: number; box: RectBox; dist: number } | null = null;

  for (const dist of distancesMm) {
    for (const deg of preferredAnglesDeg) {
      const rad = (deg * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);

      // Push box edge away from anchor along direction (ux, uy)
      const radialSpan = Math.abs(ux) * (widthMm / 2) + Math.abs(uy) * (heightMm / 2);
      const centerDist = dist + radialSpan;
      const cx = anchorX + ux * centerDist;
      const cy = anchorY + uy * centerDist;

      const box: RectBox = {
        x1: cx - widthMm / 2,
        y1: cy - heightMm / 2,
        x2: cx + widthMm / 2,
        y2: cy + heightMm / 2,
      };

      let penalty = 0;

      // 1. Stay inside drawing area
      if (box.x1 < minX || box.x2 > maxX || box.y1 < minY || box.y2 > maxY) {
        const overflow =
          Math.max(0, minX - box.x1) +
          Math.max(0, box.x2 - maxX) +
          Math.max(0, minY - box.y1) +
          Math.max(0, box.y2 - maxY);
        penalty += 1000 + overflow * 50;
      }

      // 2. Avoid all poles
      for (const p of poleCircles) {
        if (boxIntersectsCircle(box, p.x, p.y, p.r + padMm)) {
          penalty += 500;
        }
      }

      // 3. Avoid all cable segments
      for (const s of segments) {
        if (segmentIntersectsRect(s.x1, s.y1, s.x2, s.y2, box, 0.7)) {
          penalty += 220;
        }
      }

      // 4. Avoid all placed labels
      for (const pb of placedBoxes) {
        if (boxesOverlap(box, pb, padMm)) {
          penalty += 350;
        }
      }

      // Small preference for closer placements and primary angles
      const totalScore = penalty + dist * 0.4;
      if (penalty === 0) {
        return { cx, cy, box, dist };
      }

      if (totalScore < bestScore) {
        bestScore = totalScore;
        bestResult = { cx, cy, box, dist };
      }
    }
  }

  if (bestResult) return bestResult;

  const fallbackBox: RectBox = {
    x1: anchorX - widthMm / 2,
    y1: anchorY - anchorR - 3 - heightMm,
    x2: anchorX + widthMm / 2,
    y2: anchorY - anchorR - 3,
  };
  return {
    cx: anchorX,
    cy: (fallbackBox.y1 + fallbackBox.y2) / 2,
    box: fallbackBox,
    dist: anchorR + 3,
  };
}

function getNeighborOutwardAngles(
  nodeX: number,
  nodeY: number,
  neighborPoints: { x: number; y: number }[]
): number[] {
  const vecs: { x: number; y: number }[] = [];
  for (const nb of neighborPoints) {
    const d = Math.hypot(nb.x - nodeX, nb.y - nodeY);
    if (d > 1e-4) {
      vecs.push({ x: (nb.x - nodeX) / d, y: (nb.y - nodeY) / d });
    }
  }

  let baseDeg = -90; // default: UP
  if (vecs.length >= 2) {
    const sx = vecs.reduce((a, v) => a + v.x, 0);
    const sy = vecs.reduce((a, v) => a + v.y, 0);
    const len = Math.hypot(sx, sy);
    if (len > 0.12) {
      // Outside of the bend
      baseDeg = (Math.atan2(-sy, -sx) * 180) / Math.PI;
    } else {
      // Straight span: perpendicular pointing up
      let nx = -vecs[0].y;
      let ny = vecs[0].x;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      baseDeg = (Math.atan2(ny, nx) * 180) / Math.PI;
    }
  } else if (vecs.length === 1) {
    // Endpoint: prefer perpendicular UP, or continuing away from cable
    let nx = -vecs[0].y;
    let ny = vecs[0].x;
    if (ny > 0.15) {
      nx = -nx;
      ny = -ny;
    }
    // Blend slightly away from incoming wire so it clears the span
    const bx = nx * 0.7 - vecs[0].x * 0.5;
    const by = ny * 0.7 - vecs[0].y * 0.5;
    baseDeg = (Math.atan2(by, bx) * 180) / Math.PI;
  }

  const offsets = [0, 28, -28, 55, -55, 85, -85, 115, -115, 145, -145, 180];
  return offsets.map((o) => baseDeg + o);
}

// ─── Kop & Legend Table Layout Helper ─────────────────────────────────────────

function buildTopChrome(
  _kopMeta: VectorKopMeta,
  legendRows: VectorLegendRow[]
): {
  kopRect: { x: number; y: number; w: number; h: number };
  legendRect: { x: number; y: number; w: number; h: number; rowH: number; headerH: number };
  drawArea: { x: number; y: number; w: number; h: number };
} {
  const { rightPanel, legendBox, drawArea } = UP3_KOP_LAYOUT;
  const headerH = 4.0;
  const maxRows = Math.max(1, Math.ceil(Math.min(24, legendRows.length) / 3));
  const rowH = (legendBox.h - headerH) / Math.min(6, maxRows);

  return {
    kopRect: { ...rightPanel },
    legendRect: { ...legendBox, rowH, headerH },
    drawArea: { ...drawArea },
  };
}

interface CachedStorageSurvey {
  kopMeta: Partial<VectorKopMeta>;
  surveyData?: SurveyFormData;
}

type CachedSchematicSnapshot = {
  kop?: Partial<SchematicKop>;
  surveyData?: SurveyFormData;
  surveyForm?: SurveyFormData;
  updatedAt?: number;
};

function extractCachedSurveyFromSnapshot(parsed: CachedSchematicSnapshot): CachedStorageSurvey {
  const k = parsed?.kop || {};
  const sd = (parsed?.surveyData || parsed?.surveyForm) as SurveyFormData | undefined;
  const sk = sd?.kop;
  const pers = sk?.persetujuan || [];
  const rawJobName =
    (!isPlaceholderJobName(sk?.namaPekerjaan) ? sk?.namaPekerjaan : "") ||
    (!isPlaceholderJobName(k?.namaPekerjaan) ? k?.namaPekerjaan : "");
  return {
    surveyData: sd,
    kopMeta: {
      unitHeader: "PT PLN (PERSERO) UNIT PELAKSANA PELAYANAN PELANGGAN KUPANG",
      ulpName: k.unit ? String(k.unit).toUpperCase() : "UNIT LAYANAN PELANGGAN KUPANG",
      projectTitle: rawJobName ? rawJobName.trim() : "",
      alamat: sk?.alamat || k?.lokasi || "",
      nomorGambar: sk?.nomorGambar || k?.nomorGambar || "",
      disurveyOleh: k.disurveyOleh || pers?.[0]?.nama || "",
      tglSurvey: k.tglSurvey || sk?.tanggal || "",
      diperiksaOleh: k.diperiksaOleh || pers?.[1]?.nama || "",
      tglPeriksa: k.tglPeriksa || "",
      disetujuiOleh: k.disetujuiOleh || pers?.[2]?.nama || "",
      tglSetuju: k.tglSetuju || "",
      customLogoUrl: sd?.customLogoUrl,
    },
  };
}

function readCachedKopFromStorage(
  projectId?: string,
  fallbackState?: MapVectorExportInput["schematicState"]
): CachedStorageSurvey {
  let localParsed: CachedSchematicSnapshot | null = null;
  if (typeof window !== "undefined") {
    try {
      const primaryKey = projectId ? `spark_schematic_v1_${projectId}` : "spark_schematic_v1";
      const raw = localStorage.getItem(primaryKey);
      if (raw) {
        localParsed = JSON.parse(raw);
      }
    } catch {
      localParsed = null;
    }
  }

  const localTs = Number(localParsed?.updatedAt || 0);
  const dbTs = Number(fallbackState?.updatedAt || 0);
  const hasLocal = Boolean(localParsed && (localParsed.surveyData || localParsed.surveyForm || localParsed.kop));
  const hasDb = Boolean(fallbackState && (fallbackState.surveyData || fallbackState.kop));

  if (localParsed && hasLocal && (!hasDb || localTs >= dbTs)) {
    return extractCachedSurveyFromSnapshot(localParsed);
  }
  if (fallbackState && hasDb) {
    return extractCachedSurveyFromSnapshot(fallbackState);
  }
  return { kopMeta: {} };
}

function buildPengukuranFromSurvey(sd?: SurveyFormData): VectorKopMeta["pengukuran"] | undefined {
  const pg = sd?.pengukuran;
  if (!pg) return undefined;
  const bu = pg.bebanJalurRows?.find(r => r.id === "bj_utama") || pg.bebanJalurRows?.[0];
  const bj = pg.bebanJalurRows?.find(r => r.id !== "bj_utama");
  const tu = pg.teganganPangkalRows?.find(r => r.id === "tp_utama") || pg.teganganPangkalRows?.[0];
  const tj = pg.teganganPangkalRows?.find(r => r.id !== "tp_utama");
  return {
    kodeGardu: pg.kodeGardu || sd?.gardu?.kodeGardu || "-",
    kodeJtr: pg.kodeJtr || "-",
    bebanUtama: { r: bu?.r || "-", s: bu?.s || "-", t: bu?.t || "-", n: bu?.n || "-" },
    bebanJurusan: { nama: bj?.nama || "", r: bj?.r || "-", s: bj?.s || "-", t: bj?.t || "-", n: bj?.n || "-" },
    tegUtama: { rn: tu?.rn || "-", sn: tu?.sn || "-", tn: tu?.tn || "-", rs: tu?.rs || "-", rt: tu?.rt || "-", st: tu?.st || "-" },
    tegJurusan: { nama: tj?.nama || "", rn: tj?.rn || "-", sn: tj?.sn || "-", tn: tj?.tn || "-", rs: tj?.rs || "-", rt: tj?.rt || "-", st: tj?.st || "-" },
    jtrRn: pg.jtrRn || "-",
    jtrSn: pg.jtrSn || "-",
    jtrTn: pg.jtrTn || "-",
    teganganApp: pg.teganganApp || "-",
    idpel: pg.idpel || "",
  };
}

function computeGeoBisectorDeg(
  pts: { x: number; y: number }[],
  idx: number,
  offsetSide = 0
): number {
  if (pts.length < 2) return 0;
  const perp = (dx: number, dy: number) => {
    const ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    return ang + (offsetSide >= 0 ? 90 : -90);
  };
  if (idx === 0) return perp(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  if (idx === pts.length - 1) return perp(pts[idx].x - pts[idx - 1].x, pts[idx].y - pts[idx - 1].y);

  const v1x = pts[idx - 1].x - pts[idx].x;
  const v1y = pts[idx - 1].y - pts[idx].y;
  const v2x = pts[idx + 1].x - pts[idx].x;
  const v2y = pts[idx + 1].y - pts[idx].y;
  const d1 = Math.hypot(v1x, v1y) || 1;
  const d2 = Math.hypot(v2x, v2y) || 1;
  const sx = v1x / d1 + v2x / d2;
  const sy = v1y / d1 + v2y / d2;
  if (Math.hypot(sx, sy) < 0.05) {
    return perp(pts[idx].x - pts[idx - 1].x, pts[idx].y - pts[idx - 1].y);
  }
  // SVG rotation 0 points UP (0, -1), so atan2(y, x) + 90 + 180 flips outward
  return (Math.atan2(-sy, -sx) * 180) / Math.PI + 90;
}

function formatCoord(val: number): string {
  return val.toFixed(6);
}

// ─── Scene Builder 1: From Map Mode ───────────────────────────────────────────

const KONSTRUKSI_LEGEND_ORDER = [
  "A3 Pole",
  "A3 Branch",
  "A3",
  "2xA3",
  "A2",
  "A1",
  "B3",
  "S",
  "LA",
  "FDE",
  "S+FDE",
  "LA+FDE",
  "FDE+FDE",
  "BDL+DE",
  "Trm",
  "2xTrm",
  "TRM",
  "JNT",
];

const KONSTRUKSI_DESC: Record<string, string> = {
  "A3 Pole": "Konstruksi A3 Pole (Tiang Ujung)",
  "A3 Branch": "Konstruksi A3 Branch (Percabangan)",
  A3: "Konstruksi A3 (Tiang Tarik)",
  "2xA3": "Konstruksi 2xA3 (Sudut >30°)",
  A2: "Konstruksi A2 (Belok 10°-30°)",
  A1: "Konstruksi A1 (Tiang Lurus)",
  B3: "Konstruksi B3 (Gawang >=70m)",
  S: "Suspension Assembly (S)",
  LA: "Large Angle Assembly (LA)",
  FDE: "Fix Dead End (FDE)",
  "S+FDE": "Suspension + Fix Dead End (S+FDE)",
  "LA+FDE": "Large Angle + Fix Dead End (LA+FDE)",
  "FDE+FDE": "Double Fix Dead End (FDE+FDE)",
  "BDL+DE": "Bundle End + Dead End",
  Trm: "Terminasi SKUTM",
  "2xTrm": "2x Terminasi SKUTM",
  TRM: "Terminasi Kabel Tanah",
  JNT: "Jointing Kabel Tanah",
};

const CONDUCTOR_NAME_MAP: Record<string, string> = {
  SUTM: "AAACS",
  "SUTM + SKUTR": "AAACS",
  "SUTM Underbuild (2 Jaringan)": "AAACS",
  "SUTM Underbuild (3 Jaringan)": "AAACS",
  SKUTM: "NFA2XSY-T",
  SKTM: "NA2XSEBY",
  SKUTR: "NFA2X",
  SR: "NFA2X SR",
  SKTR: "NFA2X",
};

export function buildSceneFromMapExport(input: MapVectorExportInput): VectorSchematicScene {
  const { kopMeta: cachedKop, surveyData: cachedSurvey } = readCachedKopFromStorage(
    input.projectId,
    input.schematicState
  );
  const sKop = cachedSurvey?.kop;
  const pers = sKop?.persetujuan || [];

  const junctions = input.junctions || [];
  const connections = input.connections || [];
  const titikPengambilanKeys = resolveTitikPengambilanKeys(input.layers, junctions, connections);
  const combinedRoads = buildCombinedMapRoads(input.layers, input.roads || []);

  // Derive automatic field data from actual map layers
  const firstLayer = input.layers[0];
  const jtmLayer = input.layers.find(l => l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM" || l.jenisJaringan === "SKTM");
  const jtrLayer = input.layers.find(l => l.jenisJaringan.includes("SKUTR") || l.jenisJaringan.includes("Underbuild") || l.jenisJaringan === "SKTR" || l.jenisJaringan === "SR");
  let resolvedStartCoord: [number, number] | undefined;
  for (const l of input.layers) {
    for (let pi = 0; pi < l.poles.length; pi++) {
      if (titikPengambilanKeys.has(`${l.id}-${pi}`)) {
        resolvedStartCoord = l.poles[pi];
        break;
      }
    }
    if (resolvedStartCoord) break;
  }
  const firstCoord = resolvedStartCoord || firstLayer?.poles?.[0];
  const coordStr = firstCoord ? `${formatCoord(firstCoord[0])} / ${formatCoord(firstCoord[1])}` : "-";
  const jtmStartCoord = jtmLayer?.poles?.[0]
    ? `${formatCoord(jtmLayer.poles[0][0])} / ${formatCoord(jtmLayer.poles[0][1])}`
    : coordStr;

  let totalLenM = 0;
  let totalVisiblePoles = 0;
  let firstGardu: GarduConfig | undefined;
  const supMap = new Set((input.junctions || []).map(j => `${j.branchLayerId}-${j.branchPoleIdx}`));
  input.layers.forEach(l => {
    const pts = l.line && l.line.length >= 2 ? l.line : l.poles;
    for (let i = 1; i < pts.length; i++) {
      totalLenM += haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
    if (!l.underbuildHost && !(l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR")) {
      l.poles.forEach((_, pi) => {
        if (!supMap.has(`${l.id}-${pi}`)) totalVisiblePoles++;
      });
    }
    if (!firstGardu && l.gardus) {
      const vals = Object.values(l.gardus);
      if (vals.length > 0) firstGardu = vals[0];
    }
  });
  if (!firstGardu && input.gardus) {
    const vals = Object.values(input.gardus);
    if (vals.length > 0) firstGardu = vals[0];
  }

  const jtmCond = jtmLayer?.kondukturJenis || (jtmLayer ? CONDUCTOR_NAME_MAP[jtmLayer.jenisJaringan] || "AAAC/S" : "");
  const jtmSize = jtmLayer?.kondukturUkuran || input.kondukturUkuran || 70;
  const jtmKonstr0 = jtmLayer
    ? `${jtmLayer.poleTypes?.[0]?.short || "A3 Pole"} - TIANG ${(jtmLayer.materialTiang || input.materialTiang || "BETON").toUpperCase()} ${jtmLayer.tinggiTiang || input.tinggiTiang || 12}M`
    : "-";
  const jtrCond = jtrLayer ? CONDUCTOR_NAME_MAP[jtrLayer.jenisJaringan] || "LVTC" : "";
  const jtrSize =
    (jtrLayer && isDualSutmSkutr(jtrLayer.jenisJaringan) ? jtrLayer.kondukturUkuranTr : undefined) ||
    jtrLayer?.kondukturUkuran ||
    input.kondukturUkuran ||
    70;
  const jtrKonstr0 = jtrLayer
    ? `${jtrLayer.poleTypes?.[0]?.short || "FDE"} - TIANG ${(jtrLayer.materialTiang || input.materialTiang || "BETON").toUpperCase()} ${jtrLayer.tinggiTiang || 9}M`
    : "-";

  const dayaStr = sKop?.dayaLama || sKop?.dayaBaru
    ? `${sKop.dayaLama || "0"} kVA (Lama) / ${sKop.dayaBaru || "0"} kVA (Baru)`
    : "-";

  const sJtm = cachedSurvey?.jtm;
  const sGardu = cachedSurvey?.gardu;
  const sJtr = cachedSurvey?.jtr;

  const kopMeta: VectorKopMeta = {
    unitHeader: input.kopOverrides?.unitHeader || "PT PLN (PERSERO) UNIT PELAKSANA PELAYANAN PELANGGAN KUPANG",
    ulpName: input.kopOverrides?.ulpName || cachedKop.ulpName || "UNIT LAYANAN PELANGGAN KUPANG",
    projectTitle: (input.kopOverrides?.projectTitle || cachedKop.projectTitle || input.projectTitle || "JARINGAN DISTRIBUSI").toUpperCase(),
    disurveyOleh: input.kopOverrides?.disurveyOleh ?? cachedKop.disurveyOleh ?? "",
    tglSurvey: input.kopOverrides?.tglSurvey ?? cachedKop.tglSurvey ?? "",
    diperiksaOleh: input.kopOverrides?.diperiksaOleh ?? cachedKop.diperiksaOleh ?? "",
    tglPeriksa: input.kopOverrides?.tglPeriksa ?? cachedKop.tglPeriksa ?? "",
    disetujuiOleh: input.kopOverrides?.disetujuiOleh ?? cachedKop.disetujuiOleh ?? "",
    tglSetuju: input.kopOverrides?.tglSetuju ?? cachedKop.tglSetuju ?? "",
    paperSizeLabel: "A4",
    pageLabel: "1 / 1",
    customLogoUrl: input.kopOverrides?.customLogoUrl ?? cachedKop.customLogoUrl,
    dataPelanggan: input.kopOverrides?.dataPelanggan || sKop?.dataPelanggan || input.projectTitle || "-",
    alamat: input.kopOverrides?.alamat || cachedKop.alamat || "-",
    permohonan: input.kopOverrides?.permohonan || sKop?.permohonan || firstLayer?.statusJaringan || "-",
    daya: input.kopOverrides?.daya || dayaStr,
    keterangan: input.kopOverrides?.keterangan || (sKop?.keterangan && sKop.keterangan !== "-" ? sKop.keterangan : `${totalVisiblePoles} tiang · ${(totalLenM / 1000).toFixed(3)} kms`),
    titikKoordinat: input.kopOverrides?.titikKoordinat || sKop?.titikKoordinat || (firstCoord ? `${formatCoord(firstCoord[0])} ${formatCoord(firstCoord[1])}` : "-"),
    nomorGambar: input.kopOverrides?.nomorGambar || cachedKop.nomorGambar || "-",
    revisi: input.kopOverrides?.revisi || sKop?.revisi || "-",
    halaman: input.kopOverrides?.halaman || sKop?.halaman || "1 / 1",
    tanggal: input.kopOverrides?.tanggal || formatKupangDate(sKop?.tanggal || cachedKop.tglSurvey),
    persetujuan: input.kopOverrides?.persetujuan || (() => {
      const legacyUniform =
        pers.length === 3 && pers.every((c) => !c.staffTitle || c.staffTitle === "STAFF TEKNIK");
      return [
        { roleTitle: pers[0]?.roleTitle || "DISETUJUI", staffTitle: pers[0]?.staffTitle || "STAFF TEKNIK", nama: pers[0]?.nama || cachedKop.disurveyOleh || "" },
        { roleTitle: pers[1]?.roleTitle || "DISETUJUI", staffTitle: legacyUniform ? "TL TEKNIK" : (pers[1]?.staffTitle || "TL TEKNIK"), nama: pers[1]?.nama || cachedKop.diperiksaOleh || "" },
        { roleTitle: pers[2]?.roleTitle || "DISETUJUI", staffTitle: legacyUniform ? "MULP" : (pers[2]?.staffTitle || "MULP"), nama: pers[2]?.nama || cachedKop.disetujuiOleh || "" },
      ];
    })(),
    networkSummary: {
      jtm: {
        namaPenyulang: sJtm?.namaPenyulang || "-",
        titikPengambilan: sJtm?.titikPengambilan || (jtmLayer ? jtmStartCoord : "-"),
        konstruksiPengambilan: sJtm?.konstruksiPengambilan || jtmKonstr0,
        konduktorPengambilan: sJtm?.konduktorPengambilan || jtmCond || "-",
        ukuranKonduktor: sJtm?.ukuranKonduktor ? `${sJtm.ukuranKonduktor} MM` : (jtmLayer ? `${jtmSize} MM` : "-"),
      },
      gardu: {
        kodeGardu: sGardu?.kodeGardu || "-",
        kapasitasGardu: sGardu?.kapasitasGardu ? `${sGardu.kapasitasGardu} KVA` : (firstGardu ? firstGardu.trafo.toUpperCase() : "-"),
        bebanGardu: sGardu?.bebanGardu ? `${sGardu.bebanGardu} KVA` : "-",
        tipePhbTr: sGardu?.tipePhbTr ? `${sGardu.tipePhbTr} JURUSAN` : (firstGardu ? (firstGardu.jenis === "Portal" ? "4 JURUSAN" : "2 JURUSAN") : "-"),
      },
      jtr: {
        jurusanPengambilan: sJtr?.jurusanPengambilan || "-",
        konstruksiEksisting: sJtr?.konstruksiEksisting || jtrKonstr0,
        kabelPowerEksisting: sJtr?.kabelPowerEksisting || jtrCond || "-",
        ukuranKabelPower: sJtr?.ukuranKabelPower || (jtrLayer ? `3x${jtrSize}+${jtrSize} MM` : "-"),
        jarakGarduKeLokasi: sJtr?.jarakGarduKeLokasi ? `${sJtr.jarakGarduKeLokasi} KMS` : `${(totalLenM / 1000).toFixed(3)} KMS`,
      },
    },
    pengukuran: buildPengukuranFromSurvey(cachedSurvey),
  };

  // Suppressed branch poles at junctions (cycle-free, in-bounds, proximity-verified)
  const resolvedJunctionData = resolveJunctionSets(input.layers, junctions);
  const suppressedKeys = resolvedJunctionData.suppressedKeys;
  const hostJunctionKeys = resolvedJunctionData.hostKeys;
  const resolvedJunctions = resolvedJunctionData.resolvedJunctions;

  // Build Legend / BOM Rows accurately from layers + stats
  const legendRows: VectorLegendRow[] = [];
  const standaloneBoxApps = input.standaloneBoxApps || [];
  const isAtStandaloneBoxApp = (coord: [number, number]): boolean =>
    standaloneBoxApps.some((app) => haversineMeters(coord[0], coord[1], app.lat, app.lng) <= 2.5);

  // 1. Poles summary by status + material + height (supporting per-pole Sisip overrides)
  const poleGroups = new Map<string, { isExisting: boolean; isBaja: boolean; count: number; desc: string }>();
  input.layers.forEach((l) => {
    if (l.underbuildHost) return;
    const isExist = isStatusExisting(l.statusJaringan);
    const mat = (l.materialTiang || input.materialTiang || "Beton").toLowerCase().includes("baja")
      ? "Baja"
      : "Beton";
    const tinggi = l.tinggiTiang || input.tinggiTiang || (l.jenisJaringan.includes("SKUTR") ? 9 : 12);
    const isKt = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    if (isKt) return;

    l.poles.forEach((pos, idx) => {
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;
      const sisipCfg = l.sisipPoles?.[idx];
      const grd = l.gardus?.[idx] ?? (l.id === -1 ? input.gardus?.[idx] : undefined);
      const isEndpoint = l.poles.length === 1 || idx === 0 || idx === l.poles.length - 1;
      if (isEndpoint && !grd && !sisipCfg && isAtStandaloneBoxApp(pos)) return;

      // Tiang yang di-uprating: tiang lama dibongkar → tampil sebagai tiang baru
      const upTiangLegend = findTiangUpratingAt(l, idx)?.tiang;
      if (upTiangLegend) {
        const upKey = `UP_${upTiangLegend.material}_${upTiangLegend.tinggi}`;
        const upPrev = poleGroups.get(upKey);
        if (upPrev) upPrev.count += 1;
        else
          poleGroups.set(upKey, {
            isExisting: false,
            isBaja: upTiangLegend.material === "Baja",
            count: 1,
            desc: `Tiang Uprating ${upTiangLegend.material} ${upTiangLegend.tinggi}m`,
          });
        return;
      }

      const poleIsExist = (isExist || grd?.status === "Existing") && !sisipCfg;
      const poleMat = sisipCfg ? sisipCfg.material : mat;
      const poleTinggi = sisipCfg ? sisipCfg.tinggi : tinggi;
      // "Tiang Sisipan" hanya untuk sisipan pada jalur existing; di jalur baru dihitung sebagai Tiang Rencana
      const isSisipOnExisting = Boolean(sisipCfg) && isExist;
      const desc = poleIsExist
        ? `Tiang Existing (${poleMat})`
        : isSisipOnExisting
          ? `Tiang Sisipan ${poleMat} ${poleTinggi}m`
          : `Tiang Rencana ${poleMat} ${poleTinggi}m`;
      const key = `${poleIsExist ? "EX" : isSisipOnExisting ? "SP" : "RN"}_${poleMat}_${poleTinggi}`;
      const prev = poleGroups.get(key);
      if (prev) prev.count += 1;
      else poleGroups.set(key, { isExisting: poleIsExist, isBaja: poleMat === "Baja", count: 1, desc });

      // Gardu Portal baru: lokasi yang tadinya 1 tiang menjadi 2 tiang → +1 tiang
      // (pada jalur existing dihitung sebagai Tiang Sisipan, pada jalur baru sebagai Tiang Rencana)
      if (grd && grd.status !== "Existing" && grd.jenis === "Portal") {
        const p2OnExisting = isExist;
        const p2Key = `${p2OnExisting ? "SP" : "RN"}_${poleMat}_${poleTinggi}`;
        const p2Desc = p2OnExisting ? `Tiang Sisipan ${poleMat} ${poleTinggi}m` : `Tiang Rencana ${poleMat} ${poleTinggi}m`;
        const p2Prev = poleGroups.get(p2Key);
        if (p2Prev) p2Prev.count += 1;
        else poleGroups.set(p2Key, { isExisting: false, isBaja: poleMat === "Baja", count: 1, desc: p2Desc });
      }

      // Druck Schoor & Kontramast ikut menambah kebutuhan tiang baru pada legenda BOM
      const sch = l.schoors?.[idx] ?? (l.id === -1 ? input.effectiveSchoors?.[idx] : undefined);
      if (!poleIsExist && sch && (sch.jenis === "Druck" || sch.jenis === "Kontramast")) {
        const schKey = `${isSisipOnExisting ? "SP" : "RN"}_${poleMat}_${poleTinggi}`;
        const schDesc = isSisipOnExisting
          ? `Tiang Sisipan ${poleMat} ${poleTinggi}m`
          : `Tiang Rencana ${poleMat} ${poleTinggi}m`;
        const schPrev = poleGroups.get(schKey);
        if (schPrev) schPrev.count += 1;
        else poleGroups.set(schKey, { isExisting: false, isBaja: poleMat === "Baja", count: 1, desc: schDesc });
      }
    });
  });

  poleGroups.forEach((g) => {
    legendRows.push({
      simbolType: g.isExisting
        ? g.isBaja
          ? "tiang-existing-baja"
          : "tiang-existing-beton"
        : g.isBaja
          ? "tiang-rencana-baja"
          : "tiang-rencana-beton",
      uraian: g.desc,
      vol: String(g.count),
      sat: "BTG",
    });
  });

  // 2. Conductors grouped by status + jenisJaringan + conductor size
  const cableGroups = new Map<
    string,
    { simbolType: VectorSymbolType; desc: string; totalLenM: number }
  >();
  input.layers.forEach((l) => {
    const pts = l.line && l.line.length >= 2 ? l.line : l.poles;
    if (pts.length < 2) return;
    let lenM = 0;
    for (let i = 1; i < pts.length; i++) {
      lenM += haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    }
    const isExist = isStatusExisting(l.statusJaringan);
    const jj = l.jenisJaringan || input.jenisJaringan || "SUTM";
    const condName = l.kabelTipe || l.kondukturJenis || CONDUCTOR_NAME_MAP[jj] || "AAACS";
    const size = l.kondukturUkuran || input.kondukturUkuran || 70;
    const ubCircuits = l.underbuildHost?.circuits ?? 1;

    let simbolType: VectorSymbolType = "kabel-rencana-tm";
    if (l.underbuildHost) {
      if (isExist) {
        simbolType = jj.includes("TR") || jj.includes("SKUTR") || jj === "SR" ? "kabel-existing-tr" : "kabel-existing";
      } else if (jj === "SKUTM") simbolType = "kabel-skutm";
      else if (jj.includes("SKUTR") || jj === "SR") simbolType = "kabel-skutr-perluasan";
      else simbolType = "kabel-rencana-tm";
    } else if (isExist) {
      simbolType = jj.includes("TR") || jj.includes("SKUTR") || jj === "SR" ? "kabel-existing-tr" : "kabel-existing";
    } else if (jj === "SKUTM") simbolType = "kabel-skutm";
    else if (jj === "SKTM") simbolType = "kabel-sktm";
    else if (jj === "SKTR") simbolType = "kabel-sktr";
    else if ((jj.includes("SKUTR") || jj === "SR") && !isExist) simbolType = "kabel-skutr-perluasan";
    else if (jj.includes("SKUTR") || jj.includes("SUTR") || jj === "SR") simbolType = "kabel-rencana-tr";

    const trSizeDual = isDualSutmSkutr(jj) ? l.kondukturUkuranTr ?? size : undefined;
    const sizeTag = l.kabelTipe
      ? condName
      : trSizeDual !== undefined
      ? `AAACS ${size}MM + LVTC ${trSizeDual}MM`
      : `${condName} ${size}MM`;
    const desc = l.underbuildHost
      ? isExist
        ? `Underbuild Existing ${jj} ${sizeTag}${ubCircuits > 1 ? ` (${ubCircuits}x)` : ""}`
        : `Renc. Underbuild ${jj} ${sizeTag}${ubCircuits > 1 ? ` (${ubCircuits}x)` : ""}`
      : isExist
      ? `Konduktor Existing ${sizeTag}`
      : `Renc. ${jj} ${sizeTag}`;
    const key = `${l.underbuildHost ? "UB_" : ""}${isExist ? "EX" : "RN"}_${jj}_${condName}_${size}_${trSizeDual ?? ""}_${ubCircuits}`;
    const prev = cableGroups.get(key);
    const totalSegM = lenM * ubCircuits;
    if (prev) prev.totalLenM += totalSegM;
    else cableGroups.set(key, { simbolType, desc, totalLenM: totalSegM });
  });

  cableGroups.forEach((cg) => {
    const roundedM = Math.round(cg.totalLenM);
    legendRows.push({
      simbolType: cg.simbolType,
      uraian: cg.desc,
      vol: roundedM >= 1000 ? (cg.totalLenM / 1000).toFixed(3) : String(roundedM),
      sat: roundedM >= 1000 ? "KMS" : "M",
    });
  });

  // 3. Construction types (only non-suppressed poles)
  const konstrCounts: Record<string, number> = {};
  let treckCount = 0;
  let druckCount = 0;
  let kontramastCount = 0;
  let garduPortalCount = 0;
  let garduCantolCount = 0;
  let garduUpratingCount = 0;
  let arresterCount = 0;
  let groundingCount = 0;

  input.layers.forEach((l) => {
    const isExist = (l.statusJaringan || "").toLowerCase().includes("exist");
    const isKT = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    const isArresterNet = l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM";
    const fallbackGrounded = l.poleData ? null : computeGroundedIndices(l.poles, l.poleTypes);
    l.poles.forEach((_, idx) => {
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;
      const sisipCfg = l.sisipPoles?.[idx];
      const allowJtm = poleSupportsJtm(l.jenisJaringan, sisipCfg);
      const pt = l.poleTypes[idx];
      const rawCode =
        !allowJtm && (l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM") && !l.jenisJaringan.includes("SKUTR")
          ? "S"
          : (pt?.short || "A1");
      const code = resolveHostJunctionDisplayCode(l, idx, rawCode, input.layers, resolvedJunctions);
      if (code && code !== "—") {
        konstrCounts[code] = (konstrCounts[code] || 0) + 1;
      }

      const sch = l.schoors?.[idx] ?? (l.id === -1 ? input.effectiveSchoors?.[idx] : undefined);
      if (sch) {
        if (sch.jenis === "Treck") treckCount++;
        else if (sch.jenis === "Druck") druckCount++;
        else if (sch.jenis === "Kontramast") kontramastCount++;
      }

      const grd = l.gardus?.[idx] ?? (l.id === -1 ? input.gardus?.[idx] : undefined);
      if (grd) {
        if (grd.jenis === "Cantol") garduCantolCount++;
        else garduPortalCount++;
        if (grd.uprating?.enabled) garduUpratingCount++;
      }

      const poleIsExist = isExist && !sisipCfg;
      const pd = l.poleData?.[idx] ?? (l.id === -1 ? input.poleData?.[idx] : undefined);
      const isGroundedPole = !poleIsExist && !isKT && (pd ? pd.isGrounded : Boolean(fallbackGrounded?.has(idx)));
      if (isGroundedPole) {
        if (isArresterNet && allowJtm) arresterCount++;
        else groundingCount++;
      }
    });
  });

  // Push construction rows in canonical order first, then any custom overrides
  const emittedKonstr = new Set<string>();
  KONSTRUKSI_LEGEND_ORDER.forEach((code) => {
    if (konstrCounts[code]) {
      emittedKonstr.add(code);
      legendRows.push({
        simbolType: "konstruksi-box",
        simbolCode: code,
        uraian: KONSTRUKSI_DESC[code] || `Konstruksi ${code}`,
        vol: String(konstrCounts[code]),
        sat: "SET",
      });
    }
  });
  Object.entries(konstrCounts).forEach(([code, cnt]) => {
    if (!emittedKonstr.has(code)) {
      legendRows.push({
        simbolType: "konstruksi-box",
        simbolCode: code,
        uraian: KONSTRUKSI_DESC[code] || `Konstruksi ${code}`,
        vol: String(cnt),
        sat: "SET",
      });
    }
  });

  let boxAppTotalCount = standaloneBoxApps.length;
  input.layers.forEach((l) => {
    if (l.boxApps) boxAppTotalCount += Object.keys(l.boxApps).length;
  });

  if (treckCount > 0) legendRows.push({ simbolType: "schoor-treck", uraian: "Treck Schoor", vol: String(treckCount), sat: "SET" });
  if (druckCount > 0) legendRows.push({ simbolType: "schoor-druck", uraian: "Druck Schoor", vol: String(druckCount), sat: "SET" });
  if (kontramastCount > 0) legendRows.push({ simbolType: "schoor-kontramast", uraian: "Kontramast", vol: String(kontramastCount), sat: "SET" });
  if (arresterCount > 0) legendRows.push({ simbolType: "arrester", uraian: "Lightning Arrester (LA)", vol: String(arresterCount), sat: "SET" });
  if (groundingCount > 0) legendRows.push({ simbolType: "grounding", uraian: "Grounding / Pembumian", vol: String(groundingCount), sat: "SET" });
  if (garduPortalCount > 0) legendRows.push({ simbolType: "gardu-portal", uraian: "Gardu Portal", vol: String(garduPortalCount), sat: "UNIT" });
  if (garduCantolCount > 0) legendRows.push({ simbolType: "gardu-cantol", uraian: "Gardu Cantol", vol: String(garduCantolCount), sat: "UNIT" });
  if (garduUpratingCount > 0) legendRows.push({ simbolType: "gardu-uprating", uraian: "Uprating Trafo", vol: String(garduUpratingCount), sat: "UNIT" });
  if (boxAppTotalCount > 0) legendRows.push({ simbolType: "box-app", uraian: "Box APP (kWh Meter)", vol: String(boxAppTotalCount), sat: "SET" });
  const mapRoadCnt = combinedRoads.filter((r) => r.kind === "road").length;
  const mapAlleyCnt = combinedRoads.filter((r) => r.kind === "alley").length;
  if (mapRoadCnt > 0) legendRows.push({ simbolType: "obstacle-road", uraian: "Jalan Raya", vol: String(mapRoadCnt), sat: "JLR" });
  if (mapAlleyCnt > 0) legendRows.push({ simbolType: "obstacle-alley", uraian: "Gang", vol: String(mapAlleyCnt), sat: "JLR" });
  // Uprating konduktor / tiang pada jaringan existing
  let upKondM = 0;
  let upTiangCnt = 0;
  input.layers.forEach((l) => {
    (l.upratingSpans || []).forEach((sp) => {
      const lo = Math.max(0, Math.min(sp.startPoleIdx, sp.endPoleIdx));
      const hi = Math.min(l.poles.length - 1, Math.max(sp.startPoleIdx, sp.endPoleIdx));
      if (sp.konduktor && hi > lo) {
        for (let i = lo + 1; i <= hi; i++) {
          upKondM += haversineMeters(l.poles[i - 1][0], l.poles[i - 1][1], l.poles[i][0], l.poles[i][1]);
        }
      }
      if (sp.tiang) {
        const shared = (sp.sharedPoleIdxs || []).filter((i) => i >= lo && i <= hi).length;
        upTiangCnt += hi - lo + 1 - shared;
      }
    });
  });
  if (upKondM > 0) {
    legendRows.push({ simbolType: "uprating-bongkar", uraian: "Bongkar Konduktor Lama", vol: String(Math.round(upKondM)), sat: "M" });
    legendRows.push({ simbolType: "uprating-konduktor", uraian: "Pasang Konduktor Baru (Uprating)", vol: String(Math.round(upKondM)), sat: "M" });
  }
  if (upTiangCnt > 0) legendRows.push({ simbolType: "uprating-tiang", uraian: "Uprating Tiang", vol: String(upTiangCnt), sat: "BTG" });
  const mapFenceCnt = (input.mapAnnotations || []).filter((a) => a.kind === "fence").length;
  if (mapFenceCnt > 0) legendRows.push({ simbolType: "obstacle-fence", uraian: "Pagar", vol: String(mapFenceCnt), sat: "JLR" });

  const { kopRect, legendRect, drawArea } = buildTopChrome(kopMeta, legendRows);

  // ── Geographic Projection (North = UP, 1:1 Aspect Ratio, Exact Field Bends) ──
  const allGeoCoords: [number, number][] = [];
  input.layers.forEach((l) => {
    l.poles.forEach((p) => allGeoCoords.push(p));
    if (l.line) l.line.forEach((p) => allGeoCoords.push(p));
  });
  connections.forEach((c) => {
    allGeoCoords.push(c.from, c.to);
  });
  const mapNotes = input.mapNotes || [];
  mapNotes.forEach((n) => {
    allGeoCoords.push([n.lat, n.lng]);
  });
  const mapAnnotations = (input.mapAnnotations || []).filter((a) => a.points && a.points.length >= 2);
  mapAnnotations.forEach((a) => {
    a.points.forEach((p) => allGeoCoords.push(p));
  });
  standaloneBoxApps.forEach((b) => {
    allGeoCoords.push([b.lat, b.lng]);
  });

  if (allGeoCoords.length === 0) {
    return {
      pageWidthMm: 297,
      pageHeightMm: 210,
      outerMarginMm: 6,
      kop: kopMeta,
      kopRect,
      legendRect,
      legendRows,
      drawArea,
      obstacles: [],
      edges: [],
      spanLabels: [],
      nodes: [],
      nodeLabels: [],
      gpsLabels: [],
    };
  }

  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  allGeoCoords.forEach(([la, ln]) => {
    if (la < minLat) minLat = la;
    if (la > maxLat) maxLat = la;
    if (ln < minLng) minLng = ln;
    if (ln > maxLng) maxLng = ln;
  });

  const midLat = (minLat + maxLat) / 2;
  const cosLat = Math.cos((midLat * Math.PI) / 180);

  const toFlat = (lat: number, lng: number) => ({
    x: (lng - minLng) * cosLat,
    y: -(lat - minLat), // North UP
  });

  const flatAll = allGeoCoords.map(([la, ln]) => toFlat(la, ln));
  let minFX = Infinity, maxFX = -Infinity, minFY = Infinity, maxFY = -Infinity;
  flatAll.forEach((f) => {
    if (f.x < minFX) minFX = f.x;
    if (f.x > maxFX) maxFX = f.x;
    if (f.y < minFY) minFY = f.y;
    if (f.y > maxFY) maxFY = f.y;
  });

  const dFX = Math.max(1e-6, maxFX - minFX);
  const dFY = Math.max(1e-6, maxFY - minFY);

  // Generous inner margin so GPS coordinates & bend labels never clip
  const innerPadX = 18;
  const innerPadY = 16;
  const usableW = Math.max(40, drawArea.w - innerPadX * 2);
  const usableH = Math.max(30, drawArea.h - innerPadY * 2);
  const scale = allGeoCoords.length === 1 ? 1 : Math.min(usableW / dFX, usableH / dFY);

  const offsetX = drawArea.x + innerPadX + (usableW - dFX * scale) / 2 - minFX * scale;
  const offsetY = drawArea.y + innerPadY + (usableH - dFY * scale) / 2 - minFY * scale;

  const project = (lat: number, lng: number): { x: number; y: number } => {
    if (dFX <= 1e-6 && dFY <= 1e-6) {
      return { x: drawArea.x + drawArea.w / 2, y: drawArea.y + drawArea.h / 2 };
    }
    const f = toFlat(lat, lng);
    return {
      x: +(f.x * scale + offsetX).toFixed(2),
      y: +(f.y * scale + offsetY).toFixed(2),
    };
  };

  // Adaptive pole size so dense networks stay clean
  const allVisiblePts: { x: number; y: number }[] = [];
  input.layers.forEach((l) => l.poles.forEach((p) => allVisiblePts.push(project(p[0], p[1]))));
  let minSegPaperMm = Infinity;
  input.layers.forEach((l) => {
    for (let i = 0; i < l.poles.length - 1; i++) {
      const a = project(l.poles[i][0], l.poles[i][1]);
      const b = project(l.poles[i + 1][0], l.poles[i + 1][1]);
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d > 0.2) minSegPaperMm = Math.min(minSegPaperMm, d);
    }
  });
  const poleRadiusMm = minSegPaperMm < 10 ? Math.max(1.15, Math.min(1.65, minSegPaperMm * 0.16)) : 1.65;

  const mmPerMeter = allGeoCoords.length <= 1 ? 0.5 : scale / 111320;

  // Build Road Obstacles (Projected 1:1 proportionally to Map Mode road scale)
  const obstacles: VectorObstacleItem[] = [];
  const placedBoxes: RectBox[] = [];
  combinedRoads.forEach((road) => {
    const projectedPts: { x: number; y: number }[] = [];
    road.points.forEach((pt) => {
      const sp = project(pt[0], pt[1]);
      if (
        projectedPts.length === 0 ||
        Math.hypot(
          sp.x - projectedPts[projectedPts.length - 1].x,
          sp.y - projectedPts[projectedPts.length - 1].y
        ) >= 0.6
      ) {
        projectedPts.push(sp);
      }
    });
    if (projectedPts.length < 2) return;

    const physMm = (road.widthM ?? (road.kind === "road" ? 4.0 : 2.4)) * mmPerMeter;
    const rwMm =
      road.kind === "road"
        ? Math.max(0.85, Math.min(poleRadiusMm * 1.15, physMm))
        : Math.max(0.55, Math.min(poleRadiusMm * 0.72, physMm));

    if (road.name) {
      const midIdx = Math.floor((projectedPts.length - 1) / 2);
      const pA = projectedPts[midIdx];
      const pB = projectedPts[midIdx + 1] || pA;
      const mx = Math.max(drawArea.x + 10, Math.min(drawArea.x + drawArea.w - 10, (pA.x + pB.x) / 2));
      const my = Math.max(drawArea.y + 4, Math.min(drawArea.y + drawArea.h - 4, (pA.y + pB.y) / 2));
      const lw = estimateTextWidthMm(road.name, 4.6, true);
      placedBoxes.push({ x1: mx - lw / 2, y1: my - 1.3, x2: mx + lw / 2, y2: my + 1.3 });
    }

    obstacles.push({
      kind: road.kind,
      points: projectedPts,
      roadWidth: rwMm,
      label: road.name,
    });
  });

  // Simbol pendukung Draw.io dari Mode Peta (pagar → obstacle, sisanya → anotasi)
  const annotations: VectorAnnotation[] = [];
  mapAnnotations.forEach((a) => {
    const pts = a.points.map((p) => project(p[0], p[1]));
    const strokeMm = Math.max(0.25, Math.min(0.9, (a.weight || 3) * 0.12));
    if (a.kind === "fence") {
      obstacles.push({ kind: "fence", points: pts, roadWidth: Math.max(0.55, Math.min(1.1, strokeMm * 1.6)), label: a.label });
      return;
    }
    const textLines = a.label ? a.label.split(/\r?\n/).filter((l) => l.trim()) : undefined;
    if (a.kind === "rect" || a.kind === "ellipse") {
      const [p1, p2] = pts;
      annotations.push({
        kind: a.kind,
        x: (p1.x + p2.x) / 2,
        y: (p1.y + p2.y) / 2,
        w: Math.max(1, Math.abs(p2.x - p1.x)),
        h: Math.max(1, Math.abs(p2.y - p1.y)),
        stroke: a.color || "#0f172a",
        strokeWidthMm: strokeMm,
        dashed: a.dashed,
        textLines,
        fontSizePt: 5.2,
      });
      return;
    }
    annotations.push({
      kind: a.kind,
      points: pts,
      stroke: a.color || "#0f172a",
      strokeWidthMm: strokeMm,
      dashed: a.dashed,
      textLines,
      fontSizePt: 5.2,
    });
  });

  // Build Edges & Span Segments
  const edges: VectorEdgeStroke[] = [];
  const rawSegments: SegmentRef[] = [];
  const spanCandidates: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    distM: number;
    color: string;
  }[] = [];

  // Track overlapping layer spans so e.g. Existing + Uprating render side-by-side cleanly
  const spanOverlapCounts = new Map<string, number>();
  const coordKey = (p: [number, number]) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const layerIdSet = new Set(input.layers.map((ly) => ly.id));
  const pdfUbSideCursor = new Map<string, number>();
  const pdfPortalHosts = collectPortalHosts(input.layers);
  // Simbol uprating konduktor (digambar setelah semua garis) + label sejajar kabel
  const pendingUpratingEdges: VectorEdgeStroke[] = [];
  const pendingUpratingLabels: VectorSpanLabel[] = [];
  // Kotak berotasi (searah kabel) label uprating: dipakai label jarak agar tidak menumpuk
  const upratingLabelObbs: { cx: number; cy: number; cos: number; sin: number; hw: number; hh: number }[] = [];
  const upratingLabelAabbs = new Set<RectBox>();
  const upratingLabelSpanIds = new Set<string>();
  {
    const bestByGroup = new Map<string, { id: string; len: number }>();
    input.layers.forEach((ly) =>
      (ly.upratingSpans || []).forEach((sp) => {
        if (!sp.konduktor) return;
        const len = Math.abs(sp.endPoleIdx - sp.startPoleIdx);
        if (!sp.groupId) {
          upratingLabelSpanIds.add(sp.id);
          return;
        }
        const cur = bestByGroup.get(sp.groupId);
        if (!cur || len > cur.len) bestByGroup.set(sp.groupId, { id: sp.id, len });
      })
    );
    bestByGroup.forEach((v) => upratingLabelSpanIds.add(v.id));
  }

  input.layers.forEach((l) => {
    const lineCoords = l.line && l.line.length >= 2 ? l.line : l.poles;
    if (lineCoords.length < 2) return;

    const isExist = isStatusExisting(l.statusJaringan);
    const isUbOverlay = Boolean(l.underbuildHost);
    const ubHostInScene = Boolean(l.underbuildHost && layerIdSet.has(l.underbuildHost.hostLayerId));
    const lc = getLayerColor(l.jenisJaringan, l.statusJaringan);
    const isDash = l.jenisJaringan === "SKUTR";
    const isKT = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";

    const pts = lineCoords.map((p) => project(p[0], p[1]));
    // Cabang yang dipilih keluar dari Tiang 2 Gardu Portal: ujung garis digeser ke tiang ke-2 (tampilan saja)
    if (l.garduTiang2 && (l.garduTiang2.start || l.garduTiang2.end)) {
      const shiftToPole2 = (geo: [number, number], cur: { x: number; y: number }) => {
        const host = findPortalHostAt(pdfPortalHosts, geo, l.id);
        if (!host) return cur;
        const hp = project(host.pos[0], host.pos[1]);
        const [x, y] = rotatePoint(-(poleRadiusMm * 2 + PORTAL_PDF_GAP_MM), 0, host.rotDeg, hp.x, hp.y);
        return { x: +x.toFixed(2), y: +y.toFixed(2) };
      };
      if (l.garduTiang2.start) pts[0] = shiftToPole2(lineCoords[0], pts[0]);
      if (l.garduTiang2.end) pts[pts.length - 1] = shiftToPole2(lineCoords[lineCoords.length - 1], pts[pts.length - 1]);
    }

    // Uprating konduktor: merah putus-putus = bongkar konduktor lama, biru putus-putus = pasang baru.
    // Digambar setelah semua garis jaringan (menutup garis existing pada ruas tersebut).
    (l.upratingSpans || []).forEach((sp) => {
      if (!sp.konduktor) return;
      const lo = Math.max(0, Math.min(sp.startPoleIdx, sp.endPoleIdx));
      const hi = Math.min(l.poles.length - 1, Math.max(sp.startPoleIdx, sp.endPoleIdx));
      if (hi <= lo) return;
      const seg = sliceHostSpanGeometry(l.poles, lineCoords, lo, hi).line.map((p) => project(p[0], p[1]));
      if (seg.length < 2) return;
      // Jaringan ganda (SUTM + SKUTR): hanya garis sisi yang di-uprating yang ditutup, sisi lain tetap tampil
      const lay = getUpratingSymbolLayout(l.jenisJaringan, sp.konduktor.side);
      const offPts = (off: number) => (Math.abs(off) < 0.01 ? seg : offsetCartesianPolyline(seg, off));
      const symW = isDualSutmSkutr(l.jenisJaringan) ? 0.36 : 0.42;
      pendingUpratingEdges.push({ pts: offPts(lay.maskOff), stroke: "#ffffff", strokeWidthMm: lay.maskW });
      pendingUpratingEdges.push({ pts: offPts(lay.redOff), stroke: "#dc2626", strokeWidthMm: symW, dashPatternMm: [1.6, 1.0] });
      pendingUpratingEdges.push({ pts: offPts(lay.blueOff), stroke: "#1d4ed8", strokeWidthMm: symW, dashPatternMm: [1.6, 1.0] });
      if (!upratingLabelSpanIds.has(sp.id)) return;

      // Label sejajar kabel di tengah gawang tengah: "Bongkar …" di sisi merah, "Pasang …" di sisi biru
      const hostSpec = { jenisJaringan: l.jenisJaringan, konduktorJenis: l.kondukturJenis, kondukturUkuran: l.kondukturUkuran, kondukturUkuranTr: l.kondukturUkuranTr };
      const sideJenis = resolveUpratingSideJenis(l.jenisJaringan, sp.konduktor.side);
      const g = lo + Math.floor((hi - lo - 1) / 2);
      const pa = project(l.poles[g][0], l.poles[g][1]);
      const pb = project(l.poles[g + 1][0], l.poles[g + 1][1]);
      let angleDeg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
      if (angleDeg > 90) angleDeg -= 180;
      else if (angleDeg <= -90) angleDeg += 180;
      // Normal satuan untuk offset positif
      const plusRef = offsetCartesianPolyline([pa, pb], 1);
      const nx = plusRef[0].x - pa.x;
      const ny = plusRef[0].y - pa.y;
      const mx = (pa.x + pb.x) / 2;
      const my = (pa.y + pb.y) / 2;
      const LABEL_GAP = 1.95;
      const fontSizePt = 5.0;
      const pushLabel = (text: string, color: string, pos: { base: number; dir: 1 | -1 }) => {
        const d = pos.base + pos.dir * LABEL_GAP;
        const cx = mx + nx * d;
        const cy = my + ny * d;
        const w = estimateTextWidthMm(text, fontSizePt, true);
        const h = fontSizePt * 0.42;
        // kotak tabrakan sumbu-sejajar (cukup longgar untuk teks berotasi)
        const rad = (angleDeg * Math.PI) / 180;
        const hw = (Math.abs(Math.cos(rad)) * w + Math.abs(Math.sin(rad)) * h) / 2;
        const hh = (Math.abs(Math.sin(rad)) * w + Math.abs(Math.cos(rad)) * h) / 2;
        const box: RectBox = { x1: cx - hw, y1: cy - hh, x2: cx + hw, y2: cy + hh };
        placedBoxes.push(box);
        upratingLabelAabbs.add(box);
        upratingLabelObbs.push({ cx, cy, cos: Math.cos(rad), sin: Math.sin(rad), hw: w / 2 + 0.4, hh: h / 2 + 0.25 });
        pendingUpratingLabels.push({ midX: cx, midY: cy, angleDeg, worldX: cx, worldY: cy, text, color, fontSizePt, box });
      };
      pushLabel(`Bongkar ${describeUpratingKonduktorLama(hostSpec, sideJenis)}`, "#dc2626", lay.redLabel);
      pushLabel(`Pasang ${describeUpratingKonduktorBaru(hostSpec, sp)}`, "#1d4ed8", lay.blueLabel);
    });

    // Check if this layer shares segments with an earlier layer (Underbuild overlay tidak menggeser host)
    let sharedOverlapIdx = 0;
    if (!isUbOverlay) {
      for (let i = 0; i < l.poles.length - 1; i++) {
        const a = coordKey(l.poles[i]);
        const b = coordKey(l.poles[i + 1]);
        const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;
        const seen = spanOverlapCounts.get(pairKey) || 0;
        if (seen > sharedOverlapIdx) sharedOverlapIdx = seen;
        spanOverlapCounts.set(pairKey, seen + 1);
      }
    }

    const pushOffsetLine = (
      basePts: { x: number; y: number }[],
      perpOffsetMm: number,
      stroke: string,
      widthMm: number,
      dash?: [number, number]
    ) => {
      if (Math.abs(perpOffsetMm) < 0.05) {
        edges.push({ pts: basePts, stroke, strokeWidthMm: widthMm, dashPatternMm: dash });
        return;
      }
      edges.push({
        pts: offsetCartesianPolyline(basePts, perpOffsetMm),
        stroke,
        strokeWidthMm: widthMm,
        dashPatternMm: dash,
      });
    };

    const layerShift = sharedOverlapIdx > 0 ? (sharedOverlapIdx % 2 === 1 ? 0.55 : -0.55) : 0;

    if (isUbOverlay) {
      const ubColor = isExist ? "#1e293b" : lc;
      const sideSign = (l.offsetSide ?? 4) >= 0 ? 1 : -1;
      const ubCount = l.underbuildHost?.circuits ?? 1;
      const sideKey = `${l.underbuildHost!.hostLayerId}:${sideSign}`;
      const startSlot = pdfUbSideCursor.get(sideKey) || 0;
      pdfUbSideCursor.set(sideKey, startSlot + ubCount);

      // Skala proporsional terhadap poleRadiusMm agar garis Underbuild tetap menempel rapi di tiang
      const slotRadii = [0.58, 0.92, 1.24, 1.56];
      const slotWidths = [0.50, 0.44, 0.40, 0.36];
      const slotDashes: ([number, number] | undefined)[] = [
        isDash ? [1.8, 1.2] : undefined,
        isDash ? [1.5, 1.0] : undefined,
        isDash ? [1.2, 0.9] : undefined,
        isDash ? [1.0, 0.8] : undefined,
      ];
      for (let ci = 0; ci < ubCount; ci++) {
        const slot = startSlot + ci;
        const offMm = sideSign * poleRadiusMm * (slotRadii[slot] ?? 0.58 + slot * 0.33);
        const wMm = slotWidths[slot] ?? 0.36;
        pushOffsetLine(pts, offMm, ubColor, wMm, slotDashes[slot] ?? (isDash ? [1.2, 0.9] : undefined));
      }
    } else if (isKT) {
      pushOffsetLine(pts, layerShift, lc, 1.1);
      pushOffsetLine(pts, layerShift, "#ffffff", 0.4, [2.2, 1.4]);
    } else if (l.jenisJaringan === "SUTM + SKUTR") {
      const skutrColor = l.statusJaringan === "Perluasan" ? "#15803d" : lc;
      pushOffsetLine(pts, layerShift + 0.35, lc, 0.55);
      pushOffsetLine(pts, layerShift - 0.35, skutrColor, 0.5, [1.8, 1.2]);
    } else if (l.jenisJaringan.includes("Underbuild")) {
      pushOffsetLine(pts, layerShift, lc, 0.55);
      pushOffsetLine(pts, layerShift + 0.65, lc, 0.45, [1.8, 1.2]);
      if (l.jenisJaringan.includes("3 Jaringan")) {
        pushOffsetLine(pts, layerShift - 0.65, lc, 0.45, [1.0, 1.0]);
      }
    } else {
      pushOffsetLine(pts, layerShift, lc, 0.58, isDash ? [1.8, 1.2] : undefined);
    }

    for (let i = 0; i < l.poles.length - 1; i++) {
      const p1 = project(l.poles[i][0], l.poles[i][1]);
      const p2 = project(l.poles[i + 1][0], l.poles[i + 1][1]);
      rawSegments.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });

      if (ubHostInScene) continue;

      // Skip span label if an earlier overlapping layer already annotated the exact same span
      const a = coordKey(l.poles[i]);
      const b = coordKey(l.poles[i + 1]);
      const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;
      if ((spanOverlapCounts.get(pairKey) || 0) <= 1 || sharedOverlapIdx === 0) {
        const distM = haversineMeters(
          l.poles[i][0],
          l.poles[i][1],
          l.poles[i + 1][0],
          l.poles[i + 1][1]
        );
        spanCandidates.push({
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
          distM,
          color: isExist ? "#1e293b" : lc,
        });
      }
    }
  });

  // Draw Inter-layer Connections
  connections.forEach((conn) => {
    const p1 = project(conn.from[0], conn.from[1]);
    const p2 = project(conn.to[0], conn.to[1]);
    const lc = getLayerColor(input.jenisJaringan || "SUTM", input.statusJaringan || "Perluasan");
    edges.push({
      pts: [p1, p2],
      stroke: lc,
      strokeWidthMm: 0.55,
      dashPatternMm: [1.6, 1.0],
    });
    rawSegments.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });
    const distM = haversineMeters(conn.from[0], conn.from[1], conn.to[0], conn.to[1]);
    if (distM >= 1) {
      spanCandidates.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, distM, color: lc });
    }
  });

  // Build Nodes + Neighbor Graph for Outward Label Placement
  const nodes: VectorNodeItem[] = [];
  const poleCircles: CircleRef[] = [];

  interface NodeMeta {
    nodeItem: VectorNodeItem;
    lat: number;
    lng: number;
    labelLines: VectorTextLine[];
    isEndpoint: boolean;
    forceGpsCoord: boolean;
    neighbors: { x: number; y: number }[];
  }
  const nodeMetas: NodeMeta[] = [];

  // Kumpulkan label konstruksi & grounding layer Underbuild agar menempel bersih di tiang host
  const underbuildAtHostPole = new Map<
    string,
    { code: string; isExisting: boolean; isStart: boolean; isGrounded: boolean; isArrester: boolean }[]
  >();
  input.layers.forEach((l) => {
    if (!l.underbuildHost || !layerIdSet.has(l.underbuildHost.hostLayerId)) return;
    const isExistUb = isStatusExisting(l.statusJaringan);
    const isUbArrester = l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM";
    const step = l.underbuildHost.endPoleIdx >= l.underbuildHost.startPoleIdx ? 1 : -1;
    const ubGrounded = !isExistUb
      ? (l.poleData ? null : computeGroundedIndices(l.poles, l.poleTypes))
      : null;

    const isDualUb = isDualSutmSkutr(l.jenisJaringan);
    l.poles.forEach((_, ui) => {
      const hostIdx = l.underbuildHost!.startPoleIdx + step * ui;
      const isUbLast = ui === l.poles.length - 1;
      let code =
        l.konstruksiOverrides?.[ui] ||
        l.poleTypes[ui]?.short ||
        (ui === 0 ? "FDE" : isUbLast ? "BDL+DE" : "S");
      if (isDualUb) {
        const parsedUb = parseDualKonstruksiOverride(l.jenisJaringan, l.konstruksiOverrides?.[ui]);
        const ubTm = parsedUb.jtmOverride || (ui === 0 || isUbLast ? "A3 Pole" : "A1");
        const ubTr = parsedUb.jtrOverride || l.poleTypes[ui]?.short || (ui === 0 ? "FDE" : isUbLast ? "BDL+DE" : "S");
        code = `${ubTm} / ${ubTr}`;
      }
      const isGrd = !isExistUb && Boolean(ubGrounded?.has(ui));
      const key = `${l.underbuildHost!.hostLayerId}-${hostIdx}`;
      const list = underbuildAtHostPole.get(key) || [];
      list.push({ code, isExisting: isExistUb, isStart: ui === 0, isGrounded: isGrd, isArrester: isUbArrester });
      underbuildAtHostPole.set(key, list);
    });
  });

  const existingPoleCoords: [number, number][] = [];
  input.layers.forEach((l) => {
    if (l.underbuildHost) return;
    const isLayEx = isStatusExisting(l.statusJaringan);
    l.poles.forEach((pos, idx) => {
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;
      const sisipCfg = l.sisipPoles?.[idx];
      if (sisipCfg) return;
      const grd = l.gardus?.[idx] ?? (l.id === -1 ? input.gardus?.[idx] : undefined);
      if (isLayEx || grd?.status === "Existing") {
        existingPoleCoords.push(pos);
      }
    });
  });

  const emittedPoleCoords: [number, number][] = [];

  input.layers.forEach((l) => {
    if (l.underbuildHost && layerIdSet.has(l.underbuildHost.hostLayerId)) return;
    const isExist = isStatusExisting(l.statusJaringan);
    const isBaja = (l.materialTiang || input.materialTiang || "Beton").toLowerCase().includes("baja");
    const isKT = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    const isSkutm = l.jenisJaringan === "SKUTM";
    const isArresterNet = l.jenisJaringan.includes("SUTM") || isSkutm;
    const isDualNet = isDualSutmSkutr(l.jenisJaringan);
    const jtmOnlySets = layerHasJtm(l.jenisJaringan)
      ? filterJtmJunctionSets(l.id, resolvedJunctions, input.layers)
      : { branchIdxs: new Set<number>(), hostIdxs: new Set<number>() };
    const dualJtmTypes = isDualNet
      ? (() => {
          const jtmOvMap: Record<number, string> = {};
          if (l.konstruksiOverrides) {
            Object.entries(l.konstruksiOverrides).forEach(([k, v]) => {
              const p = parseDualKonstruksiOverride(l.jenisJaringan, v);
              if (p.jtmOverride) jtmOvMap[Number(k)] = p.jtmOverride;
            });
          }
          return computePoleTypes(l.poles, "SUTM", jtmOvMap, jtmOnlySets.branchIdxs, jtmOnlySets.hostIdxs);
        })()
      : null;
    const sutmNoBranchTypes =
      !isDualNet && layerHasJtm(l.jenisJaringan)
        ? computePoleTypes(l.poles, l.jenisJaringan, l.konstruksiOverrides ?? {}, jtmOnlySets.branchIdxs, jtmOnlySets.hostIdxs)
        : null;
    const projectedPoles = l.poles.map((p) => project(p[0], p[1]));
    const fallbackGrounded = l.poleData ? null : computeGroundedIndices(l.poles, l.poleTypes);

    l.poles.forEach((pos, idx) => {
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;

      const pt = projectedPoles[idx];
      const isLast = idx === l.poles.length - 1;
      const isEndpoint = l.poles.length === 1 || idx === 0 || isLast;
      const isStartPoint = titikPengambilanKeys.has(`${l.id}-${idx}`);
      const sisipCfg = l.sisipPoles?.[idx];
      const grd = l.gardus?.[idx] ?? (l.id === -1 ? input.gardus?.[idx] : undefined);
      if (isEndpoint && !grd && !sisipCfg && isAtStandaloneBoxApp(pos)) return;
      if (!grd && !sisipCfg && emittedPoleCoords.some((ep) => haversineMeters(pos[0], pos[1], ep[0], ep[1]) <= 2.5)) {
        return;
      }

      const allowJtm = poleSupportsJtm(l.jenisJaringan, sisipCfg);
      const useDualJtm = isDualNet && allowJtm;
      const rawPtShort = l.poleTypes[idx]?.short;
      const cleanPtShort =
        rawPtShort === "A3 Branch" &&
        sutmNoBranchTypes &&
        !l.konstruksiOverrides?.[idx] &&
        !jtmOnlySets.branchIdxs.has(idx) &&
        !jtmOnlySets.hostIdxs.has(idx)
          ? (sutmNoBranchTypes[idx]?.short || rawPtShort)
          : rawPtShort;
      const rawShort = useDualJtm
        ? (dualJtmTypes?.[idx]?.short || (isLast || idx === 0 ? "A3 Pole" : "A1"))
        : (!allowJtm && (l.jenisJaringan.includes("SUTM") || isSkutm)
          ? (l.poleData?.[idx]?.jtrTypeShort ||
             parseDualKonstruksiOverride(l.jenisJaringan, l.konstruksiOverrides?.[idx]).jtrOverride ||
             cleanPtShort ||
             "S")
          : (cleanPtShort || (isLast || idx === 0 ? "A3 Pole" : "A1")));
      const kParts = resolveHostJunctionDisplayParts(l, idx, rawShort, input.layers, resolvedJunctions);
      const kShort = kParts.fullCode;
      const dualTrShort = useDualJtm
        ? (l.poleData?.[idx]?.jtrTypeShort ||
           parseDualKonstruksiOverride(l.jenisJaringan, l.konstruksiOverrides?.[idx]).jtrOverride ||
           l.poleTypes[idx]?.short ||
           "")
        : "";

      const sch = l.schoors?.[idx] ?? (l.id === -1 ? input.effectiveSchoors?.[idx] : undefined);
      const pd = l.poleData?.[idx] ?? (l.id === -1 ? input.poleData?.[idx] : undefined);
      const coLocatedExist =
        !sisipCfg &&
        existingPoleCoords.some((ep) => haversineMeters(pos[0], pos[1], ep[0], ep[1]) <= 2.5);
      const upTiangSpan = findTiangUpratingAt(l, idx);
      const poleIsExist = (isExist || grd?.status === "Existing" || coLocatedExist) && !sisipCfg && !upTiangSpan;
      emittedPoleCoords.push(pos);
      const poleIsBaja = upTiangSpan?.tiang
        ? upTiangSpan.tiang.material === "Baja"
        : sisipCfg
        ? sisipCfg.material.toLowerCase().includes("baja")
        : isBaja;

      const isSkutmTrm = isSkutm && allowJtm && (kShort === "Trm" || kShort === "2xTrm");
      const isTerminasi = isSkutmTrm || (isKT && (idx === 0 || isLast));
      const isJointing = isKT && !isTerminasi;

      let schoorSpec: VectorNodeItem["schoor"] | undefined;
      if (sch) {
        const bisector = computeGeoBisectorDeg(projectedPoles, idx, l.offsetSide ?? 0);
        const isAuto = Boolean(l.id === -1 && pd && !sch.rotation);
        const rot =
          sch.rotation !== undefined
            ? sch.rotation
            : isAuto && sch.jenis === "Druck"
              ? bisector + 180
              : bisector;
        schoorSpec = {
          jenis: sch.jenis,
          tipe: "Standar",
          rotationDeg: rot,
        };
      }

      const ubOverlays = underbuildAtHostPole.get(`${l.id}-${idx}`) || [];
      const hasNewUbGrounding = ubOverlays.some((u) => !u.isExisting && u.isGrounded);
      const hasNewUbArrester = ubOverlays.some((u) => !u.isExisting && u.isGrounded && u.isArrester);
      const hasNewUbStart = ubOverlays.some((u) => !u.isExisting && u.isStart);

      let groundingKind: VectorNodeItem["groundingKind"] | undefined;
      let groundingAngleDeg: number | undefined;
      const isGroundedPole = !poleIsExist && !isKT && (pd ? pd.isGrounded : Boolean(fallbackGrounded?.has(idx)));
      if (isGroundedPole || isSkutmTrm || hasNewUbGrounding) {
        groundingKind = ((isArresterNet && allowJtm) && (isGroundedPole || isSkutmTrm)) || hasNewUbArrester ? "arrester" : "grounding";
        const pA = idx > 0 ? projectedPoles[idx - 1] : pt;
        const pB = idx < projectedPoles.length - 1 ? projectedPoles[idx + 1] : pt;
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const bearingSvg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
        groundingAngleDeg = bearingSvg + ((l.offsetSide ?? 4) >= 0 ? 90 : -90);
      }

      const nodeItem: VectorNodeItem = {
        id: `map_${l.id}_${idx}`,
        x: pt.x,
        y: pt.y,
        kind: grd ? "gardu" : "pole",
        isExisting: poleIsExist,
        isBaja: poleIsBaja,
        isLast: isLast && !poleIsExist,
        isTerminasi,
        terminasiLabel: isSkutmTrm && kShort === "2xTrm" ? "2T" : "T",
        isJointing,
        radiusMm: poleRadiusMm,
        garduJenis: grd?.jenis,
        garduStatus: grd?.status || "Baru",
        upratingTrafo: Boolean(grd?.uprating?.enabled),
        rotationDeg: grd ? (typeof grd.rotationDeg === "number" ? grd.rotationDeg : grd.orientasi === "Vertikal" ? 90 : 0) : 0,
        // Gardu dari peta selalu menempel di tiang induknya (satu kesatuan unit)
        offsetXMm: 0,
        offsetYMm: 0,
        schoor: schoorSpec,
        groundingKind,
        groundingAngleDeg,
        isStartPoint,
      };
      nodes.push(nodeItem);
      poleCircles.push({ x: pt.x, y: pt.y, r: poleRadiusMm + (isLast && !poleIsExist ? 0.5 : 0) });

      // Reserve Gardu triangle, 2nd pole, Schoor arrow & Arrester space so labels never overlap symbols
      if (grd) {
        const gOffX = pt.x + (nodeItem.offsetXMm || 0);
        const gOffY = pt.y + (nodeItem.offsetYMm || 0);
        const rot = nodeItem.rotationDeg || 0;
        if (grd.jenis !== "Cantol") {
          const d2 = -(poleRadiusMm * 2 + 0.8);
          const [p2x, p2y] = rotatePoint(d2, 0, rot, gOffX, gOffY);
          const [tx, ty] = rotatePoint(d2 / 2, -(poleRadiusMm + 1.4), rot, gOffX, gOffY);
          poleCircles.push({ x: p2x, y: p2y, r: poleRadiusMm });
          poleCircles.push({ x: tx, y: ty, r: poleRadiusMm * 1.45 });
        } else {
          const [tx, ty] = rotatePoint(0, -(poleRadiusMm + 1.4), rot, gOffX, gOffY);
          poleCircles.push({ x: tx, y: ty, r: poleRadiusMm * 1.35 });
        }
      }
      if (schoorSpec) {
        const tipDist = poleRadiusMm + (schoorSpec.jenis === "Kontramast" ? 6.5 : 4.8);
        const [midX, midY] = rotatePoint(0, -(poleRadiusMm + 2.4), schoorSpec.rotationDeg, pt.x, pt.y);
        const [tipX, tipY] = rotatePoint(0, -tipDist, schoorSpec.rotationDeg, pt.x, pt.y);
        poleCircles.push({ x: midX, y: midY, r: 1.7 });
        poleCircles.push({ x: tipX, y: tipY, r: 1.8 });
      }
      if (groundingKind) {
        const [gx, gy] = rotatePoint(0, -(poleRadiusMm + 2.6), groundingAngleDeg ?? 0, pt.x, pt.y);
        poleCircles.push({ x: gx, y: gy, r: 1.6 });
      }

      const labelLines: VectorTextLine[] = [];
      if (isStartPoint) {
        labelLines.push({
          text: "Titik Pengambilan",
          color: "#047857",
          fontSizePt: 5.9,
          bold: true,
        });
      }
      if (kShort) {
        if (poleIsExist && kParts.existingPart && kParts.newPart) {
          labelLines.push({
            text: kShort,
            color: "#0f172a",
            fontSizePt: 6.2,
            bold: true,
            segments: [
              { text: `${kParts.existingPart}+`, color: "#0f172a" },
              { text: kParts.newPart, color: "#dc2626" },
            ],
          });
        } else {
          labelLines.push({
            text: kShort,
            color: poleIsExist ? (kParts.newPart ? "#dc2626" : "#0f172a") : "#c2410c",
            fontSizePt: 6.2,
            bold: true,
          });
        }
      }
      if (dualTrShort) {
        labelLines.push({
          text: dualTrShort,
          color: poleIsExist ? "#0f172a" : "#c2410c",
          fontSizePt: 5.8,
          bold: true,
        });
      }
      // Label "Sisip" hanya untuk tiang baru yang disisipkan ke jalur EXISTING;
      // pada jalur baru tiang sisipan sama saja dengan tiang rencana
      if (upTiangSpan) {
        labelLines.push({
          text: describeUpratingTiang(upTiangSpan),
          color: "#c2410c",
          fontSizePt: 5.2,
          bold: true,
        });
      }
      if (sisipCfg && isExist) {
        labelLines.push({
          text: `Sisip ${sisipCfg.tinggi}m`,
          color: "#4338ca",
          fontSizePt: 5.4,
          bold: true,
        });
      }
      if (ubOverlays.length > 0) {
        ubOverlays.forEach((ub) => {
          labelLines.push({
            text: ub.code,
            color: ub.isExisting ? "#0f172a" : "#dc2626",
            fontSizePt: 5.8,
            bold: true,
          });
        });
      }
      if (grd) {
        const isGrdEx = grd.status === "Existing";
        const isGrdUp = Boolean(grd.uprating?.enabled);
        const gClr = isGrdUp ? "#0284c7" : isGrdEx ? "#334155" : "#7e22ce";
        const travesLbl = getPortalTravesLabel(grd);
        const t2Txt = travesLbl ? ` | ${travesLbl}` : "";
        if (isGrdUp && grd.uprating) {
          labelLines.push({
            text: formatGarduUpratingText(
              grd.namaGardu,
              grd.uprating.trafoLama || grd.trafo,
              grd.uprating.trafoBaru || grd.trafo
            ),
            color: "#0284c7",
            fontSizePt: 5.5,
            bold: true,
          });
          labelLines.push({
            text: `Gardu ${grd.jenis}${t2Txt}`,
            color: "#0f172a",
            fontSizePt: 5.2,
            bold: true,
          });
        } else {
          const gName = grd.namaGardu ? `${grd.namaGardu} · ` : "";
          labelLines.push({
            text: `${gName}Gardu ${grd.jenis}${isGrdEx ? " (Ex)" : ""} ${grd.trafo}${t2Txt}`,
            color: gClr,
            fontSizePt: 5.5,
            bold: true,
          });
        }
      }
      const boxApp = l.boxApps?.[idx];
      if (boxApp) {
        const appPt = { x: pt.x + (boxApp.offsetX ?? 16) * 0.22, y: pt.y + (boxApp.offsetY ?? -14) * 0.22 };
        const isAppPd = boxApp.status === "Perubahan Daya";
        const isAppEx = boxApp.status === "Existing";
        nodes.push({
          id: `map_pole_app_${l.id}_${idx}`,
          x: appPt.x,
          y: appPt.y,
          kind: "box-app",
          isExisting: isAppEx,
          isBaja: false,
          isLast: false,
          radiusMm: poleRadiusMm * 0.85,
          boxKva: parseFloat(String(boxApp.kva || "41.5")) || 41.5,
          boxStatus: boxApp.status || "Baru",
        });
        const pdDesc = isAppPd
          ? `PD Box APP ${boxApp.oldKva || "23"} -> ${boxApp.kva || "41.5"} kVA`
          : `Box APP ${boxApp.kva || "41.5"} kVA`;
        labelLines.push({
          text: boxApp.label || pdDesc,
          color: isAppEx ? "#334155" : isAppPd ? "#0369a1" : "#1e3a8a",
          fontSizePt: 5.2,
          bold: true,
        });
      }

      const neighbors: { x: number; y: number }[] = [];
      if (idx > 0) neighbors.push(projectedPoles[idx - 1]);
      if (idx < projectedPoles.length - 1) neighbors.push(projectedPoles[idx + 1]);

      nodeMetas.push({
        nodeItem,
        lat: pos[0],
        lng: pos[1],
        labelLines,
        isEndpoint: idx === 0 || isLast,
        forceGpsCoord: isStartPoint || Boolean(poleIsExist && kParts.newPart) || hasNewUbStart,
        neighbors,
      });
    });
  });

  edges.push(...pendingUpratingEdges);

  // ── Place Span Distance Labels ──
  const spanLabels: VectorSpanLabel[] = [...pendingUpratingLabels];
  for (const seg of spanCandidates) {
    const segLenMm = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
    if (segLenMm < 4.5) continue; // too tight on paper to fit text cleanly without clutter

    const midX = (seg.x1 + seg.x2) / 2;
    const midY = (seg.y1 + seg.y2) / 2;
    const dx = seg.x2 - seg.x1;
    const dy = seg.y2 - seg.y1;
    let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angleDeg > 90) angleDeg -= 180;
    else if (angleDeg <= -90) angleDeg += 180;

    const text = `${Math.round(seg.distM)}m`;
    const fontSizePt = segLenMm < 11 ? 5.2 : 6.0;
    const wMm = estimateTextWidthMm(text, fontSizePt, true);
    const hMm = fontSizePt * 0.38;

    const rad = (angleDeg * Math.PI) / 180;
    // Perpendicular unit vector pointing upward (ny <= 0)
    const nx = Math.sin(rad);
    const ny = -Math.cos(rad);
    const offsetDist = 2.3;

    // Bila posisi dekat garis terpakai (mis. label uprating), coba lebih jauh dari garis
    const candOffsets = [offsetDist, -offsetDist, offsetDist + 3.1, -(offsetDist + 3.1)];
    // Bila tengah gawang terpakai, coba juga posisi ¼ dan ¾ gawang
    const candAlong = [0.5, 0.27, 0.73].map((t) => ({ x: seg.x1 + dx * t, y: seg.y1 + dy * t }));
    let chosenX = midX + nx * offsetDist;
    let chosenY = midY + ny * offsetDist;
    let chosenBox: RectBox = {
      x1: chosenX - wMm / 2,
      y1: chosenY - hMm / 2,
      x2: chosenX + wMm / 2,
      y2: chosenY + hMm / 2,
    };

    placeLoop: for (const along of candAlong) for (const off of candOffsets) {
      const cx = along.x + nx * off;
      const cy = along.y + ny * off;
      const box: RectBox = {
        x1: cx - wMm / 2 - 0.5,
        y1: cy - hMm / 2 - 0.3,
        x2: cx + wMm / 2 + 0.5,
        y2: cy + hMm / 2 + 0.3,
      };
      const outOfBounds =
        box.y1 < drawArea.y + 1 ||
        box.y2 > drawArea.y + drawArea.h - 1 ||
        box.x1 < drawArea.x + 1 ||
        box.x2 > drawArea.x + drawArea.w - 1;
      const hitsPole = poleCircles.some((p) => boxIntersectsCircle(box, p.x, p.y, p.r + 0.4));
      const hitsPlaced = placedBoxes.some((pb) => !upratingLabelAabbs.has(pb) && boxesOverlap(box, pb, 0.4));
      // Label uprating: uji dalam bingkai berotasi searah kabel (lebih presisi dari kotak sumbu-sejajar)
      const hitsUprating = upratingLabelObbs.some((o) => {
        const ddx = cx - o.cx;
        const ddy = cy - o.cy;
        const along = ddx * o.cos + ddy * o.sin;
        const perp = -ddx * o.sin + ddy * o.cos;
        return Math.abs(along) < o.hw + wMm / 2 && Math.abs(perp) < o.hh + hMm / 2;
      });

      if (!outOfBounds && !hitsPole && !hitsPlaced && !hitsUprating) {
        chosenX = cx;
        chosenY = cy;
        chosenBox = box;
        break placeLoop;
      }
    }

    placedBoxes.push(chosenBox);
    spanLabels.push({
      midX: chosenX,
      midY: chosenY,
      angleDeg,
      worldX: chosenX,
      worldY: chosenY,
      text,
      color: seg.color,
      fontSizePt,
      box: chosenBox,
    });
  }

  // ── Place Node Construction Labels (Collision-Free Outside Bends) ──
  const nodeLabels: VectorPlacedLabel[] = [];
  const sortedMetas = [...nodeMetas].sort((a, b) => a.nodeItem.x - b.nodeItem.x);

  for (const meta of sortedMetas) {
    if (meta.labelLines.length === 0) continue;

    const maxW = Math.max(
      ...meta.labelLines.map((ln) => estimateTextWidthMm(ln.text, ln.fontSizePt, ln.bold))
    );
    const totalH = meta.labelLines.reduce((acc, ln) => acc + ln.fontSizePt * 0.42, 0);

    const preferredAngles = getNeighborOutwardAngles(
      meta.nodeItem.x,
      meta.nodeItem.y,
      meta.neighbors
    );
    const distances = [1.4, 2.6, 4.2, 6.2, 8.8];

    const placed = findBestLabelPlacement({
      anchorX: meta.nodeItem.x,
      anchorY: meta.nodeItem.y,
      anchorR: meta.nodeItem.radiusMm,
      preferredAnglesDeg: preferredAngles,
      distancesMm: distances.map((d) => meta.nodeItem.radiusMm + d),
      widthMm: maxW + 1.2,
      heightMm: totalH + 0.6,
      drawArea,
      poleCircles,
      segments: rawSegments,
      placedBoxes,
      padMm: 0.7,
    });

    placedBoxes.push(placed.box);

    const distFromCenter = Math.hypot(placed.cx - meta.nodeItem.x, placed.cy - meta.nodeItem.y);
    let leader: VectorPlacedLabel["leader"] | undefined;
    if (distFromCenter > meta.nodeItem.radiusMm + 5.5) {
      const ux = (placed.cx - meta.nodeItem.x) / distFromCenter;
      const uy = (placed.cy - meta.nodeItem.y) / distFromCenter;
      leader = {
        x1: meta.nodeItem.x + ux * (meta.nodeItem.radiusMm + 0.5),
        y1: meta.nodeItem.y + uy * (meta.nodeItem.radiusMm + 0.5),
        x2: placed.cx - ux * (maxW / 2),
        y2: placed.cy - uy * (totalH / 2),
      };
    }

    nodeLabels.push({
      x: placed.cx,
      y: placed.cy,
      lines: meta.labelLines,
      align: "center",
      leader,
      box: placed.box,
    });
  }

  // ── Place Start, Titik Pengambilan & End GPS Coordinates ──
  const gpsLabels: VectorPlacedLabel[] = [];
  const endpointMetas = nodeMetas
    .filter((m) => m.isEndpoint || m.forceGpsCoord)
    .sort((a, b) => Number(Boolean(b.forceGpsCoord)) - Number(Boolean(a.forceGpsCoord)));
  // Deduplicate very close non-start endpoint coords while always keeping Titik Pengambilan coords
  const emittedGpsCoords: { x: number; y: number }[] = [];

  for (const ep of endpointMetas) {
    if (
      !ep.forceGpsCoord &&
      emittedGpsCoords.some((c) => Math.hypot(c.x - ep.nodeItem.x, c.y - ep.nodeItem.y) < 5)
    ) {
      continue;
    }
    emittedGpsCoords.push({ x: ep.nodeItem.x, y: ep.nodeItem.y });

    const latText = formatCoord(ep.lat);
    const lngText = formatCoord(ep.lng);
    const fontSizePt = 5.5;
    const maxW = Math.max(
      estimateTextWidthMm(latText, fontSizePt),
      estimateTextWidthMm(lngText, fontSizePt)
    );
    const totalH = fontSizePt * 0.42 * 2 + 0.4;

    const isLeftSide = ep.nodeItem.x < drawArea.x + drawArea.w / 2;
    const preferredAngles = isLeftSide
      ? [-110, -135, -80, 135, 110, -45, 45]
      : [-70, -45, -100, 45, 70, -135, 135];

    const placed = findBestLabelPlacement({
      anchorX: ep.nodeItem.x,
      anchorY: ep.nodeItem.y,
      anchorR: ep.nodeItem.radiusMm,
      preferredAnglesDeg: preferredAngles,
      distancesMm: [
        ep.nodeItem.radiusMm + 5.8,
        ep.nodeItem.radiusMm + 8.5,
        ep.nodeItem.radiusMm + 11.5,
      ],
      widthMm: maxW + 1.0,
      heightMm: totalH + 0.6,
      drawArea,
      poleCircles,
      segments: rawSegments,
      placedBoxes,
      padMm: 0.7,
    });

    placedBoxes.push(placed.box);
    gpsLabels.push({
      x: placed.cx,
      y: placed.cy,
      lines: [
        { text: latText, color: "#0f172a", fontSizePt, bold: false },
        { text: lngText, color: "#0f172a", fontSizePt, bold: false },
      ],
      align: "center",
      box: placed.box,
    });
  }

  // ── Place Note Callout Boxes ──
  const noteCallouts: VectorNoteCallout[] = [];
  for (const note of mapNotes) {
    const anchor = project(note.lat, note.lng);
    const style = getMapNoteStyle(note.color);
    const fontSizePt = 5.4;
    // Lebar teks maksimum di dalam box; semua baris (keterangan + ringkasan RAB tiap pekerjaan)
    // dibungkus ke lebar ini SEBELUM ukuran box dihitung agar tidak ada teks yang keluar box.
    const TEXT_MAX_W = 46;
    const wrapAll = (raw: string): string[] => {
      const out: string[] = [];
      for (const para of raw.split(/\r?\n/)) {
        for (const sub of wrapTextByWidthMm(para, TEXT_MAX_W, fontSizePt, true)) {
          if (sub.trim()) out.push(sub);
        }
      }
      return out;
    };
    const wrappedLines = wrapAll(note.text || "");
    if (wrappedLines.length === 0) wrappedLines.push("-");
    const summaryLines = formatMapNoteSummaryLines(note).flatMap((sum) => wrapAll(`RAB: ${sum}`));
    const allLines = [...wrappedLines, ...summaryLines];

    const noteWorks = getNoteWorks(note);
    const badgeText = noteWorks.length > 0 ? getWorksBadgeText(noteWorks) : style.shortLabel;
    const cleanTarget = sanitizeNoteTargetLabel(note.targetLabel);
    const lineH = fontSizePt * 0.44;
    const badgeH = 2.6;
    const targetH = cleanTarget ? 2.1 : 0;
    const maxLineW = Math.max(
      estimateTextWidthMm(badgeText, 4.4, true) + 3,
      cleanTarget ? Math.min(TEXT_MAX_W, estimateTextWidthMm(cleanTarget, 4.3, true)) : 0,
      ...allLines.map((ln) => estimateTextWidthMm(ln, fontSizePt, true))
    );
    // +1 mm cadangan karena lebar teks PDF sedikit berbeda dari estimasi
    const boxW = Math.min(TEXT_MAX_W + 4.6, Math.max(18, maxLineW + 4.6));
    const boxH = 1.6 + badgeH + targetH + allLines.length * lineH + 1.6;

    const offX = note.offsetX ?? DEFAULT_NOTE_OFFSET.offsetX;
    const offY = note.offsetY ?? DEFAULT_NOTE_OFFSET.offsetY;
    const baseDeg = (Math.atan2(offY, offX) * 180) / Math.PI;
    const preferredAnglesDeg = [
      baseDeg,
      baseDeg + 28,
      baseDeg - 28,
      baseDeg + 58,
      baseDeg - 58,
      -45,
      -135,
      45,
      135,
      0,
      180,
      -90,
      90,
    ];

    const placed = findBestLabelPlacement({
      anchorX: anchor.x,
      anchorY: anchor.y,
      anchorR: poleRadiusMm,
      preferredAnglesDeg,
      distancesMm: [6.5, 10, 14.5, 20, 26],
      widthMm: boxW,
      heightMm: boxH,
      drawArea,
      poleCircles,
      segments: rawSegments,
      placedBoxes,
      padMm: 0.9,
    });

    placedBoxes.push(placed.box);
    noteCallouts.push({
      anchorX: anchor.x,
      anchorY: anchor.y,
      box: placed.box,
      badgeText,
      targetLabel: cleanTarget,
      lines: allLines,
      fontSizePt,
      bgHex: style.bgHex,
      borderHex: style.borderHex,
      textHex: style.textHex,
      badgeBgHex: style.badgeBgHex,
    });
  }

  // Place Standalone Box APP Markers on Map Export Scene
  standaloneBoxApps.forEach((app, sIdx) => {
    const pt = project(app.lat, app.lng);
    const appR = poleRadiusMm * 0.9;
    const isEx = app.config?.status === "Existing";
    const isPd = app.config?.status === "Perubahan Daya";
    const appNode: VectorNodeItem = {
      id: `map_standalone_app_${app.id || sIdx}`,
      x: pt.x,
      y: pt.y,
      kind: "box-app",
      isExisting: isEx,
      isBaja: false,
      isLast: false,
      radiusMm: appR,
      boxKva: parseFloat(String(app.config?.kva || "41.5")) || 41.5,
      boxStatus: app.config?.status || "Baru",
    };
    nodes.push(appNode);
    poleCircles.push({ x: pt.x, y: pt.y, r: appR * 1.2 });

    const lbl =
      app.config?.label ||
      (isPd
        ? `PD Box APP ${app.config?.oldKva || "23"} -> ${app.config?.kva || "41.5"} kVA`
        : `Box APP ${app.config?.kva || "41.5"} kVA`);
    const placed = findBestLabelPlacement({
      anchorX: pt.x,
      anchorY: pt.y,
      anchorR: appR,
      preferredAnglesDeg: [-90, 90, 0, 180],
      distancesMm: [appR + 1.8, appR + 3.5],
      widthMm: estimateTextWidthMm(lbl, 5.4, true) + 1.5,
      heightMm: 3.0,
      drawArea,
      poleCircles,
      segments: rawSegments,
      placedBoxes,
      padMm: 0.6,
    });
    placedBoxes.push(placed.box);
    nodeLabels.push({
      x: placed.cx,
      y: placed.cy,
      lines: [{ text: lbl, color: isEx ? "#334155" : isPd ? "#0369a1" : "#1e3a8a", fontSizePt: 5.4, bold: true }],
      align: "center",
      box: placed.box,
    });
  });

  return {
    pageWidthMm: 297,
    pageHeightMm: 210,
    outerMarginMm: 6,
    kop: kopMeta,
    kopRect,
    legendRect,
    legendRows,
    drawArea,
    obstacles,
    edges,
    spanLabels,
    nodes,
    nodeLabels,
    gpsLabels,
    noteCallouts,
    annotations,
  };
}

// ─── Scene Builder 2: From Schematic Mode (Manual or Map-Synced) ──────────────

export function buildSceneFromSchematicData(
  schematic: SchematicData,
  surveyData?: SurveyFormData,
  kopOverrides?: Partial<VectorKopMeta>
): VectorSchematicScene {
  const { nodes: rawNodes = [], edges: rawEdges = [], obstacles: allObstacles = [], kop } = schematic;
  // Pagar & catatan hanya tampil di kanvas editor (belum diekspor ke PDF)
  const rawObstacles = allObstacles.filter(
    (o): o is typeof o & { obstacleType: "building" | "road" | "alley" | "fence" } =>
      o.obstacleType === "building" || o.obstacleType === "road" || o.obstacleType === "alley" || o.obstacleType === "fence"
  );
  // Box catatan & simbol pendukung (Draw.io) digambar sebagai lapisan anotasi di atas jaringan
  const annotationSources = allObstacles.filter((o) => o.obstacleType === "note" || o.obstacleType === "shape");
  const effectiveSurvey = surveyData || schematic.surveyData || schematic.surveyForm;
  const sKop = effectiveSurvey?.kop;
  const pers = sKop?.persetujuan || [];

  const unitRaw = kop?.unit || "UNIT LAYANAN PELANGGAN KUPANG";
  const unitParts = unitRaw.split(/[-–]/).map((s) => s.trim()).filter(Boolean);
  const ulpName =
    kopOverrides?.ulpName ||
    (unitParts.length > 1 ? `UNIT LAYANAN PELANGGAN ${unitParts[unitParts.length - 1].replace(/^ULP\s+/i, "").toUpperCase()}` : unitRaw.toUpperCase());

  const startLatNode =
    rawNodes.find(n => n.isStartPoint && n.lat !== undefined && n.lng !== undefined) ||
    rawNodes.find(n => n.lat !== undefined && n.lng !== undefined);
  const coordStr = startLatNode ? `${formatCoord(startLatNode.lat!)} / ${formatCoord(startLatNode.lng!)}` : "-";
  const totalLenM = rawEdges.reduce((acc, e) => acc + (e.lengthM || 0), 0);
  const jtmEdge = rawEdges.find(e => e.type === "kabel-tm" || e.jenisJaringan?.includes("SUTM") || e.jenisJaringan === "SKUTM" || e.jenisJaringan === "SKTM");
  const jtrEdge = rawEdges.find(e => e.type === "kabel-tr" || e.jenisJaringan?.includes("SKUTR") || e.jenisJaringan === "SKTR");
  const firstGarduNode = rawNodes.find(n => n.type === "gardu");
  const firstJtmNode = rawNodes.find(n => n.type === "tiang-tm" || n.type === "tiang-rencana");
  const firstJtrNode = rawNodes.find(n => n.type === "tiang-tr");

  const dayaStr = sKop?.dayaLama || sKop?.dayaBaru
    ? `${sKop.dayaLama || "0"} kVA (Lama) / ${sKop.dayaBaru || "0"} kVA (Baru)`
    : "-";

  const sJtm = effectiveSurvey?.jtm;
  const sGardu = effectiveSurvey?.gardu;
  const sJtr = effectiveSurvey?.jtr;

  const kopMeta: VectorKopMeta = {
    unitHeader: kopOverrides?.unitHeader || "PT PLN (PERSERO) UNIT PELAKSANA PELAYANAN PELANGGAN KUPANG",
    ulpName,
    projectTitle: (
      kopOverrides?.projectTitle ||
      sKop?.namaPekerjaan ||
      kop?.namaPekerjaan ||
      "JARINGAN DISTRIBUSI"
    ).toUpperCase(),
    disurveyOleh: kopOverrides?.disurveyOleh ?? (kop?.disurveyOleh || pers[0]?.nama || ""),
    tglSurvey: kopOverrides?.tglSurvey ?? (kop?.tglSurvey || sKop?.tanggal || ""),
    diperiksaOleh: kopOverrides?.diperiksaOleh ?? (kop?.diperiksaOleh || pers[1]?.nama || ""),
    tglPeriksa: kopOverrides?.tglPeriksa ?? (kop?.tglPeriksa || ""),
    disetujuiOleh: kopOverrides?.disetujuiOleh ?? (kop?.disetujuiOleh || pers[2]?.nama || ""),
    tglSetuju: kopOverrides?.tglSetuju ?? (kop?.tglSetuju || ""),
    paperSizeLabel: "A4",
    pageLabel: kopOverrides?.pageLabel || (sKop?.halaman || "1 / 1"),
    customLogoUrl: kopOverrides?.customLogoUrl ?? effectiveSurvey?.customLogoUrl,
    dataPelanggan: kopOverrides?.dataPelanggan || sKop?.dataPelanggan || kop?.namaPekerjaan || "-",
    alamat: kopOverrides?.alamat || sKop?.alamat || kop?.lokasi || "-",
    permohonan: kopOverrides?.permohonan || sKop?.permohonan || "-",
    daya: kopOverrides?.daya || dayaStr,
    keterangan: kopOverrides?.keterangan || (sKop?.keterangan && sKop.keterangan !== "-" ? sKop.keterangan : `${rawNodes.filter(n => n.type.startsWith("tiang")).length} tiang · ${(totalLenM / 1000).toFixed(3)} kms`),
    titikKoordinat: kopOverrides?.titikKoordinat || sKop?.titikKoordinat || coordStr,
    nomorGambar: kopOverrides?.nomorGambar || sKop?.nomorGambar || kop?.nomorGambar || "-",
    revisi: kopOverrides?.revisi || sKop?.revisi || "-",
    halaman: kopOverrides?.halaman || sKop?.halaman || "1 / 1",
    tanggal: kopOverrides?.tanggal || formatKupangDate(sKop?.tanggal || kop?.tglSurvey),
    persetujuan: kopOverrides?.persetujuan || (() => {
      const legacyUniform =
        pers.length === 3 && pers.every((c) => !c.staffTitle || c.staffTitle === "STAFF TEKNIK");
      return [
        { roleTitle: pers[0]?.roleTitle || "DISETUJUI", staffTitle: pers[0]?.staffTitle || "STAFF TEKNIK", nama: pers[0]?.nama || kop?.disurveyOleh || "" },
        { roleTitle: pers[1]?.roleTitle || "DISETUJUI", staffTitle: legacyUniform ? "TL TEKNIK" : (pers[1]?.staffTitle || "TL TEKNIK"), nama: pers[1]?.nama || kop?.diperiksaOleh || "" },
        { roleTitle: pers[2]?.roleTitle || "DISETUJUI", staffTitle: legacyUniform ? "MULP" : (pers[2]?.staffTitle || "MULP"), nama: pers[2]?.nama || kop?.disetujuiOleh || "" },
      ];
    })(),
    networkSummary: {
      jtm: {
        namaPenyulang: sJtm?.namaPenyulang || "-",
        titikPengambilan: sJtm?.titikPengambilan || coordStr,
        konstruksiPengambilan: sJtm?.konstruksiPengambilan || (firstJtmNode ? `${firstJtmNode.konstruksi || "A1"} - TIANG ${(firstJtmNode.materialTiang || "BETON").toUpperCase()} ${firstJtmNode.tinggiTiang || 12}M` : "-"),
        konduktorPengambilan: sJtm?.konduktorPengambilan || jtmEdge?.konduktorJenis || (jtmEdge ? "AAAC/S" : "-"),
        ukuranKonduktor: sJtm?.ukuranKonduktor ? `${sJtm.ukuranKonduktor} MM` : (jtmEdge?.kondukturUkuran ? `${jtmEdge.kondukturUkuran} MM` : "-"),
      },
      gardu: {
        kodeGardu: sGardu?.kodeGardu || "-",
        kapasitasGardu: sGardu?.kapasitasGardu ? `${sGardu.kapasitasGardu} KVA` : (firstGarduNode?.trafoKva ? `${firstGarduNode.trafoKva} KVA` : "-"),
        bebanGardu: sGardu?.bebanGardu ? `${sGardu.bebanGardu} KVA` : "-",
        tipePhbTr: sGardu?.tipePhbTr ? `${sGardu.tipePhbTr} JURUSAN` : (firstGarduNode ? (firstGarduNode.garduJenis === "Portal" ? "4 JURUSAN" : "2 JURUSAN") : "-"),
      },
      jtr: {
        jurusanPengambilan: sJtr?.jurusanPengambilan || "-",
        konstruksiEksisting: sJtr?.konstruksiEksisting || (firstJtrNode ? `${firstJtrNode.konstruksi || "S"} - TIANG ${(firstJtrNode.materialTiang || "BETON").toUpperCase()} ${firstJtrNode.tinggiTiang || 9}M` : "-"),
        kabelPowerEksisting: sJtr?.kabelPowerEksisting || (jtrEdge ? "LVTC" : "-"),
        ukuranKabelPower: sJtr?.ukuranKabelPower || (jtrEdge?.kondukturUkuran ? `3x${jtrEdge.kondukturUkuran} MM` : "-"),
        jarakGarduKeLokasi: sJtr?.jarakGarduKeLokasi ? `${sJtr.jarakGarduKeLokasi} KMS` : `${(totalLenM / 1000).toFixed(3)} KMS`,
      },
    },
    pengukuran: buildPengukuranFromSurvey(effectiveSurvey),
  };

  // Build Legend Rows directly from SchematicData
  const legendRows: VectorLegendRow[] = [];

  // Tiang gardu: tiang induk (existing / rencana) + tiang ke-2 untuk Gardu Portal baru
  // (lokasi yang tadinya 1 tiang menjadi 2 tiang)
  const garduNodes = rawNodes.filter((n) => n.type === "gardu");
  const garduPoleNodes = garduNodes.flatMap((n) => {
    const isGarduExisting = n.garduStatus === "Existing";
    const hostExisting = isGarduExisting || Boolean(n.isPoleExisting);
    const host = { ...n, type: hostExisting ? "tiang-existing" : "tiang-rencana" } as typeof n;
    const isPortal = (n.garduJenis || "Portal") === "Portal";
    return !isGarduExisting && isPortal ? [host, { ...n, type: "tiang-rencana" } as typeof n] : [host];
  });

  // 1. Tiang Existing
  const existPoles = [...rawNodes, ...garduPoleNodes].filter((n) => n.type === "tiang-existing");
  if (existPoles.length > 0) {
    const betonCnt = existPoles.filter((p) => !(p.materialTiang || "Beton").toLowerCase().includes("baja")).length;
    const bajaCnt = existPoles.length - betonCnt;
    if (betonCnt > 0) {
      legendRows.push({ simbolType: "tiang-existing-beton", uraian: "Tiang Existing (Beton)", vol: String(betonCnt), sat: "BTG" });
    }
    if (bajaCnt > 0) {
      legendRows.push({ simbolType: "tiang-existing-baja", uraian: "Tiang Existing (Baja)", vol: String(bajaCnt), sat: "BTG" });
    }
  }

  // 2. Tiang Rencana
  const planPoles = [...rawNodes, ...garduPoleNodes].filter(
    (n) => n.type === "tiang-rencana" || n.type === "tiang-tm" || n.type === "tiang-tr"
  );
  if (planPoles.length > 0) {
    const groups = new Map<string, { isBaja: boolean; count: number }>();
    planPoles.forEach((p) => {
      const isBaja = (p.materialTiang || "Beton").toLowerCase().includes("baja");
      const mat = isBaja ? "Baja" : "Beton";
      const h = p.tinggiTiang || 12;
      const dan = p.kekuatanTiang || 200;
      const key = `Tiang Rencana ${mat} ${h}m / ${dan} daN`;
      const prev = groups.get(key);
      if (prev) prev.count++;
      else groups.set(key, { isBaja, count: 1 });
    });
    groups.forEach((val, desc) => {
      legendRows.push({
        simbolType: val.isBaja ? "tiang-rencana-baja" : "tiang-rencana-beton",
        uraian: desc,
        vol: String(val.count),
        sat: "BTG",
      });
    });
  }

  // 3. Cables
  const existEdges = rawEdges.filter((e) => e.type === "kabel-existing");
  if (existEdges.length > 0) {
    const totalLen = existEdges.reduce((acc, e) => acc + (e.lengthM || 0), 0);
    const isTr = existEdges.some((e) => (e.jenisJaringan || "").includes("TR") || (e.jenisJaringan || "").includes("SKUTR"));
    legendRows.push({
      simbolType: isTr ? "kabel-existing-tr" : "kabel-existing",
      uraian: "Konduktor Jaringan Existing",
      vol: totalLen >= 1000 ? (totalLen / 1000).toFixed(3) : String(Math.round(totalLen)),
      sat: totalLen >= 1000 ? "KMS" : "M",
    });
  }

  const planEdges = rawEdges.filter((e) => e.type !== "kabel-existing");
  if (planEdges.length > 0) {
    const cGroups = new Map<string, { len: number; simbolType: VectorSymbolType }>();
    planEdges.forEach((e) => {
      const jj = e.jenisJaringan || (e.type === "kabel-tr" ? "SKUTR" : "SUTM");
      const kj = e.konduktorJenis || "AAAC/S";
      const ku = e.kondukturUkuran || 70;
      const isTr = e.type === "kabel-tr" || jj.includes("TR") || jj.includes("SKUTR");
      let simbolType: VectorSymbolType = "kabel-rencana-tm";
      if (jj === "SKUTM") simbolType = "kabel-skutm";
      else if (jj === "SKTM") simbolType = "kabel-sktm";
      else if (jj === "SKTR") simbolType = "kabel-sktr";
      else if (jj.includes("SKUTR") && e.statusJaringan === "Perluasan") simbolType = "kabel-skutr-perluasan";
      else if (isTr) simbolType = "kabel-rencana-tr";

      const key = `Renc. ${jj} ${kj} ${ku}MM`;
      const prev = cGroups.get(key);
      if (prev) prev.len += e.lengthM || 0;
      else cGroups.set(key, { len: e.lengthM || 0, simbolType });
    });
    cGroups.forEach((val, desc) => {
      legendRows.push({
        simbolType: val.simbolType,
        uraian: desc,
        vol: val.len >= 1000 ? (val.len / 1000).toFixed(3) : String(Math.round(val.len)),
        sat: val.len >= 1000 ? "KMS" : "M",
      });
    });
  }

  // 4. Construction codes on poles
  const kCounts: Record<string, number> = {};
  rawNodes.forEach((n) => {
    if ((n.type.startsWith("tiang") || n.type === "gardu") && n.konstruksi) {
      kCounts[n.konstruksi] = (kCounts[n.konstruksi] || 0) + 1;
    }
  });
  const emittedK = new Set<string>();
  KONSTRUKSI_LEGEND_ORDER.forEach((code) => {
    if (kCounts[code]) {
      emittedK.add(code);
      legendRows.push({
        simbolType: "konstruksi-box",
        simbolCode: code,
        uraian: KONSTRUKSI_DESC[code] || `Konstruksi ${code}`,
        vol: String(kCounts[code]),
        sat: "SET",
      });
    }
  });
  Object.entries(kCounts).forEach(([code, cnt]) => {
    if (!emittedK.has(code)) {
      legendRows.push({
        simbolType: "konstruksi-box",
        simbolCode: code,
        uraian: KONSTRUKSI_DESC[code] || `Konstruksi ${code}`,
        vol: String(cnt),
        sat: "SET",
      });
    }
  });

  // 5. Gardu, Schoor, Arrester/Grounding, Box APP, Obstacles
  const portalCnt = rawNodes.filter((n) => n.type === "gardu" && (n.garduJenis === "Portal" || !n.garduJenis)).length;
  const cantolCnt = rawNodes.filter((n) => n.type === "gardu" && n.garduJenis === "Cantol").length;
  if (portalCnt > 0) legendRows.push({ simbolType: "gardu-portal", uraian: "Gardu Portal", vol: String(portalCnt), sat: "UNIT" });
  if (cantolCnt > 0) legendRows.push({ simbolType: "gardu-cantol", uraian: "Gardu Cantol", vol: String(cantolCnt), sat: "UNIT" });
  const upratingCnt = rawNodes.filter((n) => n.type === "gardu" && n.upratingTrafo).length;
  if (upratingCnt > 0) legendRows.push({ simbolType: "gardu-uprating", uraian: "Uprating Trafo", vol: String(upratingCnt), sat: "UNIT" });

  let treckCnt = 0, druckCnt = 0, kmCnt = 0, arrCnt = 0, gndCnt = 0;
  rawNodes.forEach((n) => {
    if (n.type === "treck-schoor" || n.schoor?.jenis === "Treck") treckCnt++;
    if (n.type === "druck-schoor" || n.schoor?.jenis === "Druck") druckCnt++;
    if (n.type === "kontramast" || n.schoor?.jenis === "Kontramast") kmCnt++;
    if (n.hasArrester) arrCnt++;
    if (n.hasGrounding) gndCnt++;
  });
  if (treckCnt > 0) legendRows.push({ simbolType: "schoor-treck", uraian: "Treck Schoor", vol: String(treckCnt), sat: "SET" });
  if (druckCnt > 0) legendRows.push({ simbolType: "schoor-druck", uraian: "Druck Schoor", vol: String(druckCnt), sat: "SET" });
  if (kmCnt > 0) legendRows.push({ simbolType: "schoor-kontramast", uraian: "Kontramast", vol: String(kmCnt), sat: "SET" });
  if (arrCnt > 0) legendRows.push({ simbolType: "arrester", uraian: "Lightning Arrester (LA)", vol: String(arrCnt), sat: "SET" });
  if (gndCnt > 0) legendRows.push({ simbolType: "grounding", uraian: "Grounding / Pembumian", vol: String(gndCnt), sat: "SET" });

  const boxCnt = rawNodes.filter((n) => n.type === "box-app").length;
  if (boxCnt > 0) legendRows.push({ simbolType: "box-app", uraian: "Box APP (kWh Meter)", vol: String(boxCnt), sat: "SET" });

  const bldCnt = rawObstacles.filter((o) => o.obstacleType === "building").length;
  const roadCnt = rawObstacles.filter((o) => o.obstacleType === "road").length;
  const alleyCnt = rawObstacles.filter((o) => o.obstacleType === "alley").length;
  if (bldCnt > 0) legendRows.push({ simbolType: "obstacle-building", uraian: "Bangunan", vol: String(bldCnt), sat: "BH" });
  if (roadCnt > 0) legendRows.push({ simbolType: "obstacle-road", uraian: "Jalan Raya", vol: String(roadCnt), sat: "JLR" });
  if (alleyCnt > 0) legendRows.push({ simbolType: "obstacle-alley", uraian: "Gang", vol: String(alleyCnt), sat: "JLR" });
  const fenceCnt = rawObstacles.filter((o) => o.obstacleType === "fence").length;
  if (fenceCnt > 0) legendRows.push({ simbolType: "obstacle-fence", uraian: "Pagar", vol: String(fenceCnt), sat: "JLR" });

  const { kopRect, legendRect, drawArea } = buildTopChrome(kopMeta, legendRows);

  if (rawNodes.length === 0 && rawObstacles.length === 0 && annotationSources.length === 0) {
    return {
      pageWidthMm: 297,
      pageHeightMm: 210,
      outerMarginMm: 6,
      kop: kopMeta,
      kopRect,
      legendRect,
      legendRows,
      drawArea,
      obstacles: [],
      edges: [],
      spanLabels: [],
      nodes: [],
      nodeLabels: [],
      gpsLabels: [],
    };
  }

  // Compute exact bounding box of ALL drawn schematic items (no 1200x500 crop!)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  rawNodes.forEach((n) => {
    const pad = n.type === "gardu" ? 45 : 30;
    minX = Math.min(minX, n.x - pad + (n.offsetX || 0));
    maxX = Math.max(maxX, n.x + pad + (n.offsetX || 0));
    minY = Math.min(minY, n.y - pad + (n.offsetY || 0));
    maxY = Math.max(maxY, n.y + pad + (n.offsetY || 0));
  });
  rawObstacles.forEach((o) => {
    // Jalan otomatis hasil sinkronisasi Peta cukup mengikuti viewport jaringan tiang agar skala gambar tetap besar
    if (rawNodes.length >= 2 && o.sourceId?.startsWith("map_road_")) {
      return;
    }
    const b = getObstacleBounds(o, isBoxObstacle(o) ? 15 : 20);
    if (!b) return;
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
    minY = Math.min(minY, b.minY);
    maxY = Math.max(maxY, b.maxY);
  });
  annotationSources.forEach((o) => {
    const b = getObstacleBounds(o, 12);
    if (!b) return;
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
    minY = Math.min(minY, b.minY);
    maxY = Math.max(maxY, b.maxY);
  });

  const dX = Math.max(80, maxX - minX);
  const dY = Math.max(80, maxY - minY);
  const innerPadX = 14;
  const innerPadY = 12;
  const usableW = Math.max(40, drawArea.w - innerPadX * 2);
  const usableH = Math.max(30, drawArea.h - innerPadY * 2);
  const pxToMm = Math.min(usableW / dX, usableH / dY, 0.35);

  const renderedW = dX * pxToMm;
  const renderedH = dY * pxToMm;
  const offX = drawArea.x + innerPadX + (usableW - renderedW) / 2 - minX * pxToMm;
  const offY = drawArea.y + innerPadY + (usableH - renderedH) / 2 - minY * pxToMm;

  const toMm = (px: number, py: number) => ({
    x: +(px * pxToMm + offX).toFixed(2),
    y: +(py * pxToMm + offY).toFixed(2),
  });

  // Pole radius proportional but bounded for high readability
  const poleRadiusMm = Math.max(1.4, Math.min(2.2, 8.5 * Math.max(pxToMm, 0.17)));

  const placedBoxes: RectBox[] = [];
  const rawSegments: SegmentRef[] = [];
  const poleCircles: CircleRef[] = [];

  // Map Obstacles
  const obstacles: VectorObstacleItem[] = rawObstacles.map((o) => {
    if (o.obstacleType === "building") {
      const c = toMm(o.x, o.y);
      const wMm = (o.width || 80) * pxToMm;
      const hMm = (o.height || 50) * pxToMm;
      if (o.label) {
        const lw = estimateTextWidthMm(o.label, 5.5, true);
        placedBoxes.push({ x1: c.x - lw / 2, y1: c.y - 1.5, x2: c.x + lw / 2, y2: c.y + 1.5 });
      }
      return {
        kind: "building",
        x: c.x,
        y: c.y,
        width: wMm,
        height: hMm,
        rotationDeg: o.rotationDeg || 0,
        color: o.color || "#ea580c",
        label: o.label,
      };
    }
    const pts = (o.points || []).map((p) => toMm(p.x, p.y));
    const isMapRoad = Boolean(o.sourceId?.startsWith("map_road_"));
    const isFence = o.obstacleType === "fence";
    const rawRw = (o.roadWidth || (isFence ? 4 : o.obstacleType === "road" ? 12 : 6)) * pxToMm;
    const rw = isFence
      ? Math.max(0.5, Math.min(1.1, rawRw))
      : isMapRoad
      ? Math.max(0.65, Math.min(poleRadiusMm * 1.25, rawRw))
      : Math.max(1.1, Math.min(3.2, rawRw));
    if (o.label && pts.length >= 2) {
      const midIdx = Math.floor((pts.length - 1) / 2);
      const pA = pts[midIdx];
      const pB = pts[midIdx + 1] || pA;
      const mx = (pA.x + pB.x) / 2;
      const my = (pA.y + pB.y) / 2;
      const lw = estimateTextWidthMm(o.label, 4.6, true);
      placedBoxes.push({ x1: mx - lw / 2, y1: my - 1.5, x2: mx + lw / 2, y2: my + 1.5 });
    }
    return {
      kind: o.obstacleType,
      points: pts,
      roadWidth: rw,
      label: o.label,
    };
  });

  // Simbol pendukung (garis, panah, kotak, elips) & box catatan → anotasi vektor (mm)
  const annotations: VectorAnnotation[] = [];
  annotationSources.forEach((o) => {
    if (o.obstacleType === "note") {
      const c = toMm(o.x, o.y);
      const fontSizePt = Math.max(4.6, Math.min(7.2, (NOTE_FONT_PX * pxToMm) / 0.3528));
      const wrapped: string[] = [];
      (o.text || "").split(/\r?\n/).forEach((para) => {
        const sub = para.trim() ? wrapTextByWidthMm(para, 62, fontSizePt, true) : [""];
        wrapped.push(...sub);
      });
      while (wrapped.length > 1 && !wrapped[wrapped.length - 1].trim()) wrapped.pop();
      if (wrapped.length === 0 || (wrapped.length === 1 && !wrapped[0].trim())) return;
      const lineH = fontSizePt * 0.42;
      const textW = Math.max(...wrapped.map((ln) => estimateTextWidthMm(ln, fontSizePt, true)));
      const w = Math.max(10, textW + 3.4);
      const h = wrapped.length * lineH + 2.4;
      placedBoxes.push({ x1: c.x - w / 2, y1: c.y - h / 2, x2: c.x + w / 2, y2: c.y + h / 2 });
      annotations.push({
        kind: "note",
        x: c.x,
        y: c.y,
        w,
        h,
        stroke: "#475569",
        strokeWidthMm: 0.25,
        fill: o.color && o.color !== "none" ? o.color : o.color === "none" ? "none" : "#fde047",
        textLines: wrapped,
        fontSizePt,
        textColor: "#0f172a",
        anchor: o.anchor ? toMm(o.anchor.x, o.anchor.y) : undefined,
      });
      return;
    }

    const kind = o.shapeKind || "arrow";
    const strokeWidthMm = Math.max(0.18, Math.min(1.0, (o.strokeWidth || 2) * pxToMm));
    const textLines = o.label ? o.label.split(/\r?\n/).filter((l) => l.trim()) : undefined;
    const fontSizePt = Math.max(4.6, Math.min(6.8, (9.5 * pxToMm) / 0.3528));
    if (isLineShapeKind(kind)) {
      const pts = (o.points || []).map((p) => toMm(p.x, p.y));
      if (pts.length < 2) return;
      annotations.push({
        kind,
        points: pts,
        stroke: o.strokeColor || "#0f172a",
        strokeWidthMm,
        dashed: o.dashed,
        textLines,
        fontSizePt,
      });
      return;
    }
    const c = toMm(o.x, o.y);
    annotations.push({
      kind,
      x: c.x,
      y: c.y,
      w: (o.width || 100) * pxToMm,
      h: (o.height || 60) * pxToMm,
      rotationDeg: o.rotationDeg || 0,
      stroke: o.strokeColor || "#0f172a",
      strokeWidthMm,
      dashed: o.dashed,
      fill: o.fillColor,
      textLines,
      fontSizePt,
    });
  });

  // Map Edges & Span Labels
  const nodeMap = new Map<string, SchematicNode>();
  rawNodes.forEach((n) => nodeMap.set(n.id, n));
  const adjacency = new Map<string, { x: number; y: number }[]>();
  rawNodes.forEach((n) => adjacency.set(n.id, []));

  const edges: VectorEdgeStroke[] = [];
  const spanCandidates: { p1: { x: number; y: number }; p2: { x: number; y: number }; edge: SchematicEdge; color: string }[] = [];

  rawEdges.forEach((e) => {
    const fn = nodeMap.get(e.fromNodeId);
    const tn = nodeMap.get(e.toNodeId);
    if (!fn || !tn) return;
    // Ujung kabel di Gardu Portal bisa keluar dari Tiang 2 (tampilan saja)
    const endMm = (n: SchematicNode, useTiang2?: boolean) => {
      const base = toMm(n.x, n.y);
      if (!useTiang2 || n.type !== "gardu" || (n.garduJenis || "Portal") !== "Portal") return base;
      const g = toMm(n.x + (n.offsetX || 0), n.y + (n.offsetY || 0));
      const [x, y] = rotatePoint(-(poleRadiusMm * 2 + PORTAL_PDF_GAP_MM), 0, n.rotationDeg || 0, g.x, g.y);
      return { x: +x.toFixed(2), y: +y.toFixed(2) };
    };
    const p1 = endMm(fn, e.fromGarduTiang2);
    const p2 = endMm(tn, e.toGarduTiang2);
    adjacency.get(fn.id)?.push(p2);
    adjacency.get(tn.id)?.push(p1);

    const isExist = e.type === "kabel-existing";
    const style = getCableStyle(e.jenisJaringan || "SUTM", isExist, e.statusJaringan);
    const dash: [number, number] | undefined = style.strokeDasharray ? [1.8, 1.2] : undefined;

    edges.push({
      pts: [p1, p2],
      stroke: style.stroke,
      strokeWidthMm: Math.max(0.48, Math.min(0.85, (style.strokeWidth || 3) * 0.18)),
      dashPatternMm: dash,
    });
    rawSegments.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y });

    if (e.lengthM > 0) {
      spanCandidates.push({ p1, p2, edge: e, color: isExist ? "#1e293b" : style.stroke });
    }
  });

  // Map Nodes
  const nodes: VectorNodeItem[] = [];
  rawNodes.forEach((n) => {
    const p = toMm(n.x, n.y);
    const isExist =
      n.type === "tiang-existing" ||
      (n.type === "gardu" && (n.garduStatus === "Existing" || Boolean(n.isPoleExisting))) ||
      (n.type === "box-app" && n.boxStatus === "Existing");
    const isBaja = (n.materialTiang || "Beton").toLowerCase().includes("baja");
    const isLast = n.posisiTiang === "Ujung" && !isExist;

    let kind: VectorNodeItem["kind"] = "pole";
    if (n.type === "gardu") kind = "gardu";
    else if (n.type === "box-app") kind = "box-app";
    else if (n.type === "treck-schoor") kind = "treck-schoor";
    else if (n.type === "druck-schoor") kind = "druck-schoor";
    else if (n.type === "kontramast") kind = "kontramast";

    const offXMm = (n.offsetX || 0) * pxToMm;
    const offYMm = (n.offsetY || 0) * pxToMm;

    let schoor: VectorNodeItem["schoor"] | undefined;
    if (n.schoor) {
      schoor = { jenis: n.schoor.jenis, tipe: n.schoor.tipe, rotationDeg: n.schoor.rotation || 0 };
    } else if (kind === "treck-schoor") {
      schoor = { jenis: "Treck", tipe: n.kontramastTipe || "Standar", rotationDeg: n.rotationDeg || 0 };
    } else if (kind === "druck-schoor") {
      schoor = { jenis: "Druck", rotationDeg: n.rotationDeg || 0 };
    } else if (kind === "kontramast") {
      schoor = { jenis: "Kontramast", rotationDeg: n.rotationDeg || 0 };
    }

    const nbs = adjacency.get(n.id) || [];
    let groundingAngleDeg = 0;
    if (n.hasArrester || n.hasGrounding) {
      if (nbs.length >= 1) {
        const dx = nbs[0].x - p.x;
        const dy = nbs[0].y - p.y;
        groundingAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      }
    }

    const item: VectorNodeItem = {
      id: n.id,
      x: p.x,
      y: p.y,
      kind,
      isExisting: isExist,
      isBaja,
      isLast,
      radiusMm: poleRadiusMm,
      garduJenis: n.garduJenis,
      garduStatus: n.garduStatus || "Baru",
      upratingTrafo: Boolean(n.upratingTrafo),
      rotationDeg: n.rotationDeg || 0,
      offsetXMm: offXMm,
      offsetYMm: offYMm,
      schoor,
      groundingKind: n.hasArrester ? "arrester" : n.hasGrounding ? "grounding" : undefined,
      groundingAngleDeg,
      boxKva: n.boxKva,
      boxStatus: n.boxStatus,
      isStartPoint: n.isStartPoint,
    };
    nodes.push(item);

    poleCircles.push({ x: p.x, y: p.y, r: poleRadiusMm + (isLast ? 0.5 : 0) });
    if (kind === "gardu") {
      const gOffX = p.x + offXMm;
      const gOffY = p.y + offYMm;
      const rot = n.rotationDeg || 0;
      if (n.garduJenis !== "Cantol") {
        const d2 = -(poleRadiusMm * 2 + 0.8);
        const [p2x, p2y] = rotatePoint(d2, 0, rot, gOffX, gOffY);
        const [tx, ty] = rotatePoint(d2 / 2, -(poleRadiusMm + 1.4), rot, gOffX, gOffY);
        poleCircles.push({ x: p2x, y: p2y, r: poleRadiusMm });
        poleCircles.push({ x: tx, y: ty, r: poleRadiusMm * 1.45 });
      } else {
        const [tx, ty] = rotatePoint(0, -(poleRadiusMm + 1.4), rot, gOffX, gOffY);
        poleCircles.push({ x: tx, y: ty, r: poleRadiusMm * 1.35 });
      }
    }
    if (schoor) {
      const tipDist = poleRadiusMm + (schoor.jenis === "Kontramast" ? 6.5 : 4.8);
      const [midX, midY] = rotatePoint(0, -(poleRadiusMm + 2.4), schoor.rotationDeg, p.x, p.y);
      const [tipX, tipY] = rotatePoint(0, -tipDist, schoor.rotationDeg, p.x, p.y);
      poleCircles.push({ x: midX, y: midY, r: 1.7 });
      poleCircles.push({ x: tipX, y: tipY, r: 1.8 });
    }
    if (item.groundingKind) {
      const [gx, gy] = rotatePoint(0, -(poleRadiusMm + 2.6), groundingAngleDeg, p.x, p.y);
      poleCircles.push({ x: gx, y: gy, r: 1.6 });
    }
  });

  // Span Distance Labels
  const spanLabels: VectorSpanLabel[] = [];
  for (const s of spanCandidates) {
    const segLenMm = Math.hypot(s.p2.x - s.p1.x, s.p2.y - s.p1.y);
    if (segLenMm < 4.5) continue;
    const midX = (s.p1.x + s.p2.x) / 2;
    const midY = (s.p1.y + s.p2.y) / 2;
    const dx = s.p2.x - s.p1.x;
    const dy = s.p2.y - s.p1.y;
    let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angleDeg > 90) angleDeg -= 180;
    else if (angleDeg <= -90) angleDeg += 180;

    const text = `${s.edge.lengthM}m`;
    const fontSizePt = segLenMm < 11 ? 5.2 : 6.0;
    const wMm = estimateTextWidthMm(text, fontSizePt, true);
    const hMm = fontSizePt * 0.38;
    const rad = (angleDeg * Math.PI) / 180;
    const nx = Math.sin(rad);
    const ny = -Math.cos(rad);
    const offsetDist = 2.3;

    let chosenX = midX + nx * offsetDist;
    let chosenY = midY + ny * offsetDist;
    let chosenBox: RectBox = {
      x1: chosenX - wMm / 2,
      y1: chosenY - hMm / 2,
      x2: chosenX + wMm / 2,
      y2: chosenY + hMm / 2,
    };

    for (const off of [offsetDist, -offsetDist]) {
      const cx = midX + nx * off;
      const cy = midY + ny * off;
      const box: RectBox = {
        x1: cx - wMm / 2 - 0.4,
        y1: cy - hMm / 2 - 0.3,
        x2: cx + wMm / 2 + 0.4,
        y2: cy + hMm / 2 + 0.3,
      };
      const out =
        box.y1 < drawArea.y + 1 ||
        box.y2 > drawArea.y + drawArea.h - 1 ||
        box.x1 < drawArea.x + 1 ||
        box.x2 > drawArea.x + drawArea.w - 1;
      const hitsPole = poleCircles.some((pc) => boxIntersectsCircle(box, pc.x, pc.y, pc.r + 0.4));
      const hitsPlaced = placedBoxes.some((pb) => boxesOverlap(box, pb, 0.4));
      if (!out && !hitsPole && !hitsPlaced) {
        chosenX = cx;
        chosenY = cy;
        chosenBox = box;
        break;
      }
    }

    placedBoxes.push(chosenBox);
    spanLabels.push({
      midX: chosenX,
      midY: chosenY,
      angleDeg,
      worldX: chosenX,
      worldY: chosenY,
      text,
      color: s.color,
      fontSizePt,
      box: chosenBox,
    });
  }

  // Node Labels (Matching SchematicCanvas.tsx getNodeLabelConfig)
  const nodeLabels: VectorPlacedLabel[] = [];
  const gpsLabels: VectorPlacedLabel[] = [];

  const sortedNodes = [...rawNodes].sort((a, b) => a.x - b.x);
  sortedNodes.forEach((n) => {
    const item = nodes.find((it) => it.id === n.id);
    if (!item) return;

    const cfg = getNodeLabelConfig(n);
    const lines: VectorTextLine[] = [];
    if (cfg.startText) {
      lines.push({ text: cfg.startText, color: "#047857", fontSizePt: 5.9, bold: true });
    }
    if (cfg.primaryText) {
      lines.push({
        text: cfg.primaryText,
        color: cfg.primaryColor,
        fontSizePt: 6.2,
        bold: true,
        ...(cfg.primarySegments ? { segments: cfg.primarySegments } : {}),
      });
    }
    if (cfg.garduText) {
      lines.push({ text: cfg.garduText, color: cfg.garduColor || "#7e22ce", fontSizePt: 5.5, bold: true });
    }
    if (cfg.trafoText) {
      lines.push({
        text: cfg.trafoText,
        color: cfg.garduText ? cfg.garduColor || "#7e22ce" : cfg.primaryColor || "#1e3a8a",
        fontSizePt: 5.5,
        bold: true,
      });
    }
    if (cfg.secondaryText && !cfg.garduText) {
      lines.push({ text: cfg.secondaryText, color: "#334155", fontSizePt: 5.4, bold: false });
    }

    if (lines.length > 0) {
      const maxW = Math.max(...lines.map((ln) => estimateTextWidthMm(ln.text, ln.fontSizePt, ln.bold)));
      const totalH = lines.reduce((acc, ln) => acc + ln.fontSizePt * 0.42, 0);
      const nbs = adjacency.get(n.id) || [];
      const preferredAngles = getNeighborOutwardAngles(item.x, item.y, nbs);

      const placed = findBestLabelPlacement({
        anchorX: item.x,
        anchorY: item.y,
        anchorR: item.radiusMm,
        preferredAnglesDeg: preferredAngles,
        distancesMm: [item.radiusMm + 1.4, item.radiusMm + 2.8, item.radiusMm + 4.8, item.radiusMm + 7.5],
        widthMm: maxW + 1.2,
        heightMm: totalH + 0.6,
        drawArea,
        poleCircles,
        segments: rawSegments,
        placedBoxes,
        padMm: 0.7,
      });

      placedBoxes.push(placed.box);
      const distFromCenter = Math.hypot(placed.cx - item.x, placed.cy - item.y);
      let leader: VectorPlacedLabel["leader"] | undefined;
      if (distFromCenter > item.radiusMm + 5.8) {
        const ux = (placed.cx - item.x) / distFromCenter;
        const uy = (placed.cy - item.y) / distFromCenter;
        leader = {
          x1: item.x + ux * (item.radiusMm + 0.5),
          y1: item.y + uy * (item.radiusMm + 0.5),
          x2: placed.cx - ux * (maxW / 2),
          y2: placed.cy - uy * (totalH / 2),
        };
      }

      nodeLabels.push({
        x: placed.cx,
        y: placed.cy,
        lines,
        align: "center",
        leader,
        box: placed.box,
      });
    }

    // GPS Coordinates on network endpoints if lat/lng exist
    const nbs = adjacency.get(n.id) || [];
    if (n.lat !== undefined && n.lng !== undefined && (nbs.length <= 1 || n.posisiTiang === "Ujung" || item.isStartPoint)) {
      const latText = formatCoord(n.lat);
      const lngText = formatCoord(n.lng);
      const fontSizePt = 5.5;
      const maxW = Math.max(estimateTextWidthMm(latText, fontSizePt), estimateTextWidthMm(lngText, fontSizePt));
      const totalH = fontSizePt * 0.42 * 2 + 0.4;
      const isLeft = item.x < drawArea.x + drawArea.w / 2;
      const preferredAngles = isLeft ? [-110, -135, -80, 135, 110] : [-70, -45, -100, 45, 70];

      const placedGps = findBestLabelPlacement({
        anchorX: item.x,
        anchorY: item.y,
        anchorR: item.radiusMm,
        preferredAnglesDeg: preferredAngles,
        distancesMm: [item.radiusMm + 5.8, item.radiusMm + 8.5, item.radiusMm + 11.5],
        widthMm: maxW + 1.0,
        heightMm: totalH + 0.6,
        drawArea,
        poleCircles,
        segments: rawSegments,
        placedBoxes,
        padMm: 0.7,
      });
      placedBoxes.push(placedGps.box);
      gpsLabels.push({
        x: placedGps.cx,
        y: placedGps.cy,
        lines: [
          { text: latText, color: "#0f172a", fontSizePt, bold: false },
          { text: lngText, color: "#0f172a", fontSizePt, bold: false },
        ],
        align: "center",
        box: placedGps.box,
      });
    }
  });

  return {
    pageWidthMm: 297,
    pageHeightMm: 210,
    outerMarginMm: 6,
    kop: kopMeta,
    kopRect,
    legendRect,
    legendRows,
    drawArea,
    obstacles,
    edges,
    spanLabels,
    nodes,
    nodeLabels,
    gpsLabels,
    noteCallouts: [],
    annotations,
  };
}

function computeNoteCalloutGeom(nc: VectorNoteCallout) {
  const bx = (nc.box.x1 + nc.box.x2) / 2;
  const by = (nc.box.y1 + nc.box.y2) / 2;
  const bw = nc.box.x2 - nc.box.x1;
  const bh = nc.box.y2 - nc.box.y1;
  const dx = bx - nc.anchorX;
  const dy = by - nc.anchorY;
  const len = Math.hypot(dx, dy);

  let arrow: {
    bx: number;
    by: number;
    baseX: number;
    baseY: number;
    polyPts: [number, number][];
  } | null = null;

  if (len > 1.8) {
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    const tipX = nc.anchorX + ux * 1.1;
    const tipY = nc.anchorY + uy * 1.1;
    const baseX = nc.anchorX + ux * 2.8;
    const baseY = nc.anchorY + uy * 2.8;
    arrow = {
      bx,
      by,
      baseX,
      baseY,
      polyPts: [
        [tipX, tipY],
        [baseX + px * 0.85, baseY + py * 0.85],
        [baseX - px * 0.85, baseY - py * 0.85],
      ],
    };
  }

  const badgeW = Math.min(bw - 2.4, estimateTextWidthMm(nc.badgeText, 4.4, true) + 2.6);
  const clippedTarget = nc.targetLabel ? clipTextByWidthMm(nc.targetLabel, bw - 3.0, 4.3, true) : null;
  const lineH = nc.fontSizePt * 0.44;
  return { bw, bh, arrow, badgeW, clippedTarget, lineH };
}

// ─── Pagar & Anotasi (Simbol Draw.io / Catatan) — renderer tunggal PDF + SVG ─────

type HaloTextFn = (
  text: string,
  x: number,
  y: number,
  sizePt: number,
  color: string,
  bold: boolean,
  align?: "left" | "center" | "right"
) => void;

function strokePolylineCv(
  cv: VectorCanvasTarget,
  pts: { x: number; y: number }[],
  color: string,
  widthMm: number,
  dash?: [number, number]
) {
  for (let i = 1; i < pts.length; i++) {
    cv.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, color, widthMm, dash);
  }
}

/** Garis tepi poligon tertutup; bila putus-putus, ruas digambar selang-seling agar pola tetap terlihat. */
function strokeClosedCv(cv: VectorCanvasTarget, pts: [number, number][], color: string, widthMm: number, dashed?: boolean) {
  for (let i = 0; i < pts.length; i++) {
    if (dashed && pts.length > 8 && i % 2 === 1) continue;
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    cv.line(a[0], a[1], b[0], b[1], color, widthMm, dashed && pts.length <= 8 ? [widthMm * 3.2, widthMm * 2.2] : undefined);
  }
}

function drawVectorFence(cv: VectorCanvasTarget, haloText: HaloTextFn, obs: VectorObstacleItem, drawArea: { x: number; y: number; w: number; h: number }) {
  const pts = obs.points || [];
  if (pts.length < 2) return;
  const w = obs.roadWidth || 0.8;
  strokePolylineCv(cv, pts, "#78350f", w);
  strokePolylineCv(cv, pts, "#fde68a", Math.max(0.18, w * 0.45), [1.0, 0.8]);
  if (obs.label) {
    const mid = polylineMidpoint(pts);
    const lx = Math.max(drawArea.x + 8, Math.min(drawArea.x + drawArea.w - 8, mid.x));
    const ly = Math.max(drawArea.y + 4, Math.min(drawArea.y + drawArea.h - 4, mid.y - 1.8));
    haloText(obs.label, lx, ly, 4.6, "#78350f", true, "center");
  }
}

function drawVectorAnnotations(cv: VectorCanvasTarget, haloText: HaloTextFn, annotations: VectorAnnotation[]) {
  annotations.forEach((an) => {
    const sw = an.strokeWidthMm || 0.3;
    const dash: [number, number] | undefined = an.dashed ? [sw * 3.2, sw * 2.2] : undefined;
    const fontPt = an.fontSizePt || 5.2;
    const lineH = fontPt * 0.42;

    if (an.kind === "note" && an.x !== undefined && an.y !== undefined) {
      const w = an.w || 20;
      const h = an.h || 6;
      const lines = an.textLines || [];
      const noBox = !an.fill || an.fill === "none";
      if (an.anchor) {
        const edge = rectEdgePointToward(an.x, an.y, w, h, an.anchor.x, an.anchor.y);
        cv.line(edge.x, edge.y, an.anchor.x, an.anchor.y, "#475569", 0.25, [0.9, 0.6]);
        cv.circle(an.anchor.x, an.anchor.y, 0.6, { fill: "#475569", stroke: "#ffffff", lineW: 0.15 });
      }
      if (!noBox) {
        cv.rect(an.x - w / 2, an.y - h / 2, w, h, { fill: an.fill!, stroke: an.stroke || "#475569", lineW: sw });
      }
      const startY = an.y - ((lines.length - 1) * lineH) / 2;
      lines.forEach((ln, i) => {
        if (noBox) {
          haloText(ln, an.x! - w / 2 + 1.7, startY + i * lineH, fontPt, an.textColor || "#0f172a", true, "left");
        } else {
          cv.text(ln, an.x! - w / 2 + 1.7, startY + i * lineH, { sizePt: fontPt, bold: true, color: an.textColor || "#0f172a", align: "left" });
        }
      });
      return;
    }

    if (an.kind === "rect" || an.kind === "ellipse") {
      if (an.x === undefined || an.y === undefined) return;
      const w = an.w || 10;
      const h = an.h || 6;
      const rot = an.rotationDeg || 0;
      const outline: [number, number][] =
        an.kind === "ellipse"
          ? ellipsePolygon(an.x, an.y, w / 2, h / 2, rot, 48)
          : [
              rotatePoint(-w / 2, -h / 2, rot, an.x, an.y),
              rotatePoint(w / 2, -h / 2, rot, an.x, an.y),
              rotatePoint(w / 2, h / 2, rot, an.x, an.y),
              rotatePoint(-w / 2, h / 2, rot, an.x, an.y),
            ];
      if (an.fill && an.fill !== "none") cv.poly(outline, { fill: an.fill });
      strokeClosedCv(cv, outline, an.stroke, sw, an.dashed);
      const lines = an.textLines || [];
      const startY = an.y - ((lines.length - 1) * lineH) / 2;
      lines.forEach((ln, i) => cv.text(ln, an.x!, startY + i * lineH, { sizePt: fontPt, bold: true, color: "#0f172a", align: "center" }));
      return;
    }

    // Garis / panah / panah 2 arah
    const pts = an.points || [];
    if (pts.length < 2) return;
    const headLen = Math.max(1.5, sw * 4.2);
    const headEnd = an.kind === "arrow" || an.kind === "double-arrow";
    const headStart = an.kind === "double-arrow";
    const trimmed = trimPolylineForArrows(pts, headStart ? headLen * 0.85 : 0, headEnd ? headLen * 0.85 : 0);
    strokePolylineCv(cv, trimmed, an.stroke, sw, dash);
    if (headEnd) cv.poly(arrowHeadPolygon(pts[pts.length - 2], pts[pts.length - 1], headLen), { fill: an.stroke });
    if (headStart) cv.poly(arrowHeadPolygon(pts[1], pts[0], headLen), { fill: an.stroke });
    const lines = an.textLines || [];
    if (lines.length > 0) {
      const mid = polylineMidpoint(pts);
      const baseY = mid.y - 1.6 - ((lines.length - 1) * lineH);
      lines.forEach((ln, i) => haloText(ln, mid.x, baseY + i * lineH, fontPt, an.stroke, true, "center"));
    }
  });
}

// ─── Pure-Vector PDF Renderer (jsPDF) ─────────────────────────────────────────

function setDrawRgb(pdf: jsPDF, hexOrName: string) {
  const [r, g, b] = parseColorRgb(hexOrName);
  pdf.setDrawColor(r, g, b);
}

function setFillRgb(pdf: jsPDF, hexOrName: string) {
  const [r, g, b] = parseColorRgb(hexOrName);
  pdf.setFillColor(r, g, b);
}

function setTextRgb(pdf: jsPDF, hexOrName: string) {
  const [r, g, b] = parseColorRgb(hexOrName);
  pdf.setTextColor(r, g, b);
}

function drawPolygonPdf(
  pdf: jsPDF,
  pts: [number, number][],
  style: "F" | "S" | "FD"
) {
  if (pts.length < 3) return;
  const relLines: [number, number][] = [];
  for (let i = 1; i < pts.length; i++) {
    relLines.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  }
  pdf.lines(relLines, pts[0][0], pts[0][1], [1, 1], style, true);
}

function rotatePoint(px: number, py: number, deg: number, cx = 0, cy = 0): [number, number] {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [cx + px * c - py * s, cy + px * s + py * c];
}

function drawTextWithHalo(
  pdf: jsPDF,
  text: string,
  x: number,
  y: number,
  fontSizePt: number,
  color: string,
  bold: boolean,
  angleSvgDeg = 0,
  align: "left" | "center" | "right" = "center"
) {
  pdf.setFont("helvetica", bold ? "bold" : "normal");
  pdf.setFontSize(fontSizePt);

  const pdfAngle = angleSvgDeg === 0 ? undefined : -angleSvgDeg;

  // Hitung koordinat alphabetic-left eksak saat teks terotasi karena jsPDF align:center + angle
  // menggeser teks sepanjang sumbu X sebelum rotasi diterapkan
  let drawX = x;
  let drawY = y;
  let textAlign: "left" | "center" | "right" = align;
  let textBaseline: "middle" | "alphabetic" = "middle";

  if (angleSvgDeg !== 0) {
    const rad = (angleSvgDeg * Math.PI) / 180;
    const wMm = pdf.getTextWidth(text);
    const capHalfMm = fontSizePt * 0.125;
    const alongOffset = align === "center" ? -wMm / 2 : align === "right" ? -wMm : 0;
    drawX = x + alongOffset * Math.cos(rad) - capHalfMm * Math.sin(rad);
    drawY = y + alongOffset * Math.sin(rad) + capHalfMm * Math.cos(rad);
    textAlign = "left";
    textBaseline = "alphabetic";
  }

  // White knockout halo so text stays 100% crisp even near lines
  pdf.setDrawColor(255, 255, 255);
  pdf.setLineWidth(0.55);
  pdf.setLineJoin("round");
  pdf.text(text, drawX, drawY, {
    align: textAlign,
    baseline: textBaseline,
    angle: pdfAngle,
    renderingMode: "stroke",
  });

  setTextRgb(pdf, color);
  pdf.text(text, drawX, drawY, {
    align: textAlign,
    baseline: textBaseline,
    angle: pdfAngle,
    renderingMode: "fill",
  });
}

function drawLegendSymbolPdf(
  pdf: jsPDF,
  row: VectorLegendRow,
  cx: number,
  cy: number,
  cellW: number,
  cellH: number
) {
  const halfW = Math.min(5.5, Math.max(3.2, cellW * 0.40));
  const rSym = Math.min(1.55, cellH * 0.34);
  pdf.setLineDashPattern([], 0);
  switch (row.simbolType) {
    case "tiang-existing-beton":
      pdf.setFillColor(17, 24, 39);
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.3);
      pdf.circle(cx, cy, rSym, "FD");
      break;
    case "tiang-existing-baja":
      pdf.setFillColor(17, 24, 39);
      pdf.setDrawColor(156, 163, 175);
      pdf.setLineWidth(0.4);
      pdf.circle(cx, cy, rSym, "FD");
      break;
    case "tiang-rencana-beton":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(22, 163, 74);
      pdf.setLineWidth(0.45);
      pdf.circle(cx, cy, rSym, "FD");
      break;
    case "tiang-rencana-baja":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(156, 163, 175);
      pdf.setLineWidth(0.45);
      pdf.circle(cx, cy, rSym, "FD");
      break;
    case "kabel-existing":
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.55);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      break;
    case "kabel-existing-tr":
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.5);
      pdf.setLineDashPattern([1.3, 0.9], 0);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "kabel-rencana-tm":
      pdf.setDrawColor(37, 99, 235);
      pdf.setLineWidth(0.6);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      break;
    case "kabel-rencana-tr":
      pdf.setDrawColor(21, 128, 61);
      pdf.setLineWidth(0.5);
      pdf.setLineDashPattern([1.3, 0.9], 0);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "kabel-skutr-perluasan":
      pdf.setDrawColor(37, 99, 235);
      pdf.setLineWidth(0.5);
      pdf.setLineDashPattern([1.3, 0.9], 0);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "kabel-skutm":
      pdf.setDrawColor(124, 58, 237);
      pdf.setLineWidth(0.6);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      break;
    case "kabel-sktm":
      pdf.setDrawColor(180, 83, 9);
      pdf.setLineWidth(0.8);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      break;
    case "kabel-sktr":
      pdf.setDrawColor(21, 128, 61);
      pdf.setLineWidth(0.65);
      pdf.line(cx - halfW, cy, cx + halfW, cy);
      break;
    case "konstruksi-box": {
      const bw = Math.min(cellW - 1.2, 8.2);
      const bh = Math.min(cellH - 0.5, 2.8);
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.22);
      pdf.rect(cx - bw / 2, cy - bh / 2, bw, bh, "FD");
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(3.8);
      pdf.setTextColor(15, 23, 42);
      pdf.text(row.simbolCode || "A1", cx, cy, { align: "center", baseline: "middle" });
      break;
    }
    case "schoor-treck":
      pdf.setDrawColor(220, 38, 38);
      pdf.setFillColor(220, 38, 38);
      pdf.setLineWidth(0.45);
      pdf.line(cx - 4, cy, cx + 2.5, cy);
      drawPolygonPdf(pdf, [[cx + 4, cy], [cx + 1.8, cy - 1.1], [cx + 1.8, cy + 1.1]], "F");
      break;
    case "schoor-druck":
      pdf.setDrawColor(2, 132, 199);
      pdf.setFillColor(2, 132, 199);
      pdf.setLineWidth(0.45);
      pdf.line(cx - 2.5, cy, cx + 4, cy);
      drawPolygonPdf(pdf, [[cx - 4, cy], [cx - 1.8, cy - 1.1], [cx - 1.8, cy + 1.1]], "F");
      break;
    case "schoor-kontramast":
      pdf.setDrawColor(5, 150, 105);
      pdf.setFillColor(5, 150, 105);
      pdf.setLineWidth(0.35);
      pdf.setLineDashPattern([1, 0.7], 0);
      pdf.line(cx - 4.5, cy, cx - 1, cy);
      pdf.setLineDashPattern([], 0);
      pdf.setFillColor(255, 255, 255);
      pdf.circle(cx, cy, 1.0, "FD");
      pdf.setFillColor(5, 150, 105);
      pdf.line(cx + 1, cy, cx + 4, cy);
      drawPolygonPdf(pdf, [[cx + 5, cy], [cx + 3.4, cy - 0.8], [cx + 3.4, cy + 0.8]], "F");
      break;
    case "arrester":
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.35);
      pdf.line(cx - 2.5, cy + 1.2, cx + 2.5, cy + 1.2);
      pdf.line(cx - 1.6, cy + 1.8, cx + 1.6, cy + 1.8);
      pdf.line(cx, cy + 1.2, cx, cy - 0.3);
      pdf.line(cx - 1.4, cy - 0.3, cx + 1.4, cy - 0.3);
      pdf.line(cx - 1.4, cy - 1.3, cx + 1.4, cy - 1.3);
      pdf.line(cx, cy - 1.3, cx, cy - 2.2);
      break;
    case "grounding":
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.35);
      pdf.line(cx, cy - 1.8, cx, cy + 0.4);
      pdf.line(cx - 2.4, cy + 0.4, cx + 2.4, cy + 0.4);
      pdf.line(cx - 1.5, cy + 1.1, cx + 1.5, cy + 1.1);
      pdf.line(cx - 0.8, cy + 1.8, cx + 0.8, cy + 1.8);
      break;
    case "gardu-portal":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.3);
      pdf.circle(cx - 1.6, cy + 0.9, 1.0, "FD");
      pdf.circle(cx + 1.6, cy + 0.9, 1.0, "FD");
      pdf.setFillColor(243, 232, 255);
      pdf.setDrawColor(147, 51, 234);
      pdf.setLineWidth(0.35);
      drawPolygonPdf(pdf, [[cx, cy - 2.0], [cx + 2.3, cy - 0.1], [cx - 2.3, cy - 0.1]], "FD");
      break;
    case "gardu-cantol":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.3);
      pdf.circle(cx, cy + 0.9, 1.0, "FD");
      pdf.setFillColor(243, 232, 255);
      pdf.setDrawColor(147, 51, 234);
      pdf.setLineWidth(0.35);
      drawPolygonPdf(pdf, [[cx, cy - 2.0], [cx + 1.8, cy - 0.1], [cx - 1.8, cy - 0.1]], "FD");
      break;
    case "gardu-uprating": {
      const tri = getUpratingTrafoTriangles([cx - 0.4, cy - 1.25], [cx + 1.2, cy + 1.05], [cx - 2.0, cy + 1.05]);
      pdf.setFillColor(0, 0, 0);
      pdf.setDrawColor(0, 0, 0);
      pdf.setLineWidth(0.25);
      drawPolygonPdf(pdf, tri.back, "FD");
      pdf.setFillColor(255, 255, 255);
      pdf.setLineWidth(0.35);
      drawPolygonPdf(pdf, tri.front, "FD");
      break;
    }
    case "box-app":
      pdf.setFillColor(219, 234, 254);
      pdf.setDrawColor(37, 99, 235);
      pdf.setLineWidth(0.35);
      pdf.rect(cx - 2.0, cy - 2.0, 4.0, 4.0, "FD");
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(4.2);
      pdf.setTextColor(30, 58, 138);
      pdf.text("APP", cx, cy + 0.3, { align: "center", baseline: "middle" });
      break;
    case "obstacle-building":
      pdf.setFillColor(234, 88, 12);
      pdf.setDrawColor(154, 52, 18);
      pdf.setLineWidth(0.25);
      pdf.rect(cx - 2.8, cy - 1.6, 5.6, 3.2, "FD");
      break;
    case "obstacle-road":
      pdf.setFillColor(226, 232, 240);
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.2);
      pdf.rect(cx - 4.2, cy - 0.85, 8.4, 1.7, "FD");
      pdf.setDrawColor(255, 255, 255);
      pdf.setLineWidth(0.2);
      pdf.setLineDashPattern([1.0, 0.9], 0);
      pdf.line(cx - 3.8, cy, cx + 3.8, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "obstacle-alley":
      pdf.setFillColor(241, 245, 249);
      pdf.setDrawColor(203, 213, 225);
      pdf.setLineWidth(0.18);
      pdf.rect(cx - 4.2, cy - 0.55, 8.4, 1.1, "FD");
      break;
    case "uprating-bongkar":
    case "uprating-konduktor":
      if (row.simbolType === "uprating-bongkar") pdf.setDrawColor(220, 38, 38);
      else pdf.setDrawColor(29, 78, 216);
      pdf.setLineWidth(0.5);
      pdf.setLineDashPattern([1.4, 0.9], 0);
      pdf.line(cx - 4.0, cy, cx + 4.0, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "uprating-tiang":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(194, 65, 12);
      pdf.setLineWidth(0.45);
      pdf.circle(cx, cy, 1.2, "FD");
      pdf.setFillColor(194, 65, 12);
      drawPolygonPdf(pdf, [[cx + 2.0, cy - 1.6], [cx + 2.9, cy - 0.3], [cx + 1.1, cy - 0.3]], "F");
      break;
    case "obstacle-fence":
      pdf.setDrawColor(120, 53, 15);
      pdf.setLineWidth(0.75);
      pdf.line(cx - 4.0, cy, cx + 4.0, cy);
      pdf.setDrawColor(253, 230, 138);
      pdf.setLineWidth(0.3);
      pdf.setLineDashPattern([0.9, 0.7], 0);
      pdf.line(cx - 3.8, cy, cx + 3.8, cy);
      pdf.setLineDashPattern([], 0);
      break;
  }
}

type DetailPageEntry =
  | { kind: "section"; label: string; heightMm: number; tone?: "bongkar"; gapTopMm?: number }
  | { kind: "subsection"; label: string; heightMm: number; tone?: "bongkar" }
  | {
      kind: "item";
      seqNo: number;
      item: RabItemResult;
      descLines: string[];
      detailLine: string | null;
      heightMm: number;
      tone?: "bongkar";
    }
  | { kind: "totals"; heightMm: number; tiangBaja: number; tiangBeton: number; schoorTiang: number };

/** Item yang tidak termasuk "List Material" (angkutan & pekerjaan finishing/administrasi). */
function isListMaterialItem(it: RabItemResult): boolean {
  const sub = (it.subsection || "").toLowerCase();
  if (sub.startsWith("angkutan")) return false;
  if (sub.includes("pekerjaan finishing")) return false;
  return true;
}

/** Drukschoor (543-555) dan Kontramast (582-594) menggunakan tiang tambahan; Treckschoor tidak. */
function isPoleSchoorItem(it: RabItemResult): boolean {
  return (it.row >= 543 && it.row <= 555) || (it.row >= 582 && it.row <= 594);
}

function formatRabQty(v: number): string {
  if (!v) return "-";
  return Number.isInteger(v) ? String(v) : Number(v.toFixed(3)).toString();
}

function formatListMaterialDesc(it: RabItemResult): string {
  if (it.row >= 19 && it.row <= 31) {
    return it.description
      .replace(/^Mendirikan\s+/i, "")
      .replace(/(\d+)\s*meter\b/gi, "$1m")
      .replace(/\s+/g, " ")
      .trim();
  }
  return it.description;
}

/** Uraian material bongkaran: "Pasang/Mendirikan X" → "Bongkar X". */
function formatBongkarDesc(it: RabItemResult): string {
  const base = formatListMaterialDesc(it).replace(/\s+/g, " ").trim();
  if (/^bongkar\b/i.test(base)) return base;
  if (/^(pasang|mendirikan)\s+/i.test(base)) return base.replace(/^(pasang|mendirikan)\s+/i, "Bongkar ");
  return `Bongkar ${base}`;
}

function parsePoleSpecFromText(desc: string): { mat: "Baja" | "Beton"; height: string | null; daN: string | null } {
  const mat: "Baja" | "Beton" = /baja|besi/i.test(desc) ? "Baja" : "Beton";
  const hMatch = desc.match(/\b(7|9|11|12|13|14)\s*(?:m|meter)?\b/i);
  const dMatch = desc.match(/\b(100|200|350|500)\b/);
  return { mat, height: hMatch ? hMatch[1] : null, daN: dMatch ? dMatch[1] : null };
}

function buildDetailMaterialPages(rabSummary: RabSummary): DetailPageEntry[][] {
  if (!rabSummary) return [];

  const rawMaterialItems = rabSummary.items.filter(isListMaterialItem);
  // Material bongkaran (uprating, rehab PHB TR, dll.) — ditampilkan sebagai bagian tersendiri
  const bongkarItems = (rabSummary.bongkarItems || []).filter((it) => isListMaterialItem(it) && it.totalVolume > 0);
  if (rawMaterialItems.length === 0 && bongkarItems.length === 0) return [];

  // Kloning item agar bisa menggabungkan jumlah tiang Druck Schoor & Kontramast ke baris Tiang utama
  const materialItems: RabItemResult[] = rawMaterialItems.map((it) => ({
    ...it,
    description: formatListMaterialDesc(it),
    details: [...(it.details || [])],
  }));

  // rabMapper.ts sudah memasukkan tiang tambahan Druck Schoor & Kontramast ke baris 19-31;
  // cegah penghitungan ganda dan tetap hitung jumlahnya untuk ringkasan PDF.
  const hasMapperSchoorPoles = rawMaterialItems.some(
    (p) =>
      p.row >= 19 &&
      p.row <= 31 &&
      (p.details || []).some((d) => /Tiang\s+(Druck Schoor|Kontramast)/i.test(d))
  );

  let schoorTiang = 0;
  for (const it of rawMaterialItems) {
    if (!isPoleSchoorItem(it) || it.totalVolume <= 0) continue;
    schoorTiang += it.totalVolume;
    if (hasMapperSchoorPoles) continue;

    const schSpec = parsePoleSpecFromText(it.description);
    const schKind = /kontramast/i.test(it.description) ? "Kontramast" : "Druck Schoor";

    // Cari baris Tiang utama yang cocok (material + tinggi + daN, atau fallback material + tinggi, atau fallback material)
    const poleCandidates = materialItems.filter((p) => p.row >= 19 && p.row <= 31);
    const target =
      poleCandidates.find((p) => {
        const ps = parsePoleSpecFromText(p.description);
        return ps.mat === schSpec.mat && (!schSpec.height || ps.height === schSpec.height) && (!schSpec.daN || ps.daN === schSpec.daN);
      }) ||
      poleCandidates.find((p) => {
        const ps = parsePoleSpecFromText(p.description);
        return ps.mat === schSpec.mat && (!schSpec.height || ps.height === schSpec.height);
      }) ||
      poleCandidates.find((p) => parsePoleSpecFromText(p.description).mat === schSpec.mat);

    if (target) {
      target.volJtm += it.volJtm;
      target.volGardu += it.volGardu;
      target.volJtr += it.volJtr;
      target.totalVolume += it.totalVolume;
      target.details.push(`+${formatRabQty(it.totalVolume)} tiang ${schKind}`);
    } else {
      const hStr = schSpec.height || "9";
      const dStr = schSpec.daN || "200";
      materialItems.unshift({
        row: schSpec.mat === "Baja" ? 26 : 19,
        section: "MATERIAL UTAMA (Disediakan PLN)",
        subsection: "",
        description: `Tiang ${schSpec.mat} ${hStr}m ${dStr} daN`,
        satuan: "batang",
        volJtm: it.volJtm,
        volGardu: it.volGardu,
        volJtr: it.volJtr,
        totalVolume: it.totalVolume,
        hargaSatuanBahan: null,
        hargaSatuanUpah: null,
        hargaBahan: null,
        hargaUpah: null,
        jumlahHarga: null,
        details: [`+${formatRabQty(it.totalVolume)} tiang ${schKind}`],
      });
    }
  }

  // Rekap jumlah tiang total (baris Tiang sudah mencakup Druck Schoor & Kontramast)
  let tiangBeton = 0;
  let tiangBaja = 0;
  for (const it of materialItems) {
    if (it.row >= 19 && it.row <= 23) tiangBeton += it.totalVolume;
    else if (it.row >= 24 && it.row <= 31) tiangBaja += it.totalVolume;
  }

  const grouped = new Map<string, Map<string, RabItemResult[]>>();
  for (const it of materialItems) {
    const sec = it.section || "LAINNYA";
    const sub = it.subsection || "Umum";
    if (!grouped.has(sec)) grouped.set(sec, new Map());
    const subMap = grouped.get(sec)!;
    if (!subMap.has(sub)) subMap.set(sub, []);
    subMap.get(sub)!.push(it);
  }

  const allEntries: DetailPageEntry[] = [];
  let seq = 1;
  grouped.forEach((subMap, sec) => {
    allEntries.push({ kind: "section", label: sec, heightMm: 5.4 });
    subMap.forEach((items, sub) => {
      if (sub && sub !== "Umum") {
        allEntries.push({ kind: "subsection", label: sub, heightMm: 4.5 });
      }
      for (const item of items) {
        const descLines = wrapTextByWidthMm(item.description, 150, 6.1, false);
        let detailLine: string | null = null;
        if (item.details && item.details.length > 0) {
          const uniq = Array.from(new Set(item.details));
          const summaryText = uniq.slice(0, 2).join(" • ") + (uniq.length > 2 ? ` (+${uniq.length - 2} lainnya)` : "");
          detailLine = clipTextByWidthMm(summaryText, 150, 4.8, false);
        }
        const descBlockH = descLines.length * 2.9 + (detailLine ? 2.4 : 0);
        const heightMm = Math.max(4.8, descBlockH + 2.2);
        allEntries.push({
          kind: "item",
          seqNo: seq++,
          item,
          descLines,
          detailLine,
          heightMm,
        });
      }
    });
  });

  if (rawMaterialItems.length > 0) {
    allEntries.push({
      kind: "totals",
      heightMm: 11.5,
      tiangBaja,
      tiangBeton,
      schoorTiang,
    });
  }

  if (bongkarItems.length > 0) {
    const gapTopMm = rawMaterialItems.length > 0 ? 2.5 : 0;
    allEntries.push({
      kind: "section",
      label: "MATERIAL BONGKARAN (Pekerjaan Bongkar)",
      heightMm: 5.4 + gapTopMm,
      gapTopMm,
      tone: "bongkar",
    });
    const bySub = new Map<string, RabItemResult[]>();
    for (const it of bongkarItems) {
      const sub = it.subsection || it.section || "Umum";
      if (!bySub.has(sub)) bySub.set(sub, []);
      bySub.get(sub)!.push(it);
    }
    let bSeq = 1;
    bySub.forEach((items, sub) => {
      if (bySub.size > 1 && sub && sub !== "Umum") {
        allEntries.push({ kind: "subsection", label: sub, heightMm: 4.5, tone: "bongkar" });
      }
      for (const item of items) {
        const descLines = wrapTextByWidthMm(formatBongkarDesc(item), 150, 6.1, false);
        let detailLine: string | null = null;
        if (item.details && item.details.length > 0) {
          const uniq = Array.from(new Set(item.details));
          const summaryText = uniq.slice(0, 2).join(" • ") + (uniq.length > 2 ? ` (+${uniq.length - 2} lainnya)` : "");
          detailLine = clipTextByWidthMm(summaryText, 150, 4.8, false);
        }
        const descBlockH = descLines.length * 2.9 + (detailLine ? 2.4 : 0);
        allEntries.push({
          kind: "item",
          seqNo: bSeq++,
          item,
          descLines,
          detailLine,
          heightMm: Math.max(4.8, descBlockH + 2.2),
          tone: "bongkar",
        });
      }
    });
  }

  // Paginasi A4 Landscape (tabel muat antara tableTopY..196mm)
  const pages: DetailPageEntry[][] = [];
  const TABLE_BOTTOM_Y = 196;
  const HEADER_H = 6.5;

  const TABLE_START_Y = 24.5;

  let currentPage: DetailPageEntry[] = [];
  let curY = TABLE_START_Y + HEADER_H;

  for (let i = 0; i < allEntries.length; i++) {
    const entry = allEntries[i];
    // Hindari header section/subsection yatim di baris terbawah halaman
    let lookaheadH = entry.heightMm;
    if (entry.kind === "section" || entry.kind === "subsection") {
      const next = allEntries[i + 1];
      if (next) {
        lookaheadH += next.heightMm;
        if (entry.kind === "section" && next.kind === "subsection" && allEntries[i + 2]) {
          lookaheadH += allEntries[i + 2].heightMm;
        }
      }
    }

    if (currentPage.length > 0 && curY + lookaheadH > TABLE_BOTTOM_Y) {
      pages.push(currentPage);
      currentPage = [];
      curY = TABLE_START_Y + HEADER_H;
    }

    currentPage.push(entry);
    curY += entry.heightMm;
  }

  if (currentPage.length > 0) {
    pages.push(currentPage);
  }
  return pages;
}

/** Gambar satu halaman lampiran List Material (hal. 2, 3, ...) ke target vektor (PDF / SVG). */
function renderDetailMaterialPage(
  cv: VectorCanvasTarget,
  baseScene: VectorSchematicScene,
  entries: DetailPageEntry[],
  pageNum: number,
  totalPages: number
) {
  const PW = baseScene.pageWidthMm;
  const PH = baseScene.pageHeightMm;
  const M = baseScene.outerMarginMm;

  const cols = [
    { key: "no", label: "No", w: 10, align: "center" as const },
    { key: "desc", label: "Uraian Material", w: 159, align: "left" as const },
    { key: "sat", label: "Sat", w: 20, align: "center" as const },
    { key: "jtm", label: "JTM", w: 22, align: "right" as const },
    { key: "gd", label: "Gardu", w: 22, align: "right" as const },
    { key: "jtr", label: "JTR", w: 22, align: "right" as const },
    { key: "vol", label: "Total", w: 24, align: "right" as const },
  ];
  const TABLE_X = M + 3;
  const TABLE_W = cols.reduce((s, c) => s + c.w, 0); // 279 mm
  const INK = "#0f172a";

  // White sheet background + double border sama persis halaman 1
  cv.rect(0, 0, PW, PH, { fill: "#ffffff" });
  cv.rect(M, M, PW - 2 * M, PH - 2 * M, { stroke: INK, lineW: 0.5 });
  cv.rect(M + 1.2, M + 1.2, PW - 2 * M - 2.4, PH - 2 * M - 2.4, { stroke: INK, lineW: 0.22 });

  // Header bar
  const hx = TABLE_X;
  const hy = M + 2.5;
  const hh = 13.5;
  cv.rect(hx, hy, TABLE_W, hh, { fill: "#f8fafc", stroke: INK, lineW: 0.28 });

  // Aksen PLN kuning-merah kecil di kiri header
  cv.rect(hx, hy, 2.2, hh, { fill: "#facc15" });
  cv.rect(hx + 2.2, hy, 0.9, hh, { fill: "#dc2626" });

  cv.text("LIST MATERIAL", hx + 6, hy + 5.0, { sizePt: 8.8, bold: true, color: INK, align: "left" });
  const subtitle = clipTextByWidthMm(
    `${baseScene.kop.projectTitle}  •  ${baseScene.kop.unitHeader} (${baseScene.kop.ulpName})`,
    175,
    6.4,
    false
  );
  cv.text(subtitle, hx + 6, hy + 10.0, { sizePt: 6.4, color: "#475569", align: "left" });

  // Meta kanan di header
  const metaW = 68;
  const metaX = hx + TABLE_W - metaW;
  cv.line(metaX, hy, metaX, hy + hh, "#94a3b8", 0.22);
  cv.text(`Halaman : ${pageNum} / ${totalPages}`, metaX + 3, hy + 4.8, { sizePt: 6.2, bold: true, color: INK, align: "left" });
  cv.text(`Tanggal : ${baseScene.kop.tanggal || "-"}`, metaX + 3, hy + 9.8, { sizePt: 6.0, color: "#475569", align: "left" });

  // Header kolom tabel
  let curY = 24.5;
  const headerH = 6.5;
  cv.rect(TABLE_X, curY, TABLE_W, headerH, { fill: INK, stroke: INK, lineW: 0.25 });
  let colX = TABLE_X;
  cols.forEach((col, ci) => {
    if (ci > 0) cv.line(colX, curY, colX, curY + headerH, "#475569", 0.25);
    const tx = col.align === "center" ? colX + col.w / 2 : col.align === "right" ? colX + col.w - 1.5 : colX + 1.8;
    cv.text(col.label, tx, curY + headerH / 2, { sizePt: 6.0, bold: true, color: "#ffffff", align: col.align });
    colX += col.w;
  });
  curY += headerH;

  // Baris isi tabel
  entries.forEach((entry, eIdx) => {
    if (entry.kind === "section") {
      const isB = entry.tone === "bongkar";
      const gap = eIdx === 0 ? 0 : entry.gapTopMm || 0;
      const h = entry.heightMm - (entry.gapTopMm || 0);
      const y0 = curY + gap;
      cv.rect(TABLE_X, y0, TABLE_W, h, {
        fill: isB ? "#fee2e2" : "#e2e8f0",
        stroke: isB ? "#dc2626" : "#94a3b8",
        lineW: isB ? 0.3 : 0.2,
      });
      if (isB) cv.rect(TABLE_X, y0, 1.6, h, { fill: "#dc2626" });
      cv.text(entry.label, TABLE_X + (isB ? 3.6 : 2.2), y0 + h / 2, { sizePt: 6.2, bold: true, color: isB ? "#991b1b" : INK, align: "left" });
      if (isB) {
        cv.text("Volume = material lama yang dibongkar (RAB Bongkar)", TABLE_X + TABLE_W - 2.2, y0 + h / 2, {
          sizePt: 5.2,
          color: "#b91c1c",
          align: "right",
        });
      }
      curY += gap + h;
      return;
    }

    if (entry.kind === "subsection") {
      const isB = entry.tone === "bongkar";
      cv.rect(TABLE_X, curY, TABLE_W, entry.heightMm, { fill: isB ? "#fef2f2" : "#f1f5f9", stroke: isB ? "#fecaca" : "#cbd5e1", lineW: 0.18 });
      cv.text(entry.label, TABLE_X + 4.0, curY + entry.heightMm / 2, { sizePt: 5.5, bold: true, color: isB ? "#991b1b" : "#334155", align: "left" });
      curY += entry.heightMm;
      return;
    }

    if (entry.kind === "totals") {
      const boxH = 8.5;
      cv.rect(TABLE_X, curY, TABLE_W, boxH, { fill: "#ecfdf5", stroke: "#059669", lineW: 0.32 });
      cv.text("TOTAL TIANG", TABLE_X + 2.5, curY + boxH / 2, { sizePt: 6.6, bold: true, color: "#064e3b", align: "left" });
      const totalTiang = entry.tiangBaja + entry.tiangBeton;
      const schoorNote =
        entry.schoorTiang > 0 ? `  •  Termasuk ${formatRabQty(entry.schoorTiang)} tiang Druck Schoor / Kontramast` : "";
      cv.text(
        `${formatRabQty(totalTiang)} batang  (Baja: ${formatRabQty(entry.tiangBaja)}  •  Beton: ${formatRabQty(entry.tiangBeton)}${schoorNote})`,
        TABLE_X + TABLE_W - 2.5,
        curY + boxH / 2,
        { sizePt: 6.6, bold: true, color: "#064e3b", align: "right" }
      );
      curY += entry.heightMm;
      return;
    }

    // Item row
    const { seqNo, item, descLines, detailLine, heightMm } = entry;
    const isBongkarRow = entry.tone === "bongkar";
    const isZebra = eIdx % 2 === 1;
    cv.rect(TABLE_X, curY, TABLE_W, heightMm, {
      fill: isBongkarRow ? (isZebra ? "#fff5f5" : "#ffffff") : isZebra ? "#f8fafc" : "#ffffff",
      stroke: isBongkarRow ? "#fecaca" : "#cbd5e1",
      lineW: 0.16,
    });

    let x = TABLE_X;
    cols.forEach((col, ci) => {
      if (ci > 0) cv.line(x, curY, x, curY + heightMm, "#e2e8f0", 0.16);
      const midY = curY + heightMm / 2;

      if (col.key === "no") {
        cv.text(String(seqNo), x + col.w / 2, midY, { sizePt: 5.8, color: "#64748b", align: "center" });
      } else if (col.key === "desc") {
        let ty = curY + 2.4;
        descLines.forEach((ln) => {
          cv.text(ln, x + 1.8, ty, { sizePt: 6.0, bold: true, color: INK, align: "left" });
          ty += 2.9;
        });
        if (detailLine) {
          cv.text(detailLine, x + 1.8, ty - 0.3, { sizePt: 4.7, color: "#64748b", align: "left" });
        }
      } else if (col.key === "sat") {
        cv.text(item.satuan || "-", x + col.w / 2, midY, { sizePt: 5.8, color: "#334155", align: "center" });
      } else if (col.key === "jtm" || col.key === "gd" || col.key === "jtr") {
        const val = col.key === "jtm" ? item.volJtm : col.key === "gd" ? item.volGardu : item.volJtr;
        cv.text(formatRabQty(val), x + col.w - 1.5, midY, {
          sizePt: 5.8,
          bold: val > 0,
          color: val > 0 ? INK : "#94a3b8",
          align: "right",
        });
      } else if (col.key === "vol") {
        cv.text(formatRabQty(item.totalVolume), x + col.w - 1.5, midY, {
          sizePt: 6.0,
          bold: true,
          color: isBongkarRow ? "#b91c1c" : "#047857",
          align: "right",
        });
      }

      x += col.w;
    });

    curY += heightMm;
  });

  // Footer halaman detail
  cv.text(`SPARK • Lampiran List Material (${baseScene.kop.ulpName})`, TABLE_X, PH - M - 3.2, {
    sizePt: 5.5,
    color: "#64748b",
    align: "left",
  });
  cv.text(`Halaman ${pageNum} / ${totalPages}`, TABLE_X + TABLE_W, PH - M - 3.2, { sizePt: 5.5, color: "#64748b", align: "right" });
}

function renderDetailMaterialPages(
  pdf: jsPDF,
  baseScene: VectorSchematicScene,
  pages: DetailPageEntry[][]
) {
  const totalPages = 1 + pages.length;
  pages.forEach((entries, pIdx) => {
    pdf.addPage("a4", "landscape");
    renderDetailMaterialPage(createPdfCanvasAdapter(pdf, drawPolygonPdf), baseScene, entries, pIdx + 2, totalPages);
  });
}

/** Jumlah halaman lampiran List Material (di luar halaman 1 gambar skematik). */
export function countDetailMaterialPages(rabSummary?: RabSummary): number {
  if (!rabSummary) return 0;
  return buildDetailMaterialPages(rabSummary).length;
}

/** Tandai halaman 1 dengan total halaman ("1 / N") bila ada lampiran. */
function withTotalPages(scene: VectorSchematicScene, totalPages: number): VectorSchematicScene {
  if (totalPages <= 1) return scene;
  return {
    ...scene,
    kop: {
      ...scene.kop,
      halaman: `1 / ${totalPages}`,
      pageLabel: `1/${totalPages}`,
    },
  };
}

/**
 * Pratinjau semua halaman export A4 (identik dengan PDF): [halaman 1 gambar, halaman 2.. List Material]
 * sebagai string SVG.
 */
export function renderVectorA4PagesToSvgStrings(scene: VectorSchematicScene, rabSummary?: RabSummary): string[] {
  const detailPages = rabSummary ? buildDetailMaterialPages(rabSummary) : [];
  const totalPages = 1 + detailPages.length;
  const page1Scene = withTotalPages(scene, totalPages);
  const out: string[] = [renderVectorSceneToSvgString(page1Scene)];
  detailPages.forEach((entries, pIdx) => {
    const parts: string[] = [];
    parts.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${scene.pageWidthMm} ${scene.pageHeightMm}" width="100%" height="100%" style="font-family: Arial, Helvetica, sans-serif; background:#ffffff;">`
    );
    renderDetailMaterialPage(
      createSvgCanvasAdapter(parts, escXml, wrapTextByWidthMm, clipTextByWidthMm),
      page1Scene,
      entries,
      pIdx + 2,
      totalPages
    );
    parts.push(`</svg>`);
    out.push(parts.join(""));
  });
  return out;
}

export async function renderVectorSchematicToPdf(
  scene: VectorSchematicScene,
  rabSummary?: RabSummary
): Promise<jsPDF> {
  const { jsPDF: JsPDFCtor } = await import("jspdf");
  const pdf = new JsPDFCtor({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const detailPages =
    rabSummary ? buildDetailMaterialPages(rabSummary) : [];
  const totalPages = 1 + detailPages.length;
  const page1Scene = withTotalPages(scene, totalPages);

  const PW = page1Scene.pageWidthMm;
  const PH = page1Scene.pageHeightMm;

  // Clean pure white page background
  pdf.setFillColor(255, 255, 255);
  pdf.rect(0, 0, PW, PH, "F");

  // 1-3. Double border, north arrow, Keterangan Simbol, Pengukuran, Data Teknis, & Kop Resmi UP3 Kupang
  renderKupangSheetChrome(
    createPdfCanvasAdapter(pdf, drawPolygonPdf),
    page1Scene,
    (row, cx, cy, cw, ch) => drawLegendSymbolPdf(pdf, row, cx, cy, cw, ch)
  );

  // 4. Drawing Content (Clipped cleanly inside drawArea)
  pdf.saveGraphicsState();
  pdf.rect(scene.drawArea.x - 1, scene.drawArea.y - 1, scene.drawArea.w + 2, scene.drawArea.h + 2, null);
  pdf.clip();
  pdf.discardPath();

  const pdfCv = createPdfCanvasAdapter(pdf, drawPolygonPdf);
  const pdfHalo: HaloTextFn = (t, x, y, sz, c, b, al) => drawTextWithHalo(pdf, t, x, y, sz, c, b, 0, al ?? "center");

  // 4a. Obstacles (Roads, Alleys, Buildings, Pagar)
  scene.obstacles.forEach((obs) => {
    if (obs.kind === "fence") {
      drawVectorFence(pdfCv, pdfHalo, obs, scene.drawArea);
      pdf.setLineCap("round");
      pdf.setLineJoin("round");
    } else if (obs.kind === "road" || obs.kind === "alley") {
      const pts = obs.points || [];
      if (pts.length < 2) return;
      const rw = obs.roadWidth || 3;
      const isRoad = obs.kind === "road";
      pdf.setLineCap("round");
      pdf.setLineJoin("round");

      // Outer curb (slender map-mode border)
      setDrawRgb(pdf, isRoad ? "#94a3b8" : "#cbd5e1");
      pdf.setLineWidth(rw + (isRoad ? 0.30 : 0.18));
      for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);

      // Map-style clean light road surface
      setDrawRgb(pdf, isRoad ? "#e2e8f0" : "#f1f5f9");
      pdf.setLineWidth(rw);
      for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);

      // Subtle center dash only on primary/wider roads
      if (isRoad && rw >= 1.7) {
        pdf.setDrawColor(255, 255, 255);
        pdf.setLineWidth(0.22);
        pdf.setLineDashPattern([1.4, 1.3], 0);
        for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
        pdf.setLineDashPattern([], 0);
      }

      if (obs.label) {
        const midIdx = Math.floor((pts.length - 1) / 2);
        const pA = pts[midIdx];
        const pB = pts[midIdx + 1] || pA;
        const da = scene.drawArea;
        const lx = Math.max(da.x + 10, Math.min(da.x + da.w - 10, (pA.x + pB.x) / 2));
        const ly = Math.max(da.y + 4, Math.min(da.y + da.h - 4, (pA.y + pB.y) / 2));
        drawTextWithHalo(pdf, obs.label, lx, ly, 4.6, "#475569", true);
      }
    } else if (obs.kind === "building" && obs.x !== undefined && obs.y !== undefined) {
      const w = obs.width || 16;
      const h = obs.height || 10;
      const rot = obs.rotationDeg || 0;
      const base = obs.color || "#ea580c";
      const ridgeInset = Math.min(3.5, w * 0.22);

      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, obs.x!, obs.y!);
      setFillRgb(pdf, adjustColorBrightness(base, 12));
      drawPolygonPdf(pdf, [tPt(-w / 2, -h / 2), tPt(w / 2, -h / 2), tPt(w / 2 - ridgeInset, 0), tPt(-w / 2 + ridgeInset, 0)], "F");
      setFillRgb(pdf, adjustColorBrightness(base, -22));
      drawPolygonPdf(pdf, [tPt(-w / 2 + ridgeInset, 0), tPt(w / 2 - ridgeInset, 0), tPt(w / 2, h / 2), tPt(-w / 2, h / 2)], "F");
      setFillRgb(pdf, adjustColorBrightness(base, -6));
      drawPolygonPdf(pdf, [tPt(-w / 2, -h / 2), tPt(-w / 2 + ridgeInset, 0), tPt(-w / 2, h / 2)], "F");
      setFillRgb(pdf, adjustColorBrightness(base, -14));
      drawPolygonPdf(pdf, [tPt(w / 2, -h / 2), tPt(w / 2, h / 2), tPt(w / 2 - ridgeInset, 0)], "F");

      pdf.setDrawColor(255, 255, 255);
      pdf.setLineWidth(0.4);
      const r1 = tPt(-w / 2 + ridgeInset, 0);
      const r2 = tPt(w / 2 - ridgeInset, 0);
      pdf.line(r1[0], r1[1], r2[0], r2[1]);

      setDrawRgb(pdf, adjustColorBrightness(base, -40));
      pdf.setLineWidth(0.3);
      drawPolygonPdf(pdf, [tPt(-w / 2, -h / 2), tPt(w / 2, -h / 2), tPt(w / 2, h / 2), tPt(-w / 2, h / 2)], "S");

      if (obs.label) {
        drawTextWithHalo(pdf, obs.label, obs.x, obs.y, 5.2, "#0f172a", true);
      }
    }
  });

  // 4b. Conductor Lines
  pdf.setLineCap("round");
  pdf.setLineJoin("round");
  scene.edges.forEach((edge) => {
    if (edge.pts.length < 2) return;
    setDrawRgb(pdf, edge.stroke);
    pdf.setLineWidth(edge.strokeWidthMm);
    if (edge.dashPatternMm) {
      pdf.setLineDashPattern(edge.dashPatternMm, 0);
    } else {
      pdf.setLineDashPattern([], 0);
    }
    for (let i = 1; i < edge.pts.length; i++) {
      pdf.line(edge.pts[i - 1].x, edge.pts[i - 1].y, edge.pts[i].x, edge.pts[i].y);
    }
  });
  pdf.setLineDashPattern([], 0);

  // 4c. Schoors & Arrester/Grounding (drawn underneath pole body)
  scene.nodes.forEach((node) => {
    const r = node.radiusMm;
    if (node.schoor) {
      const rot = node.schoor.rotationDeg || 0;
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, node.x, node.y);
      if (node.schoor.jenis === "Treck") {
        setDrawRgb(pdf, SPARK_ASSET_COLORS.SCHOOR.treck);
        setFillRgb(pdf, SPARK_ASSET_COLORS.SCHOOR.treck);
        pdf.setLineWidth(0.45);
        const a = tPt(0, -r);
        const b = tPt(0, -r - 4.8);
        pdf.line(a[0], a[1], b[0], b[1]);
        drawPolygonPdf(pdf, [b, tPt(-0.85, -r - 3.0), tPt(0.85, -r - 3.0)], "F");
      } else if (node.schoor.jenis === "Druck") {
        setDrawRgb(pdf, SPARK_ASSET_COLORS.SCHOOR.druck);
        setFillRgb(pdf, SPARK_ASSET_COLORS.SCHOOR.druck);
        pdf.setLineWidth(0.45);
        const a = tPt(0, -r - 1.6);
        const b = tPt(0, -r - 5.2);
        pdf.line(a[0], a[1], b[0], b[1]);
        drawPolygonPdf(pdf, [tPt(0, -r - 0.1), tPt(-0.85, -r - 1.8), tPt(0.85, -r - 1.8)], "F");
      } else if (node.schoor.jenis === "Kontramast") {
        setDrawRgb(pdf, SPARK_ASSET_COLORS.SCHOOR.kontramast);
        pdf.setLineWidth(0.38);
        pdf.setLineDashPattern([1.0, 0.65], 0);
        const a = tPt(0, -r);
        const b = tPt(0, -r - 2.9);
        pdf.line(a[0], a[1], b[0], b[1]);
        pdf.setLineDashPattern([], 0);
        const anc = tPt(0, -r - 3.9);
        const ancR = r * 0.52;
        pdf.setFillColor(255, 255, 255);
        pdf.circle(anc[0], anc[1], ancR, "FD");
        const c1 = tPt(0, -r - 3.9 - ancR);
        const c2 = tPt(0, -r - 6.5);
        pdf.line(c1[0], c1[1], c2[0], c2[1]);
        setFillRgb(pdf, SPARK_ASSET_COLORS.SCHOOR.kontramast);
        drawPolygonPdf(pdf, [c2, tPt(-0.7, -r - 5.2), tPt(0.7, -r - 5.2)], "F");
      }
    }

    if (node.groundingKind) {
      const rot = node.groundingAngleDeg || 0;
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, node.x, node.y);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.32);
      const p0 = tPt(0, -r);
      const p1 = tPt(0, -r - 2.3);
      pdf.line(p0[0], p0[1], p1[0], p1[1]);
      if (node.groundingKind === "arrester") {
        const b1a = tPt(-1.3, -r - 2.3);
        const b1b = tPt(1.3, -r - 2.3);
        const b2a = tPt(-0.85, -r - 3.0);
        const b2b = tPt(0.85, -r - 3.0);
        const b3a = tPt(-0.4, -r - 3.7);
        const b3b = tPt(0.4, -r - 3.7);
        pdf.line(b1a[0], b1a[1], b1b[0], b1b[1]);
        pdf.line(b2a[0], b2a[1], b2b[0], b2b[1]);
        pdf.line(b3a[0], b3a[1], b3b[0], b3b[1]);
      } else {
        const g1a = tPt(-1.2, -r - 2.3);
        const g1b = tPt(1.2, -r - 2.3);
        const g2a = tPt(-0.75, -r - 2.9);
        const g2b = tPt(0.75, -r - 2.9);
        pdf.line(g1a[0], g1a[1], g1b[0], g1b[1]);
        pdf.line(g2a[0], g2a[1], g2b[0], g2b[1]);
      }
    }
  });

  // 4d. Pole, Gardu, and Box APP Symbols
  scene.nodes.forEach((node) => {
    const r = node.radiusMm;
    const fill = node.isExisting ? "#111827" : "#ffffff";
    const border = node.isBaja ? SPARK_ASSET_COLORS.POLE.borderBaja : SPARK_ASSET_COLORS.POLE.borderBeton;
    const strokeW = node.isLast && !node.isExisting ? 0.58 : 0.42;

    if (node.isStartPoint && (node.kind === "pole" || node.kind === "gardu" || node.kind === "box-app")) {
      setDrawRgb(pdf, "#059669");
      pdf.setLineWidth(0.42);
      pdf.setLineDashPattern([1.0, 0.7], 0);
      pdf.circle(node.x, node.y, r + 0.9, "S");
      pdf.setLineDashPattern([], 0);
    }

    if (node.kind === "pole") {
      if (node.isTerminasi || node.isJointing) {
        const s = r * 1.45;
        setFillRgb(pdf, fill);
        setDrawRgb(pdf, border);
        pdf.setLineWidth(strokeW);
        if (node.isTerminasi) {
          drawPolygonPdf(
            pdf,
            [
              [node.x, node.y - s],
              [node.x + s, node.y],
              [node.x, node.y + s],
              [node.x - s, node.y],
            ],
            "FD"
          );
        } else {
          const octPts: [number, number][] = Array.from({ length: 8 }, (_, i) => {
            const a = ((i * 45 - 22.5) * Math.PI) / 180;
            return [node.x + s * Math.cos(a), node.y + s * Math.sin(a)];
          });
          drawPolygonPdf(pdf, octPts, "FD");
        }
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(5.0);
        setTextRgb(pdf, node.isExisting ? "#ffffff" : border);
        pdf.text(node.isTerminasi ? node.terminasiLabel || "T" : "J", node.x, node.y + 0.1, {
          align: "center",
          baseline: "middle",
        });
      } else {
        if (node.isLast && !node.isExisting) {
          setDrawRgb(pdf, SPARK_ASSET_COLORS.POLE.lastAccentRing);
          pdf.setLineWidth(0.35);
          pdf.setLineDashPattern([0.9, 0.6], 0);
          pdf.circle(node.x, node.y, r + 0.65, "S");
          pdf.setLineDashPattern([], 0);
        }
        setFillRgb(pdf, fill);
        setDrawRgb(pdf, node.isExisting ? "#111827" : border);
        pdf.setLineWidth(strokeW);
        pdf.circle(node.x, node.y, r, "FD");
      }
    } else if (node.kind === "gardu") {
      const offX = node.offsetXMm || 0;
      const offY = node.offsetYMm || 0;
      if (Math.abs(offX) > 0.2 || Math.abs(offY) > 0.2) {
        setDrawRgb(pdf, SPARK_ASSET_COLORS.GARDU.stroke);
        pdf.setLineWidth(0.35);
        pdf.setLineDashPattern([0.9, 0.7], 0);
        pdf.line(node.x, node.y, node.x + offX, node.y + offY);
        pdf.setLineDashPattern([], 0);
        setFillRgb(pdf, SPARK_ASSET_COLORS.GARDU.stroke);
        pdf.circle(node.x, node.y, 0.7, "F");
      }

      const gx = node.x + offX;
      const gy = node.y + offY;
      const rot = node.rotationDeg || 0;
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, gx, gy);

      const grdStroke = node.upratingTrafo
        ? SPARK_ASSET_COLORS.GARDU.upratingStroke
        : node.garduStatus === "Existing"
        ? SPARK_ASSET_COLORS.GARDU.existingStroke
        : SPARK_ASSET_COLORS.GARDU.stroke;
      const grdFill = node.upratingTrafo
        ? SPARK_ASSET_COLORS.GARDU.upratingFill
        : node.garduStatus === "Existing"
        ? SPARK_ASSET_COLORS.GARDU.existingFill
        : SPARK_ASSET_COLORS.GARDU.fill;

      const garduPoleFill = node.isExisting || node.garduStatus === "Existing" ? "#111827" : "#ffffff";
      setFillRgb(pdf, garduPoleFill);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.42);
      pdf.circle(gx, gy, r, "FD");

      if (node.garduJenis === "Cantol") {
        const apex = tPt(0, -(r + 3.0));
        const right = tPt(r, -(r - 0.2));
        const left = tPt(-r, -(r - 0.2));
        if (node.upratingTrafo) {
          // Uprating: segitiga hitam (belakang, geser kanan) + segitiga putih bergaris hitam (depan)
          const tri = getUpratingTrafoTriangles(apex, right, left);
          pdf.setFillColor(0, 0, 0);
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.35);
          drawPolygonPdf(pdf, tri.back, "FD");

          pdf.setFillColor(255, 255, 255);
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.45);
          drawPolygonPdf(pdf, tri.front, "FD");
        } else {
          setFillRgb(pdf, grdFill);
          setDrawRgb(pdf, grdStroke);
          pdf.setLineWidth(0.45);
          drawPolygonPdf(pdf, [apex, right, left], "FD");
        }
      } else {
        const secondOffset = -(r * 2 + 0.8);
        const p2 = tPt(secondOffset, 0);
        setFillRgb(pdf, garduPoleFill);
        pdf.setDrawColor(15, 23, 42);
        pdf.setLineWidth(0.42);
        pdf.circle(p2[0], p2[1], r, "FD");

        const apex = tPt(secondOffset / 2, -(r + 3.0));
        const right = tPt(r * 0.8, -(r - 0.2));
        const left = tPt(secondOffset - r * 0.8, -(r - 0.2));
        if (node.upratingTrafo) {
          // Uprating: segitiga hitam (belakang, geser kanan) + segitiga putih bergaris hitam (depan)
          const tri = getUpratingTrafoTriangles(apex, right, left);
          pdf.setFillColor(0, 0, 0);
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.35);
          drawPolygonPdf(pdf, tri.back, "FD");

          pdf.setFillColor(255, 255, 255);
          pdf.setDrawColor(0, 0, 0);
          pdf.setLineWidth(0.45);
          drawPolygonPdf(pdf, tri.front, "FD");
        } else {
          setFillRgb(pdf, grdFill);
          setDrawRgb(pdf, grdStroke);
          pdf.setLineWidth(0.45);
          drawPolygonPdf(pdf, [apex, right, left], "FD");
        }
      }
    } else if (node.kind === "box-app") {
      const s = r * 2.1;
      const isPd = node.boxStatus === "Perubahan Daya";
      setFillRgb(pdf, node.isExisting ? "#e2e8f0" : isPd ? "#e0f2fe" : SPARK_ASSET_COLORS.BOX_APP.bg);
      setDrawRgb(pdf, node.isExisting ? "#334155" : isPd ? "#0284c7" : SPARK_ASSET_COLORS.BOX_APP.border);
      pdf.setLineWidth(0.45);
      pdf.rect(node.x - s / 2, node.y - s / 2, s, s, "FD");
      if (isPd) {
        setFillRgb(pdf, "#f59e0b");
        pdf.rect(node.x - s * 0.34, node.y - s * 0.36, s * 0.68, s * 0.22, "F");
      }
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(4.4);
      setTextRgb(pdf, node.isExisting ? "#0f172a" : isPd ? "#0369a1" : SPARK_ASSET_COLORS.BOX_APP.text);
      pdf.text(isPd ? "PD" : "APP", node.x, node.y + 0.25, { align: "center", baseline: "middle" });
    }
  });

  // 4e-pre. Note Callout Leader Lines & Anchors (drawn underneath text labels so text halos stay crisp)
  (scene.noteCallouts || []).forEach((nc) => {
    const { arrow } = computeNoteCalloutGeom(nc);
    if (arrow) {
      pdf.setDrawColor(255, 255, 255);
      pdf.setLineWidth(0.75);
      pdf.line(arrow.bx, arrow.by, arrow.baseX, arrow.baseY);

      setDrawRgb(pdf, nc.borderHex);
      pdf.setLineWidth(0.38);
      pdf.line(arrow.bx, arrow.by, arrow.baseX, arrow.baseY);

      setFillRgb(pdf, nc.borderHex);
      drawPolygonPdf(pdf, arrow.polyPts, "F");
    }

    setFillRgb(pdf, nc.badgeBgHex);
    pdf.setDrawColor(255, 255, 255);
    pdf.setLineWidth(0.28);
    pdf.circle(nc.anchorX, nc.anchorY, 0.9, "FD");
  });

  // 4e. Span Distance Labels
  scene.spanLabels.forEach((sl) => {
    drawTextWithHalo(
      pdf,
      sl.text,
      sl.midX,
      sl.midY,
      sl.fontSizePt,
      sl.color,
      true,
      sl.angleDeg,
      "center"
    );
  });

  // 4f. Node Labels & Leader Lines
  scene.nodeLabels.forEach((lbl) => {
    if (lbl.leader) {
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.2);
      pdf.setLineDashPattern([0.8, 0.6], 0);
      pdf.line(lbl.leader.x1, lbl.leader.y1, lbl.leader.x2, lbl.leader.y2);
      pdf.setLineDashPattern([], 0);
    }

    const totalH = lbl.lines.reduce((acc, ln) => acc + ln.fontSizePt * 0.42, 0);
    let curY = lbl.y - totalH / 2;
    lbl.lines.forEach((ln) => {
      const lineH = ln.fontSizePt * 0.42;
      const midY = curY + lineH / 2;
      if (ln.segments && ln.segments.length > 0) {
        pdf.setFont("helvetica", ln.bold ? "bold" : "normal");
        pdf.setFontSize(ln.fontSizePt);
        const segWidths = ln.segments.map((s) => pdf.getTextWidth(s.text));
        const totalW = segWidths.reduce((a, b) => a + b, 0);
        const startX =
          lbl.align === "center" ? lbl.x - totalW / 2 : lbl.align === "right" ? lbl.x - totalW : lbl.x;
        pdf.setDrawColor(255, 255, 255);
        pdf.setLineWidth(0.55);
        pdf.setLineJoin("round");
        let sx = startX;
        ln.segments.forEach((seg, si) => {
          pdf.text(seg.text, sx, midY, { align: "left", baseline: "middle", renderingMode: "stroke" });
          sx += segWidths[si];
        });
        sx = startX;
        ln.segments.forEach((seg, si) => {
          setTextRgb(pdf, seg.color);
          pdf.text(seg.text, sx, midY, { align: "left", baseline: "middle", renderingMode: "fill" });
          sx += segWidths[si];
        });
      } else {
        drawTextWithHalo(pdf, ln.text, lbl.x, midY, ln.fontSizePt, ln.color, !!ln.bold, 0, lbl.align);
      }
      curY += lineH;
    });
  });

  // 4g. Start & End GPS Coordinates
  scene.gpsLabels.forEach((gps) => {
    const totalH = gps.lines.reduce((acc, ln) => acc + ln.fontSizePt * 0.42, 0);
    let curY = gps.y - totalH / 2;
    gps.lines.forEach((ln) => {
      const lineH = ln.fontSizePt * 0.42;
      drawTextWithHalo(pdf, ln.text, gps.x, curY + lineH / 2, ln.fontSizePt, ln.color, false, 0, gps.align);
      curY += lineH;
    });
  });

  // 4g-2. Simbol pendukung (garis, panah, kotak, elips) & box catatan skematik
  drawVectorAnnotations(pdfCv, pdfHalo, scene.annotations || []);
  pdf.setLineDashPattern([], 0);

  // 4h. Note Callout Boxes (drawn above labels; leader lines already drawn in 4e-pre)
  (scene.noteCallouts || []).forEach((nc) => {
    const { bw, bh, badgeW, clippedTarget, lineH } = computeNoteCalloutGeom(nc);

    // Callout Box
    setFillRgb(pdf, nc.bgHex);
    setDrawRgb(pdf, nc.borderHex);
    pdf.setLineWidth(0.38);
    pdf.roundedRect(nc.box.x1, nc.box.y1, bw, bh, 0.9, 0.9, "FD");

    // Top badge pill
    setFillRgb(pdf, nc.badgeBgHex);
    pdf.roundedRect(nc.box.x1 + 1.4, nc.box.y1 + 1.1, badgeW, 2.5, 0.6, 0.6, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(4.4);
    pdf.setTextColor(255, 255, 255);
    pdf.text(nc.badgeText, nc.box.x1 + 1.4 + badgeW / 2, nc.box.y1 + 1.1 + 1.25, {
      align: "center",
      baseline: "middle",
    });

    let curY = nc.box.y1 + 4.4;
    if (clippedTarget) {
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(4.3);
      setTextRgb(pdf, nc.textHex);
      pdf.text(clippedTarget, nc.box.x1 + 1.6, curY + 0.8, { align: "left", baseline: "middle" });
      curY += 2.1;
    }

    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(nc.fontSizePt);
    setTextRgb(pdf, "#0f172a");
    nc.lines.forEach((ln) => {
      pdf.text(ln, nc.box.x1 + 1.6, curY + lineH * 0.5, { align: "left", baseline: "middle" });
      curY += lineH;
    });
  });

  pdf.restoreGraphicsState();

  if (detailPages.length > 0) {
    renderDetailMaterialPages(pdf, page1Scene, detailPages);
  }

  return pdf;
}

export async function exportVectorSceneToPdf(
  scene: VectorSchematicScene,
  filename: string,
  rabSummary?: RabSummary
): Promise<void> {
  const pdf = await renderVectorSchematicToPdf(scene, rabSummary);
  pdf.save(filename);
}

// ─── Pure-Vector SVG & PNG Renderer (1:1 parity with PDF) ─────────────────────

function escXml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapTextByWidthMm(text: string, maxWidthMm: number, fontSizePt: number, bold = false): string[] {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${cur} ${words[i]}`;
    if (estimateTextWidthMm(candidate, fontSizePt, bold) <= maxWidthMm) {
      cur = candidate;
    } else {
      lines.push(cur);
      cur = words[i];
    }
  }
  lines.push(cur);
  return lines;
}

function clipTextByWidthMm(text: string, maxWidthMm: number, fontSizePt: number, bold = false): string {
  if (!text) return "";
  if (estimateTextWidthMm(text, fontSizePt, bold) <= maxWidthMm) return text;
  let cut = text;
  while (cut.length > 1 && estimateTextWidthMm(cut + "…", fontSizePt, bold) > maxWidthMm) {
    cut = cut.slice(0, -1);
  }
  return cut + "…";
}

function svgTextWithHalo(
  text: string,
  x: number,
  y: number,
  fontSizePt: number,
  color: string,
  bold: boolean,
  angleSvgDeg = 0,
  align: "left" | "center" | "right" = "center"
): string {
  const fsMm = +(fontSizePt * 0.3528).toFixed(3);
  const anchor = align === "left" ? "start" : align === "right" ? "end" : "middle";
  const fw = bold ? "700" : "400";
  const tf = angleSvgDeg !== 0 ? ` transform="rotate(${angleSvgDeg.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)})"` : "";
  return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${fsMm}" font-weight="${fw}" fill="${escXml(color)}" stroke="#ffffff" stroke-width="0.65" stroke-linejoin="round" paint-order="stroke fill" text-anchor="${anchor}" dominant-baseline="central"${tf}>${escXml(text)}</text>`;
}

function svgPoly(pts: [number, number][], attrs: string): string {
  const pStr = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  return `<polygon points="${pStr}" ${attrs} />`;
}

function legendSymbolToSvg(
  row: VectorLegendRow,
  cx: number,
  cy: number,
  cellW: number,
  cellH: number
): string {
  const x = +cx.toFixed(2);
  const y = +cy.toFixed(2);
  const halfW = +(Math.min(5.5, Math.max(3.2, cellW * 0.40))).toFixed(2);
  const rSym = +(Math.min(1.55, cellH * 0.34)).toFixed(2);
  switch (row.simbolType) {
    case "tiang-existing-beton":
      return `<circle cx="${x}" cy="${y}" r="${rSym}" fill="#111827" stroke="#111827" stroke-width="0.3" />`;
    case "tiang-existing-baja":
      return `<circle cx="${x}" cy="${y}" r="${rSym}" fill="#111827" stroke="#9ca3af" stroke-width="0.4" />`;
    case "tiang-rencana-beton":
      return `<circle cx="${x}" cy="${y}" r="${rSym}" fill="#ffffff" stroke="#16a34a" stroke-width="0.45" />`;
    case "tiang-rencana-baja":
      return `<circle cx="${x}" cy="${y}" r="${rSym}" fill="#ffffff" stroke="#9ca3af" stroke-width="0.45" />`;
    case "kabel-existing":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#111827" stroke-width="0.55" />`;
    case "kabel-existing-tr":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#111827" stroke-width="0.5" stroke-dasharray="1.3 0.9" />`;
    case "kabel-rencana-tm":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#2563eb" stroke-width="0.6" />`;
    case "kabel-rencana-tr":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#15803d" stroke-width="0.5" stroke-dasharray="1.3 0.9" />`;
    case "kabel-skutr-perluasan":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#2563eb" stroke-width="0.5" stroke-dasharray="1.3 0.9" />`;
    case "kabel-skutm":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#7c3aed" stroke-width="0.6" />`;
    case "kabel-sktm":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#b45309" stroke-width="0.8" />`;
    case "kabel-sktr":
      return `<line x1="${x - halfW}" y1="${y}" x2="${x + halfW}" y2="${y}" stroke="#15803d" stroke-width="0.65" />`;
    case "konstruksi-box": {
      const bw = Math.min(cellW - 1.2, 8.2);
      const bh = Math.min(cellH - 0.5, 2.8);
      const fs = +(3.8 * 0.3528).toFixed(3);
      return [
        `<rect x="${(x - bw / 2).toFixed(2)}" y="${(y - bh / 2).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="#ffffff" stroke="#0f172a" stroke-width="0.22" />`,
        `<text x="${x}" y="${y}" font-size="${fs}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(row.simbolCode || "A1")}</text>`,
      ].join("");
    }
    case "schoor-treck":
      return [
        `<line x1="${x - 4}" y1="${y}" x2="${x + 2.5}" y2="${y}" stroke="#dc2626" stroke-width="0.45" />`,
        svgPoly([[x + 4, y], [x + 1.8, y - 1.1], [x + 1.8, y + 1.1]], `fill="#dc2626"`),
      ].join("");
    case "schoor-druck":
      return [
        `<line x1="${x - 2.5}" y1="${y}" x2="${x + 4}" y2="${y}" stroke="#0284c7" stroke-width="0.45" />`,
        svgPoly([[x - 4, y], [x - 1.8, y - 1.1], [x - 1.8, y + 1.1]], `fill="#0284c7"`),
      ].join("");
    case "schoor-kontramast":
      return [
        `<line x1="${x - 4.5}" y1="${y}" x2="${x - 1}" y2="${y}" stroke="#059669" stroke-width="0.35" stroke-dasharray="1 0.7" />`,
        `<circle cx="${x}" cy="${y}" r="1.0" fill="#ffffff" stroke="#059669" stroke-width="0.35" />`,
        `<line x1="${x + 1}" y1="${y}" x2="${x + 4}" y2="${y}" stroke="#059669" stroke-width="0.35" />`,
        svgPoly([[x + 5, y], [x + 3.4, y - 0.8], [x + 3.4, y + 0.8]], `fill="#059669"`),
      ].join("");
    case "arrester":
      return [
        `<line x1="${x - 2.5}" y1="${y + 1.2}" x2="${x + 2.5}" y2="${y + 1.2}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x - 1.6}" y1="${y + 1.8}" x2="${x + 1.6}" y2="${y + 1.8}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x}" y1="${y + 1.2}" x2="${x}" y2="${y - 0.3}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x - 1.4}" y1="${y - 0.3}" x2="${x + 1.4}" y2="${y - 0.3}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x - 1.4}" y1="${y - 1.3}" x2="${x + 1.4}" y2="${y - 1.3}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x}" y1="${y - 1.3}" x2="${x}" y2="${y - 2.2}" stroke="#0f172a" stroke-width="0.35" />`,
      ].join("");
    case "grounding":
      return [
        `<line x1="${x}" y1="${y - 1.8}" x2="${x}" y2="${y + 0.4}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x - 2.4}" y1="${y + 0.4}" x2="${x + 2.4}" y2="${y + 0.4}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x - 1.5}" y1="${y + 1.1}" x2="${x + 1.5}" y2="${y + 1.1}" stroke="#0f172a" stroke-width="0.35" />`,
        `<line x1="${x - 0.8}" y1="${y + 1.8}" x2="${x + 0.8}" y2="${y + 1.8}" stroke="#0f172a" stroke-width="0.35" />`,
      ].join("");
    case "gardu-portal":
      return [
        `<circle cx="${x - 1.6}" cy="${y + 0.9}" r="1.0" fill="#ffffff" stroke="#0f172a" stroke-width="0.3" />`,
        `<circle cx="${x + 1.6}" cy="${y + 0.9}" r="1.0" fill="#ffffff" stroke="#0f172a" stroke-width="0.3" />`,
        svgPoly([[x, y - 2.0], [x + 2.3, y - 0.1], [x - 2.3, y - 0.1]], `fill="#f3e8ff" stroke="#9333ea" stroke-width="0.35"`),
      ].join("");
    case "gardu-cantol":
      return [
        `<circle cx="${x}" cy="${y + 0.9}" r="1.0" fill="#ffffff" stroke="#0f172a" stroke-width="0.3" />`,
        svgPoly([[x, y - 2.0], [x + 1.8, y - 0.1], [x - 1.8, y - 0.1]], `fill="#f3e8ff" stroke="#9333ea" stroke-width="0.35"`),
      ].join("");
    case "gardu-uprating": {
      const tri = getUpratingTrafoTriangles([x - 0.4, y - 1.25], [x + 1.2, y + 1.05], [x - 2.0, y + 1.05]);
      return [
        svgPoly(tri.back, `fill="#000000" stroke="#000000" stroke-width="0.25"`),
        svgPoly(tri.front, `fill="#ffffff" stroke="#000000" stroke-width="0.35"`),
      ].join("");
    }
    case "box-app": {
      const fs = +(4.2 * 0.3528).toFixed(3);
      return [
        `<rect x="${x - 2.0}" y="${y - 2.0}" width="4.0" height="4.0" fill="#dbeafe" stroke="#2563eb" stroke-width="0.35" />`,
        `<text x="${x}" y="${y + 0.3}" font-size="${fs}" font-weight="700" fill="#1e3a8a" text-anchor="middle" dominant-baseline="central">APP</text>`,
      ].join("");
    }
    case "obstacle-building":
      return `<rect x="${x - 2.8}" y="${y - 1.6}" width="5.6" height="3.2" fill="#ea580c" stroke="#9a3412" stroke-width="0.25" />`;
    case "obstacle-road":
      return [
        `<rect x="${x - 4.2}" y="${y - 0.85}" width="8.4" height="1.7" fill="#e2e8f0" stroke="#94a3b8" stroke-width="0.2" />`,
        `<line x1="${x - 3.8}" y1="${y}" x2="${x + 3.8}" y2="${y}" stroke="#ffffff" stroke-width="0.2" stroke-dasharray="1.0 0.9" />`,
      ].join("");
    case "obstacle-alley":
      return `<rect x="${x - 4.2}" y="${y - 0.55}" width="8.4" height="1.1" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="0.18" />`;
    case "uprating-bongkar":
      return `<line x1="${x - 4.0}" y1="${y}" x2="${x + 4.0}" y2="${y}" stroke="#dc2626" stroke-width="0.5" stroke-dasharray="1.4 0.9" />`;
    case "uprating-konduktor":
      return `<line x1="${x - 4.0}" y1="${y}" x2="${x + 4.0}" y2="${y}" stroke="#1d4ed8" stroke-width="0.5" stroke-dasharray="1.4 0.9" />`;
    case "uprating-tiang":
      return [
        `<circle cx="${x}" cy="${y}" r="1.2" fill="#ffffff" stroke="#c2410c" stroke-width="0.45" />`,
        svgPoly([[x + 2.0, y - 1.6], [x + 2.9, y - 0.3], [x + 1.1, y - 0.3]], `fill="#c2410c"`),
      ].join("");
    case "obstacle-fence":
      return [
        `<line x1="${x - 4.0}" y1="${y}" x2="${x + 4.0}" y2="${y}" stroke="#78350f" stroke-width="0.75" />`,
        `<line x1="${x - 3.8}" y1="${y}" x2="${x + 3.8}" y2="${y}" stroke="#fde68a" stroke-width="0.3" stroke-dasharray="0.9 0.7" />`,
      ].join("");
  }
}

export function renderVectorSceneToSvgString(scene: VectorSchematicScene): string {
  const PW = scene.pageWidthMm;
  const PH = scene.pageHeightMm;
  const M = scene.outerMarginMm;
  const pt2mm = (pt: number) => +(pt * 0.3528).toFixed(3);

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PW} ${PH}" width="100%" height="100%" style="font-family: Arial, Helvetica, sans-serif; background:#ffffff;">`
  );
  parts.push(
    `<defs><clipPath id="draw-area-clip"><rect x="${scene.drawArea.x - 1}" y="${scene.drawArea.y - 1}" width="${scene.drawArea.w + 2}" height="${scene.drawArea.h + 2}" /></clipPath></defs>`
  );

  // Page background & official UP3 Kupang sheet chrome (double border, footer legend, data, & Kop)
  parts.push(`<rect x="0" y="0" width="${PW}" height="${PH}" fill="#ffffff" />`);
  renderKupangSheetChrome(
    createSvgCanvasAdapter(parts, escXml, wrapTextByWidthMm, clipTextByWidthMm),
    scene,
    (row, cx, cy, cw, ch) => {
      parts.push(legendSymbolToSvg(row, cx, cy, cw, ch));
    }
  );

  // Clipped Drawing Content
  parts.push(`<g clip-path="url(#draw-area-clip)">`);

  const svgCv = createSvgCanvasAdapter(parts, escXml, wrapTextByWidthMm, clipTextByWidthMm);
  const svgHalo: HaloTextFn = (t, x, y, sz, c, b, al) => {
    parts.push(svgTextWithHalo(t, x, y, sz, c, b, 0, al ?? "center"));
  };

  // Obstacles
  scene.obstacles.forEach((obs) => {
    if (obs.kind === "fence") {
      drawVectorFence(svgCv, svgHalo, obs, scene.drawArea);
    } else if (obs.kind === "road" || obs.kind === "alley") {
      const pts = obs.points || [];
      if (pts.length < 2) return;
      const rw = obs.roadWidth || 3;
      const isRoad = obs.kind === "road";
      const ptsStr = pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
      parts.push(
        `<polyline points="${ptsStr}" fill="none" stroke="${isRoad ? "#94a3b8" : "#cbd5e1"}" stroke-width="${(rw + (isRoad ? 0.30 : 0.18)).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" />`
      );
      parts.push(
        `<polyline points="${ptsStr}" fill="none" stroke="${isRoad ? "#e2e8f0" : "#f1f5f9"}" stroke-width="${rw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" />`
      );
      if (isRoad && rw >= 1.7) {
        parts.push(
          `<polyline points="${ptsStr}" fill="none" stroke="#ffffff" stroke-width="0.22" stroke-dasharray="1.4 1.3" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
      if (obs.label) {
        const midIdx = Math.floor((pts.length - 1) / 2);
        const pA = pts[midIdx];
        const pB = pts[midIdx + 1] || pA;
        const da = scene.drawArea;
        const lx = Math.max(da.x + 10, Math.min(da.x + da.w - 10, (pA.x + pB.x) / 2));
        const ly = Math.max(da.y + 4, Math.min(da.y + da.h - 4, (pA.y + pB.y) / 2));
        parts.push(svgTextWithHalo(obs.label, lx, ly, 4.6, "#475569", true));
      }
    } else if (obs.kind === "building" && obs.x !== undefined && obs.y !== undefined) {
      const w = obs.width || 16;
      const h = obs.height || 10;
      const rot = obs.rotationDeg || 0;
      const base = obs.color || "#ea580c";
      const ridgeInset = Math.min(3.5, w * 0.22);
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, obs.x!, obs.y!);
      parts.push(svgPoly([tPt(-w / 2, -h / 2), tPt(w / 2, -h / 2), tPt(w / 2 - ridgeInset, 0), tPt(-w / 2 + ridgeInset, 0)], `fill="${adjustColorBrightness(base, 12)}"`));
      parts.push(svgPoly([tPt(-w / 2 + ridgeInset, 0), tPt(w / 2 - ridgeInset, 0), tPt(w / 2, h / 2), tPt(-w / 2, h / 2)], `fill="${adjustColorBrightness(base, -22)}"`));
      parts.push(svgPoly([tPt(-w / 2, -h / 2), tPt(-w / 2 + ridgeInset, 0), tPt(-w / 2, h / 2)], `fill="${adjustColorBrightness(base, -6)}"`));
      parts.push(svgPoly([tPt(w / 2, -h / 2), tPt(w / 2, h / 2), tPt(w / 2 - ridgeInset, 0)], `fill="${adjustColorBrightness(base, -14)}"`));
      const r1 = tPt(-w / 2 + ridgeInset, 0);
      const r2 = tPt(w / 2 - ridgeInset, 0);
      parts.push(`<line x1="${r1[0].toFixed(2)}" y1="${r1[1].toFixed(2)}" x2="${r2[0].toFixed(2)}" y2="${r2[1].toFixed(2)}" stroke="#ffffff" stroke-width="0.4" />`);
      parts.push(svgPoly([tPt(-w / 2, -h / 2), tPt(w / 2, -h / 2), tPt(w / 2, h / 2), tPt(-w / 2, h / 2)], `fill="none" stroke="${adjustColorBrightness(base, -40)}" stroke-width="0.3"`));
      if (obs.label) {
        parts.push(svgTextWithHalo(obs.label, obs.x, obs.y, 5.2, "#0f172a", true));
      }
    }
  });

  // Edges
  scene.edges.forEach((edge) => {
    if (edge.pts.length < 2) return;
    const ptsStr = edge.pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
    const dashAttr = edge.dashPatternMm ? ` stroke-dasharray="${edge.dashPatternMm[0]} ${edge.dashPatternMm[1]}"` : "";
    parts.push(
      `<polyline points="${ptsStr}" fill="none" stroke="${escXml(edge.stroke)}" stroke-width="${edge.strokeWidthMm}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} />`
    );
  });

  // Schoors & Arrester/Grounding
  scene.nodes.forEach((node) => {
    const r = node.radiusMm;
    if (node.schoor) {
      const rot = node.schoor.rotationDeg || 0;
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, node.x, node.y);
      if (node.schoor.jenis === "Treck") {
        const a = tPt(0, -r);
        const b = tPt(0, -r - 4.8);
        parts.push(`<line x1="${a[0].toFixed(2)}" y1="${a[1].toFixed(2)}" x2="${b[0].toFixed(2)}" y2="${b[1].toFixed(2)}" stroke="${SPARK_ASSET_COLORS.SCHOOR.treck}" stroke-width="0.45" />`);
        parts.push(svgPoly([b, tPt(-0.85, -r - 3.0), tPt(0.85, -r - 3.0)], `fill="${SPARK_ASSET_COLORS.SCHOOR.treck}"`));
      } else if (node.schoor.jenis === "Druck") {
        const a = tPt(0, -r - 1.6);
        const b = tPt(0, -r - 5.2);
        parts.push(`<line x1="${a[0].toFixed(2)}" y1="${a[1].toFixed(2)}" x2="${b[0].toFixed(2)}" y2="${b[1].toFixed(2)}" stroke="${SPARK_ASSET_COLORS.SCHOOR.druck}" stroke-width="0.45" />`);
        parts.push(svgPoly([tPt(0, -r - 0.1), tPt(-0.85, -r - 1.8), tPt(0.85, -r - 1.8)], `fill="${SPARK_ASSET_COLORS.SCHOOR.druck}"`));
      } else if (node.schoor.jenis === "Kontramast") {
        const a = tPt(0, -r);
        const b = tPt(0, -r - 2.9);
        parts.push(`<line x1="${a[0].toFixed(2)}" y1="${a[1].toFixed(2)}" x2="${b[0].toFixed(2)}" y2="${b[1].toFixed(2)}" stroke="${SPARK_ASSET_COLORS.SCHOOR.kontramast}" stroke-width="0.38" stroke-dasharray="1.0 0.65" />`);
        const anc = tPt(0, -r - 3.9);
        const ancR = r * 0.52;
        parts.push(`<circle cx="${anc[0].toFixed(2)}" cy="${anc[1].toFixed(2)}" r="${ancR.toFixed(2)}" fill="#ffffff" stroke="${SPARK_ASSET_COLORS.SCHOOR.kontramast}" stroke-width="0.38" />`);
        const c1 = tPt(0, -r - 3.9 - ancR);
        const c2 = tPt(0, -r - 6.5);
        parts.push(`<line x1="${c1[0].toFixed(2)}" y1="${c1[1].toFixed(2)}" x2="${c2[0].toFixed(2)}" y2="${c2[1].toFixed(2)}" stroke="${SPARK_ASSET_COLORS.SCHOOR.kontramast}" stroke-width="0.38" />`);
        parts.push(svgPoly([c2, tPt(-0.7, -r - 5.2), tPt(0.7, -r - 5.2)], `fill="${SPARK_ASSET_COLORS.SCHOOR.kontramast}"`));
      }
    }

    if (node.groundingKind) {
      const rot = node.groundingAngleDeg || 0;
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, node.x, node.y);
      const p0 = tPt(0, -r);
      const p1 = tPt(0, -r - 2.3);
      parts.push(`<line x1="${p0[0].toFixed(2)}" y1="${p0[1].toFixed(2)}" x2="${p1[0].toFixed(2)}" y2="${p1[1].toFixed(2)}" stroke="#0f172a" stroke-width="0.32" />`);
      if (node.groundingKind === "arrester") {
        const b1a = tPt(-1.3, -r - 2.3), b1b = tPt(1.3, -r - 2.3);
        const b2a = tPt(-0.85, -r - 3.0), b2b = tPt(0.85, -r - 3.0);
        const b3a = tPt(-0.4, -r - 3.7), b3b = tPt(0.4, -r - 3.7);
        parts.push(`<line x1="${b1a[0].toFixed(2)}" y1="${b1a[1].toFixed(2)}" x2="${b1b[0].toFixed(2)}" y2="${b1b[1].toFixed(2)}" stroke="#0f172a" stroke-width="0.32" />`);
        parts.push(`<line x1="${b2a[0].toFixed(2)}" y1="${b2a[1].toFixed(2)}" x2="${b2b[0].toFixed(2)}" y2="${b2b[1].toFixed(2)}" stroke="#0f172a" stroke-width="0.32" />`);
        parts.push(`<line x1="${b3a[0].toFixed(2)}" y1="${b3a[1].toFixed(2)}" x2="${b3b[0].toFixed(2)}" y2="${b3b[1].toFixed(2)}" stroke="#0f172a" stroke-width="0.32" />`);
      } else {
        const g1a = tPt(-1.2, -r - 2.3), g1b = tPt(1.2, -r - 2.3);
        const g2a = tPt(-0.75, -r - 2.9), g2b = tPt(0.75, -r - 2.9);
        parts.push(`<line x1="${g1a[0].toFixed(2)}" y1="${g1a[1].toFixed(2)}" x2="${g1b[0].toFixed(2)}" y2="${g1b[1].toFixed(2)}" stroke="#0f172a" stroke-width="0.32" />`);
        parts.push(`<line x1="${g2a[0].toFixed(2)}" y1="${g2a[1].toFixed(2)}" x2="${g2b[0].toFixed(2)}" y2="${g2b[1].toFixed(2)}" stroke="#0f172a" stroke-width="0.32" />`);
      }
    }
  });

  // Pole, Gardu, and Box APP Symbols
  scene.nodes.forEach((node) => {
    const r = node.radiusMm;
    const fill = node.isExisting ? "#111827" : "#ffffff";
    const border = node.isBaja ? SPARK_ASSET_COLORS.POLE.borderBaja : SPARK_ASSET_COLORS.POLE.borderBeton;
    const strokeW = node.isLast && !node.isExisting ? 0.58 : 0.42;

    if (node.isStartPoint && (node.kind === "pole" || node.kind === "gardu" || node.kind === "box-app")) {
      parts.push(
        `<circle cx="${node.x.toFixed(2)}" cy="${node.y.toFixed(2)}" r="${(r + 0.9).toFixed(2)}" fill="none" stroke="#059669" stroke-width="0.42" stroke-dasharray="1.0 0.7" />`
      );
    }

    if (node.kind === "pole") {
      if (node.isTerminasi || node.isJointing) {
        const s = r * 1.45;
        if (node.isTerminasi) {
          parts.push(
            svgPoly(
              [
                [node.x, node.y - s],
                [node.x + s, node.y],
                [node.x, node.y + s],
                [node.x - s, node.y],
              ],
              `fill="${fill}" stroke="${border}" stroke-width="${strokeW}"`
            )
          );
        } else {
          const octPts: [number, number][] = Array.from({ length: 8 }, (_, i) => {
            const a = ((i * 45 - 22.5) * Math.PI) / 180;
            return [node.x + s * Math.cos(a), node.y + s * Math.sin(a)];
          });
          parts.push(svgPoly(octPts, `fill="${fill}" stroke="${border}" stroke-width="${strokeW}"`));
        }
        const txtCol = node.isExisting ? "#ffffff" : border;
        parts.push(
          `<text x="${node.x.toFixed(2)}" y="${(node.y + 0.1).toFixed(2)}" font-size="${pt2mm(5.0)}" font-weight="700" fill="${txtCol}" text-anchor="middle" dominant-baseline="central">${escXml(node.isTerminasi ? node.terminasiLabel || "T" : "J")}</text>`
        );
      } else {
        if (node.isLast && !node.isExisting) {
          parts.push(
            `<circle cx="${node.x.toFixed(2)}" cy="${node.y.toFixed(2)}" r="${(r + 0.65).toFixed(2)}" fill="none" stroke="${SPARK_ASSET_COLORS.POLE.lastAccentRing}" stroke-width="0.35" stroke-dasharray="0.9 0.6" />`
          );
        }
        parts.push(
          `<circle cx="${node.x.toFixed(2)}" cy="${node.y.toFixed(2)}" r="${r.toFixed(2)}" fill="${fill}" stroke="${node.isExisting ? "#111827" : border}" stroke-width="${strokeW}" />`
        );
      }
    } else if (node.kind === "gardu") {
      const offX = node.offsetXMm || 0;
      const offY = node.offsetYMm || 0;
      if (Math.abs(offX) > 0.2 || Math.abs(offY) > 0.2) {
        parts.push(
          `<line x1="${node.x.toFixed(2)}" y1="${node.y.toFixed(2)}" x2="${(node.x + offX).toFixed(2)}" y2="${(node.y + offY).toFixed(2)}" stroke="${SPARK_ASSET_COLORS.GARDU.stroke}" stroke-width="0.35" stroke-dasharray="0.9 0.7" />`
        );
        parts.push(
          `<circle cx="${node.x.toFixed(2)}" cy="${node.y.toFixed(2)}" r="0.7" fill="${SPARK_ASSET_COLORS.GARDU.stroke}" />`
        );
      }
      const gx = node.x + offX;
      const gy = node.y + offY;
      const rot = node.rotationDeg || 0;
      const tPt = (lx: number, ly: number) => rotatePoint(lx, ly, rot, gx, gy);
      const grdStroke = node.upratingTrafo
        ? SPARK_ASSET_COLORS.GARDU.upratingStroke
        : node.garduStatus === "Existing"
        ? SPARK_ASSET_COLORS.GARDU.existingStroke
        : SPARK_ASSET_COLORS.GARDU.stroke;
      const grdFill = node.upratingTrafo
        ? SPARK_ASSET_COLORS.GARDU.upratingFill
        : node.garduStatus === "Existing"
        ? SPARK_ASSET_COLORS.GARDU.existingFill
        : SPARK_ASSET_COLORS.GARDU.fill;

      const garduPoleFill = node.isExisting || node.garduStatus === "Existing" ? "#111827" : "#ffffff";
      parts.push(
        `<circle cx="${gx.toFixed(2)}" cy="${gy.toFixed(2)}" r="${r.toFixed(2)}" fill="${garduPoleFill}" stroke="#0f172a" stroke-width="0.42" />`
      );
      if (node.garduJenis === "Cantol") {
        const apex = tPt(0, -(r + 3.0));
        const right = tPt(r, -(r - 0.2));
        const left = tPt(-r, -(r - 0.2));
        if (node.upratingTrafo) {
          const tri = getUpratingTrafoTriangles(apex, right, left);
          parts.push(svgPoly(tri.back, `fill="#000000" stroke="#000000" stroke-width="0.35"`));
          parts.push(svgPoly(tri.front, `fill="#ffffff" stroke="#000000" stroke-width="0.45"`));
        } else {
          parts.push(
            svgPoly(
              [apex, right, left],
              `fill="${grdFill}" stroke="${grdStroke}" stroke-width="0.45"`
            )
          );
        }
      } else {
        const secondOffset = -(r * 2 + 0.8);
        const p2 = tPt(secondOffset, 0);
        parts.push(
          `<circle cx="${p2[0].toFixed(2)}" cy="${p2[1].toFixed(2)}" r="${r.toFixed(2)}" fill="${garduPoleFill}" stroke="#0f172a" stroke-width="0.42" />`
        );
        const apex = tPt(secondOffset / 2, -(r + 3.0));
        const right = tPt(r * 0.8, -(r - 0.2));
        const left = tPt(secondOffset - r * 0.8, -(r - 0.2));
        if (node.upratingTrafo) {
          const tri = getUpratingTrafoTriangles(apex, right, left);
          parts.push(svgPoly(tri.back, `fill="#000000" stroke="#000000" stroke-width="0.35"`));
          parts.push(svgPoly(tri.front, `fill="#ffffff" stroke="#000000" stroke-width="0.45"`));
        } else {
          parts.push(
            svgPoly(
              [apex, right, left],
              `fill="${grdFill}" stroke="${grdStroke}" stroke-width="0.45"`
            )
          );
        }
      }
    } else if (node.kind === "box-app") {
      const s = r * 2.1;
      const isPd = node.boxStatus === "Perubahan Daya";
      const appBg = node.isExisting ? "#e2e8f0" : isPd ? "#e0f2fe" : SPARK_ASSET_COLORS.BOX_APP.bg;
      const appBd = node.isExisting ? "#334155" : isPd ? "#0284c7" : SPARK_ASSET_COLORS.BOX_APP.border;
      const appTxt = node.isExisting ? "#0f172a" : isPd ? "#0369a1" : SPARK_ASSET_COLORS.BOX_APP.text;
      parts.push(
        `<rect x="${(node.x - s / 2).toFixed(2)}" y="${(node.y - s / 2).toFixed(2)}" width="${s.toFixed(2)}" height="${s.toFixed(2)}" fill="${appBg}" stroke="${appBd}" stroke-width="0.45" />`
      );
      if (isPd) {
        parts.push(
          `<rect x="${(node.x - s * 0.34).toFixed(2)}" y="${(node.y - s * 0.36).toFixed(2)}" width="${(s * 0.68).toFixed(2)}" height="${(s * 0.22).toFixed(2)}" fill="#f59e0b" />`
        );
      }
      parts.push(
        `<text x="${node.x.toFixed(2)}" y="${(node.y + 0.25).toFixed(2)}" font-size="${pt2mm(4.4)}" font-weight="700" fill="${appTxt}" text-anchor="middle" dominant-baseline="central">${isPd ? "PD" : "APP"}</text>`
      );
    }
  });

  // Note Callout Leader Lines & Anchors (underneath text labels)
  (scene.noteCallouts || []).forEach((nc) => {
    const { arrow } = computeNoteCalloutGeom(nc);
    if (arrow) {
      parts.push(`<line x1="${arrow.bx.toFixed(2)}" y1="${arrow.by.toFixed(2)}" x2="${arrow.baseX.toFixed(2)}" y2="${arrow.baseY.toFixed(2)}" stroke="#ffffff" stroke-width="0.75" />`);
      parts.push(`<line x1="${arrow.bx.toFixed(2)}" y1="${arrow.by.toFixed(2)}" x2="${arrow.baseX.toFixed(2)}" y2="${arrow.baseY.toFixed(2)}" stroke="${escXml(nc.borderHex)}" stroke-width="0.38" />`);
      parts.push(svgPoly(arrow.polyPts, `fill="${escXml(nc.borderHex)}"`));
    }
    parts.push(`<circle cx="${nc.anchorX.toFixed(2)}" cy="${nc.anchorY.toFixed(2)}" r="0.9" fill="${escXml(nc.badgeBgHex)}" stroke="#ffffff" stroke-width="0.28" />`);
  });

  // Span Labels
  scene.spanLabels.forEach((sl) => {
    parts.push(svgTextWithHalo(sl.text, sl.midX, sl.midY, sl.fontSizePt, sl.color, true, sl.angleDeg, "center"));
  });

  // Node Labels & Leader Lines
  scene.nodeLabels.forEach((lbl) => {
    if (lbl.leader) {
      parts.push(
        `<line x1="${lbl.leader.x1.toFixed(2)}" y1="${lbl.leader.y1.toFixed(2)}" x2="${lbl.leader.x2.toFixed(2)}" y2="${lbl.leader.y2.toFixed(2)}" stroke="#94a3b8" stroke-width="0.2" stroke-dasharray="0.8 0.6" />`
      );
    }
    const totalH = lbl.lines.reduce((acc, ln) => acc + ln.fontSizePt * 0.42, 0);
    let curY = lbl.y - totalH / 2;
    lbl.lines.forEach((ln) => {
      const lineH = ln.fontSizePt * 0.42;
      const midY = curY + lineH / 2;
      if (ln.segments && ln.segments.length > 0) {
        const weight = ln.bold ? "700" : "400";
        const anchor = lbl.align === "left" ? "start" : lbl.align === "right" ? "end" : "middle";
        const tspansHalo = ln.segments.map((s) => `<tspan>${escXml(s.text)}</tspan>`).join("");
        const tspansFill = ln.segments.map((s) => `<tspan fill="${escXml(s.color)}">${escXml(s.text)}</tspan>`).join("");
        parts.push(
          `<text x="${lbl.x.toFixed(2)}" y="${midY.toFixed(2)}" font-size="${pt2mm(ln.fontSizePt)}" font-weight="${weight}" text-anchor="${anchor}" dominant-baseline="central" fill="none" stroke="#ffffff" stroke-width="0.55" stroke-linejoin="round">${tspansHalo}</text>` +
            `<text x="${lbl.x.toFixed(2)}" y="${midY.toFixed(2)}" font-size="${pt2mm(ln.fontSizePt)}" font-weight="${weight}" text-anchor="${anchor}" dominant-baseline="central">${tspansFill}</text>`
        );
      } else {
        parts.push(svgTextWithHalo(ln.text, lbl.x, midY, ln.fontSizePt, ln.color, !!ln.bold, 0, lbl.align));
      }
      curY += lineH;
    });
  });

  // Start & End GPS Labels
  scene.gpsLabels.forEach((gps) => {
    const totalH = gps.lines.reduce((acc, ln) => acc + ln.fontSizePt * 0.42, 0);
    let curY = gps.y - totalH / 2;
    gps.lines.forEach((ln) => {
      const lineH = ln.fontSizePt * 0.42;
      parts.push(svgTextWithHalo(ln.text, gps.x, curY + lineH / 2, ln.fontSizePt, ln.color, false, 0, gps.align));
      curY += lineH;
    });
  });

  // Simbol pendukung (garis, panah, kotak, elips) & box catatan skematik
  drawVectorAnnotations(svgCv, svgHalo, scene.annotations || []);

  // Note Callout Boxes
  (scene.noteCallouts || []).forEach((nc) => {
    const { bw, bh, badgeW, clippedTarget, lineH } = computeNoteCalloutGeom(nc);

    parts.push(`<rect x="${nc.box.x1.toFixed(2)}" y="${nc.box.y1.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" rx="0.9" ry="0.9" fill="${escXml(nc.bgHex)}" stroke="${escXml(nc.borderHex)}" stroke-width="0.38" />`);

    parts.push(`<rect x="${(nc.box.x1 + 1.4).toFixed(2)}" y="${(nc.box.y1 + 1.1).toFixed(2)}" width="${badgeW.toFixed(2)}" height="2.5" rx="0.6" ry="0.6" fill="${escXml(nc.badgeBgHex)}" />`);
    parts.push(`<text x="${(nc.box.x1 + 1.4 + badgeW / 2).toFixed(2)}" y="${(nc.box.y1 + 2.35).toFixed(2)}" font-size="${pt2mm(4.4)}" font-weight="700" fill="#ffffff" text-anchor="middle" dominant-baseline="central">${escXml(nc.badgeText)}</text>`);

    let curY = nc.box.y1 + 4.4;
    if (clippedTarget) {
      parts.push(`<text x="${(nc.box.x1 + 1.6).toFixed(2)}" y="${(curY + 0.8).toFixed(2)}" font-size="${pt2mm(4.3)}" font-weight="700" fill="${escXml(nc.textHex)}" text-anchor="start" dominant-baseline="central">${escXml(clippedTarget)}</text>`);
      curY += 2.1;
    }

    nc.lines.forEach((ln) => {
      parts.push(`<text x="${(nc.box.x1 + 1.6).toFixed(2)}" y="${(curY + lineH * 0.5).toFixed(2)}" font-size="${pt2mm(nc.fontSizePt)}" font-weight="700" fill="#0f172a" text-anchor="start" dominant-baseline="central">${escXml(ln)}</text>`);
      curY += lineH;
    });
  });

  parts.push(`</g>`);
  parts.push(`</svg>`);
  return parts.join("");
}

export async function exportVectorSceneToPng(
  scene: VectorSchematicScene,
  filename: string,
  widthPx = 3508,
  heightPx = 2480
): Promise<void> {
  await exportSvgStringToPng(renderVectorSceneToSvgString(scene), filename, widthPx, heightPx);
}

/** Rasterisasi string SVG halaman A4 (dari renderer vektor) menjadi PNG lalu unduh. */
export async function exportSvgStringToPng(
  svgString: string,
  filename: string,
  widthPx = 3508,
  heightPx = 2480
): Promise<void> {
  const svgWithSize = svgString.replace(
    /width="100%" height="100%"/,
    `width="${widthPx}" height="${heightPx}"`
  );
  const blob = new Blob([svgWithSize], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Gagal merender SVG ke gambar PNG."));
      image.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = widthPx;
    canvas.height = heightPx;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context tidak tersedia.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, widthPx, heightPx);
    ctx.drawImage(img, 0, 0, widthPx, heightPx);

    const pngUrl = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = pngUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    URL.revokeObjectURL(url);
  }
}
