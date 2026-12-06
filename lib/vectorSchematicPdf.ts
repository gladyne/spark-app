import type { jsPDF } from "jspdf";
import type {
  SchematicData,
  SchematicNode,
  SchematicEdge,
  SchematicObstacle,
  SurveyFormData,
} from "../types/schematic";
import type {
  NetworkLayer,
  GarduConfig,
  SchoorConfig,
  Connection,
  JunctionInfo,
  PoleData,
} from "../types/spark";
import type { PoleTypeResult } from "./computePoleData";
import type { LayerStat } from "../components/modals/RekapModal";
import { haversineMeters } from "./geo";
import { getLayerColor } from "./layerColors";
import { SPARK_ASSET_COLORS, getCableStyle, getNodeLabelConfig } from "./assetStyles";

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
  | "box-app"
  | "obstacle-building"
  | "obstacle-road"
  | "obstacle-alley";

export interface VectorLegendRow {
  simbolType: VectorSymbolType;
  simbolCode?: string;
  uraian: string;
  vol: string;
  sat: string;
}

export interface VectorObstacleItem {
  kind: "building" | "road" | "alley";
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
}

export interface VectorTextLine {
  text: string;
  color: string;
  fontSizePt: number;
  bold?: boolean;
}

export interface VectorPlacedLabel {
  x: number;
  y: number;
  lines: VectorTextLine[];
  align: "left" | "center" | "right";
  leader?: { x1: number; y1: number; x2: number; y2: number };
  box: RectBox;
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
  offsetSide?: number;
  gardus?: Record<number, GarduConfig>;
  schoors?: Record<number, SchoorConfig>;
  poleData?: PoleData[];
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
  kopOverrides?: Partial<VectorKopMeta>;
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
  kopMeta: VectorKopMeta,
  legendRows: VectorLegendRow[]
): {
  kopRect: { x: number; y: number; w: number; h: number };
  legendRect: { x: number; y: number; w: number; h: number; rowH: number; headerH: number };
  drawArea: { x: number; y: number; w: number; h: number };
} {
  const kopRect = { x: 6, y: 6, w: 142, h: 52 };

  const headerH = 6.5;
  const maxLegendRows = Math.max(1, legendRows.length);
  // Fit neatly above drawing area; compress rowH slightly if many rows
  const targetMaxH = 64;
  const idealRowH = 6.0;
  const rowH = Math.max(4.4, Math.min(idealRowH, (targetMaxH - headerH) / maxLegendRows));
  const legendH = headerH + legendRows.length * rowH;

  const legendRect = {
    x: 154,
    y: 10,
    w: 131,
    h: legendH,
    rowH,
    headerH,
  };

  const topZoneBottom = Math.max(kopRect.y + kopRect.h, legendRect.y + legendRect.h);
  const drawTop = topZoneBottom + 5;
  const drawBottom = 201;

  const drawArea = {
    x: 10,
    y: drawTop,
    w: 277,
    h: Math.max(70, drawBottom - drawTop),
  };

  return { kopRect, legendRect, drawArea };
}

function readCachedKopFromStorage(): Partial<VectorKopMeta> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem("spark_schematic_v1");
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const k = parsed?.kop || {};
    const sk = parsed?.surveyData?.kop || {};
    const pers = sk?.persetujuan || [];
    return {
      unitHeader: k.unit ? `PT. PLN (PERSERO) UIW NTT ${k.unit.toUpperCase()}` : undefined,
      disurveyOleh: k.disurveyOleh || pers?.[0]?.nama || "",
      tglSurvey: k.tglSurvey || sk.tanggal || "",
      diperiksaOleh: k.diperiksaOleh || pers?.[1]?.nama || "",
      tglPeriksa: k.tglPeriksa || "",
      disetujuiOleh: k.disetujuiOleh || pers?.[2]?.nama || "",
      tglSetuju: k.tglSetuju || "",
      customLogoUrl: parsed?.surveyData?.customLogoUrl,
    };
  } catch {
    return {};
  }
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
  SKTR: "NFA2X",
};

export function buildSceneFromMapExport(input: MapVectorExportInput): VectorSchematicScene {
  const cachedKop = readCachedKopFromStorage();
  const kopMeta: VectorKopMeta = {
    unitHeader: input.kopOverrides?.unitHeader || cachedKop.unitHeader || "PT. PLN (PERSERO) UIW NTT UP3 KUPANG",
    ulpName: input.kopOverrides?.ulpName || "ULP KUPANG",
    projectTitle: (input.projectTitle || "GAMBAR RENCANA JARINGAN DISTRIBUSI").toUpperCase(),
    disurveyOleh: input.kopOverrides?.disurveyOleh ?? cachedKop.disurveyOleh ?? "",
    tglSurvey: input.kopOverrides?.tglSurvey ?? cachedKop.tglSurvey ?? "",
    diperiksaOleh: input.kopOverrides?.diperiksaOleh ?? cachedKop.diperiksaOleh ?? "",
    tglPeriksa: input.kopOverrides?.tglPeriksa ?? cachedKop.tglPeriksa ?? "",
    disetujuiOleh: input.kopOverrides?.disetujuiOleh ?? cachedKop.disetujuiOleh ?? "",
    tglSetuju: input.kopOverrides?.tglSetuju ?? cachedKop.tglSetuju ?? "",
    paperSizeLabel: "A4",
    pageLabel: "GAMBAR : 1 / 1",
    customLogoUrl: input.kopOverrides?.customLogoUrl ?? cachedKop.customLogoUrl,
  };

  const junctions = input.junctions || [];
  const connections = input.connections || [];

  // Suppressed branch poles at junctions (identical to SavedLayersRenderer)
  const suppressedKeys = new Set<string>();
  const hostJunctionKeys = new Set<string>();
  for (const j of junctions) {
    suppressedKeys.add(`${j.branchLayerId}-${j.branchPoleIdx}`);
    hostJunctionKeys.add(`${j.hostLayerId}-${j.hostPoleIdx}`);
  }

  // Build Legend / BOM Rows accurately from layers + stats
  const legendRows: VectorLegendRow[] = [];

  // 1. Poles summary by status + material + height
  const poleGroups = new Map<string, { isExisting: boolean; isBaja: boolean; count: number; desc: string }>();
  input.layers.forEach((l) => {
    const isExist = l.statusJaringan === "Existing";
    const mat = (l.materialTiang || input.materialTiang || "Beton").toLowerCase().includes("baja")
      ? "Baja"
      : "Beton";
    const tinggi = l.tinggiTiang || input.tinggiTiang || (l.jenisJaringan.includes("SKUTR") ? 9 : 12);
    const isKt = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    if (isKt) return;

    let visibleCount = 0;
    l.poles.forEach((_, idx) => {
      if (!suppressedKeys.has(`${l.id}-${idx}`)) visibleCount++;
    });
    if (visibleCount === 0) return;

    const desc = isExist
      ? `Tiang Existing (${mat})`
      : `Tiang Rencana ${mat} ${tinggi}m`;
    const key = `${isExist ? "EX" : "RN"}_${mat}_${tinggi}`;
    const prev = poleGroups.get(key);
    if (prev) prev.count += visibleCount;
    else poleGroups.set(key, { isExisting: isExist, isBaja: mat === "Baja", count: visibleCount, desc });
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
    const isExist = l.statusJaringan === "Existing";
    const jj = l.jenisJaringan || input.jenisJaringan || "SUTM";
    const condName = l.kondukturJenis || CONDUCTOR_NAME_MAP[jj] || "AAACS";
    const size = l.kondukturUkuran || input.kondukturUkuran || 70;

    let simbolType: VectorSymbolType = "kabel-rencana-tm";
    if (isExist) {
      simbolType = jj.includes("TR") || jj.includes("SKUTR") ? "kabel-existing-tr" : "kabel-existing";
    } else if (jj === "SKUTM") simbolType = "kabel-skutm";
    else if (jj === "SKTM") simbolType = "kabel-sktm";
    else if (jj === "SKTR") simbolType = "kabel-sktr";
    else if (jj.includes("SKUTR") && !isExist) simbolType = "kabel-skutr-perluasan";
    else if (jj.includes("SKUTR") || jj.includes("SUTR")) simbolType = "kabel-rencana-tr";

    const desc = isExist
      ? `Konduktor Existing ${condName} ${size}MM`
      : `Renc. ${jj} ${condName} ${size}MM`;
    const key = `${isExist ? "EX" : "RN"}_${jj}_${condName}_${size}`;
    const prev = cableGroups.get(key);
    if (prev) prev.totalLenM += lenM;
    else cableGroups.set(key, { simbolType, desc, totalLenM: lenM });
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
  let arresterCount = 0;
  let groundingCount = 0;

  input.layers.forEach((l) => {
    const isArresterNet = l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM";
    l.poles.forEach((_, idx) => {
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;
      const pt = l.poleTypes[idx];
      const code = pt?.short || "A1";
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
      }

      const pd = l.poleData?.[idx] ?? (l.id === -1 ? input.poleData?.[idx] : undefined);
      if (pd?.isGrounded) {
        if (isArresterNet) arresterCount++;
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

  if (treckCount > 0) legendRows.push({ simbolType: "schoor-treck", uraian: "Treck Schoor", vol: String(treckCount), sat: "SET" });
  if (druckCount > 0) legendRows.push({ simbolType: "schoor-druck", uraian: "Druck Schoor", vol: String(druckCount), sat: "SET" });
  if (kontramastCount > 0) legendRows.push({ simbolType: "schoor-kontramast", uraian: "Kontramast", vol: String(kontramastCount), sat: "SET" });
  if (arresterCount > 0) legendRows.push({ simbolType: "arrester", uraian: "Lightning Arrester (LA)", vol: String(arresterCount), sat: "SET" });
  if (groundingCount > 0) legendRows.push({ simbolType: "grounding", uraian: "Grounding / Pembumian", vol: String(groundingCount), sat: "SET" });
  if (garduPortalCount > 0) legendRows.push({ simbolType: "gardu-portal", uraian: "Gardu Portal", vol: String(garduPortalCount), sat: "UNIT" });
  if (garduCantolCount > 0) legendRows.push({ simbolType: "gardu-cantol", uraian: "Gardu Cantol", vol: String(garduCantolCount), sat: "UNIT" });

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
  const poleRadiusMm = minSegPaperMm < 8 ? Math.max(1.25, minSegPaperMm * 0.18) : 1.9;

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

  input.layers.forEach((l) => {
    const lineCoords = l.line && l.line.length >= 2 ? l.line : l.poles;
    if (lineCoords.length < 2) return;

    const isExist = l.statusJaringan === "Existing";
    const lc = getLayerColor(l.jenisJaringan, l.statusJaringan);
    const isDash = l.jenisJaringan === "SKUTR";
    const isKT = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";

    const pts = lineCoords.map((p) => project(p[0], p[1]));

    // Check if this layer shares segments with an earlier layer
    let sharedOverlapIdx = 0;
    for (let i = 0; i < l.poles.length - 1; i++) {
      const a = coordKey(l.poles[i]);
      const b = coordKey(l.poles[i + 1]);
      const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;
      const seen = spanOverlapCounts.get(pairKey) || 0;
      if (seen > sharedOverlapIdx) sharedOverlapIdx = seen;
      spanOverlapCounts.set(pairKey, seen + 1);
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
      const shifted: { x: number; y: number }[] = basePts.map((pt, idx) => {
        const pPrev = basePts[Math.max(0, idx - 1)];
        const pNext = basePts[Math.min(basePts.length - 1, idx + 1)];
        const dx = pNext.x - pPrev.x;
        const dy = pNext.y - pPrev.y;
        const len = Math.hypot(dx, dy) || 1;
        return {
          x: pt.x + (-dy / len) * perpOffsetMm,
          y: pt.y + (dx / len) * perpOffsetMm,
        };
      });
      edges.push({ pts: shifted, stroke, strokeWidthMm: widthMm, dashPatternMm: dash });
    };

    const layerShift = sharedOverlapIdx > 0 ? (sharedOverlapIdx % 2 === 1 ? 0.55 : -0.55) : 0;

    if (isKT) {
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
  const placedBoxes: RectBox[] = [];

  interface NodeMeta {
    nodeItem: VectorNodeItem;
    lat: number;
    lng: number;
    labelLines: VectorTextLine[];
    isEndpoint: boolean;
    neighbors: { x: number; y: number }[];
  }
  const nodeMetas: NodeMeta[] = [];

  input.layers.forEach((l) => {
    const isExist = l.statusJaringan === "Existing";
    const isBaja = (l.materialTiang || input.materialTiang || "Beton").toLowerCase().includes("baja");
    const isKT = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    const isSkutm = l.jenisJaringan === "SKUTM";
    const isArresterNet = l.jenisJaringan.includes("SUTM") || isSkutm;
    const projectedPoles = l.poles.map((p) => project(p[0], p[1]));

    l.poles.forEach((pos, idx) => {
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;

      const pt = projectedPoles[idx];
      const isLast = idx === l.poles.length - 1;
      const isHost = hostJunctionKeys.has(`${l.id}-${idx}`);
      const kShort = l.poleTypes[idx]?.short || (isLast || idx === 0 ? "A3 Pole" : "A1");

      const grd = l.gardus?.[idx] ?? (l.id === -1 ? input.gardus?.[idx] : undefined);
      const sch = l.schoors?.[idx] ?? (l.id === -1 ? input.effectiveSchoors?.[idx] : undefined);
      const pd = l.poleData?.[idx] ?? (l.id === -1 ? input.poleData?.[idx] : undefined);

      const isSkutmTrm = isSkutm && (kShort === "Trm" || kShort === "2xTrm");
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

      let groundingKind: VectorNodeItem["groundingKind"] | undefined;
      let groundingAngleDeg: number | undefined;
      if (pd?.isGrounded || isSkutmTrm) {
        groundingKind = isArresterNet ? "arrester" : "grounding";
        const pA = idx > 0 ? projectedPoles[idx - 1] : pt;
        const pB = idx < projectedPoles.length - 1 ? projectedPoles[idx + 1] : pt;
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const bearingSvg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
        groundingAngleDeg = bearingSvg + ((l.offsetSide ?? 4) >= 0 ? 90 : -90);
      }

      const offScale = 0.22; // px map offset to crisp mm
      const nodeItem: VectorNodeItem = {
        id: `map_${l.id}_${idx}`,
        x: pt.x,
        y: pt.y,
        kind: grd ? "gardu" : "pole",
        isExisting: isExist,
        isBaja,
        isLast,
        isTerminasi,
        terminasiLabel: isSkutmTrm && kShort === "2xTrm" ? "2T" : "T",
        isJointing,
        radiusMm: poleRadiusMm,
        garduJenis: grd?.jenis,
        rotationDeg: grd ? (typeof grd.rotationDeg === "number" ? grd.rotationDeg : grd.orientasi === "Vertikal" ? 90 : 0) : 0,
        offsetXMm: grd?.offsetX ? grd.offsetX * offScale : 0,
        offsetYMm: grd?.offsetY ? grd.offsetY * offScale : 0,
        schoor: schoorSpec,
        groundingKind,
        groundingAngleDeg,
      };
      nodes.push(nodeItem);
      poleCircles.push({ x: pt.x, y: pt.y, r: poleRadiusMm + (isLast ? 0.5 : 0) });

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
      if (kShort) {
        labelLines.push({
          text: isHost && !kShort.includes("Branch") ? "A3 Branch" : kShort,
          color: isExist ? "#0f172a" : "#c2410c",
          fontSizePt: 6.2,
          bold: true,
        });
      }
      if (grd) {
        labelLines.push({
          text: `Gardu ${grd.jenis} ${grd.trafo}`,
          color: "#7e22ce",
          fontSizePt: 5.5,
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
        neighbors,
      });
    });
  });

  // ── Place Span Distance Labels ──
  const spanLabels: VectorSpanLabel[] = [];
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

    const candOffsets = [offsetDist, -offsetDist];
    let chosenX = midX + nx * offsetDist;
    let chosenY = midY + ny * offsetDist;
    let chosenBox: RectBox = {
      x1: chosenX - wMm / 2,
      y1: chosenY - hMm / 2,
      x2: chosenX + wMm / 2,
      y2: chosenY + hMm / 2,
    };

    for (const off of candOffsets) {
      const cx = midX + nx * off;
      const cy = midY + ny * off;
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
      const hitsPlaced = placedBoxes.some((pb) => boxesOverlap(box, pb, 0.4));

      if (!outOfBounds && !hitsPole && !hitsPlaced) {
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

  // ── Place Start & End GPS Coordinates (Like Reference PDF) ──
  const gpsLabels: VectorPlacedLabel[] = [];
  const endpointMetas = nodeMetas.filter((m) => m.isEndpoint);
  // Deduplicate very close endpoint coords
  const emittedGpsCoords: { x: number; y: number }[] = [];

  for (const ep of endpointMetas) {
    if (emittedGpsCoords.some((c) => Math.hypot(c.x - ep.nodeItem.x, c.y - ep.nodeItem.y) < 5)) {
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
    edges,
    spanLabels,
    nodes,
    nodeLabels,
    gpsLabels,
  };
}

// ─── Scene Builder 2: From Schematic Mode (Manual or Map-Synced) ──────────────

export function buildSceneFromSchematicData(
  schematic: SchematicData,
  surveyData?: SurveyFormData,
  kopOverrides?: Partial<VectorKopMeta>
): VectorSchematicScene {
  const { nodes: rawNodes = [], edges: rawEdges = [], obstacles: rawObstacles = [], kop } = schematic;
  const sKop = surveyData?.kop;
  const pers = sKop?.persetujuan || [];

  const unitRaw = kop?.unit || "UP3 KUPANG - ULP KUPANG";
  const unitParts = unitRaw.split(/[-–]/).map((s) => s.trim()).filter(Boolean);
  const ulpName =
    kopOverrides?.ulpName ||
    (unitParts.length > 1 ? unitParts[unitParts.length - 1].toUpperCase() : "ULP KUPANG");

  const kopMeta: VectorKopMeta = {
    unitHeader: kopOverrides?.unitHeader || "PT. PLN (PERSERO) UIW NTT UP3 KUPANG",
    ulpName,
    projectTitle: (
      kopOverrides?.projectTitle ||
      sKop?.namaPekerjaan ||
      kop?.namaPekerjaan ||
      "GAMBAR SKEMATIK JARINGAN DISTRIBUSI"
    ).toUpperCase(),
    disurveyOleh: kopOverrides?.disurveyOleh ?? (kop?.disurveyOleh || pers[0]?.nama || ""),
    tglSurvey: kopOverrides?.tglSurvey ?? (kop?.tglSurvey || sKop?.tanggal || ""),
    diperiksaOleh: kopOverrides?.diperiksaOleh ?? (kop?.diperiksaOleh || pers[1]?.nama || ""),
    tglPeriksa: kopOverrides?.tglPeriksa ?? (kop?.tglPeriksa || ""),
    disetujuiOleh: kopOverrides?.disetujuiOleh ?? (kop?.disetujuiOleh || pers[2]?.nama || ""),
    tglSetuju: kopOverrides?.tglSetuju ?? (kop?.tglSetuju || ""),
    paperSizeLabel: "A4",
    pageLabel: kopOverrides?.pageLabel || `GAMBAR : ${sKop?.halaman || "1 / 1"}`,
    customLogoUrl: kopOverrides?.customLogoUrl ?? surveyData?.customLogoUrl,
  };

  // Build Legend Rows directly from SchematicData
  const legendRows: VectorLegendRow[] = [];

  // 1. Tiang Existing
  const existPoles = rawNodes.filter((n) => n.type === "tiang-existing");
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
  const planPoles = rawNodes.filter(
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

  const { kopRect, legendRect, drawArea } = buildTopChrome(kopMeta, legendRows);

  if (rawNodes.length === 0 && rawObstacles.length === 0) {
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
    if (o.obstacleType === "building") {
      const hw = (o.width || 80) / 2 + 15;
      const hh = (o.height || 50) / 2 + 15;
      minX = Math.min(minX, o.x - hw);
      maxX = Math.max(maxX, o.x + hw);
      minY = Math.min(minY, o.y - hh);
      maxY = Math.max(maxY, o.y + hh);
    } else if (o.points && o.points.length > 0) {
      o.points.forEach((p) => {
        minX = Math.min(minX, p.x - 20);
        maxX = Math.max(maxX, p.x + 20);
        minY = Math.min(minY, p.y - 20);
        maxY = Math.max(maxY, p.y + 20);
      });
    }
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
    const rw = Math.max(1.5, (o.roadWidth || (o.obstacleType === "road" ? 24 : 10)) * pxToMm);
    if (o.label && pts.length >= 2) {
      const midIdx = Math.floor((pts.length - 1) / 2);
      const pA = pts[midIdx];
      const pB = pts[midIdx + 1] || pA;
      const mx = (pA.x + pB.x) / 2;
      const my = (pA.y + pB.y) / 2;
      const lw = estimateTextWidthMm(o.label, 5.5, true);
      placedBoxes.push({ x1: mx - lw / 2, y1: my - 1.5, x2: mx + lw / 2, y2: my + 1.5 });
    }
    return {
      kind: o.obstacleType,
      points: pts,
      roadWidth: rw,
      label: o.label,
    };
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
    const p1 = toMm(fn.x, fn.y);
    const p2 = toMm(tn.x, tn.y);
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
    const isExist = n.type === "tiang-existing";
    const isBaja = (n.materialTiang || "Beton").toLowerCase().includes("baja");
    const isLast = n.posisiTiang === "Ujung";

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
      rotationDeg: n.rotationDeg || 0,
      offsetXMm: offXMm,
      offsetYMm: offYMm,
      schoor,
      groundingKind: n.hasArrester ? "arrester" : n.hasGrounding ? "grounding" : undefined,
      groundingAngleDeg,
      boxKva: n.boxKva,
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
    if (cfg.primaryText) {
      lines.push({ text: cfg.primaryText, color: cfg.primaryColor, fontSizePt: 6.2, bold: true });
    }
    if (cfg.garduText) {
      lines.push({ text: cfg.garduText, color: "#7e22ce", fontSizePt: 5.5, bold: true });
    }
    if (cfg.trafoText) {
      lines.push({
        text: cfg.trafoText,
        color: cfg.garduText ? "#7e22ce" : "#1e3a8a",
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
    if (n.lat !== undefined && n.lng !== undefined && (nbs.length <= 1 || n.posisiTiang === "Ujung")) {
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
  };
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

function drawPlnLogoVector(pdf: jsPDF, x: number, y: number, w: number, h: number) {
  // Yellow rounded square badge
  const badgeH = h * 0.78;
  pdf.setFillColor(250, 204, 21); // #facc15
  pdf.setDrawColor(30, 41, 59);
  pdf.setLineWidth(0.2);
  pdf.rect(x, y, w, badgeH, "FD");

  // Red lightning bolt
  const lx = (u: number) => x + u * w;
  const ly = (v: number) => y + v * badgeH;
  pdf.setFillColor(220, 38, 38);
  pdf.setDrawColor(153, 27, 27);
  pdf.setLineWidth(0.15);
  drawPolygonPdf(
    pdf,
    [
      [lx(0.58), ly(0.08)],
      [lx(0.24), ly(0.52)],
      [lx(0.52), ly(0.52)],
      [lx(0.40), ly(0.92)],
      [lx(0.76), ly(0.45)],
      [lx(0.50), ly(0.45)],
    ],
    "FD"
  );

  // Three blue wave strokes
  pdf.setDrawColor(37, 99, 235);
  pdf.setLineWidth(0.35);
  pdf.line(lx(0.16), ly(0.75), lx(0.84), ly(0.75));
  pdf.line(lx(0.22), ly(0.84), lx(0.78), ly(0.84));
  pdf.line(lx(0.28), ly(0.93), lx(0.72), ly(0.93));

  // PLN text underneath
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(7.5);
  pdf.setTextColor(29, 78, 216);
  pdf.text("PLN", x + w / 2, y + h - 0.6, { align: "center", baseline: "bottom" });
}

function drawLegendSymbolPdf(
  pdf: jsPDF,
  row: VectorLegendRow,
  cx: number,
  cy: number,
  cellW: number,
  cellH: number
) {
  pdf.setLineDashPattern([], 0);
  switch (row.simbolType) {
    case "tiang-existing-beton":
      pdf.setFillColor(17, 24, 39);
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.3);
      pdf.circle(cx, cy, 1.65, "FD");
      break;
    case "tiang-existing-baja":
      pdf.setFillColor(17, 24, 39);
      pdf.setDrawColor(156, 163, 175);
      pdf.setLineWidth(0.45);
      pdf.circle(cx, cy, 1.65, "FD");
      break;
    case "tiang-rencana-beton":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(22, 163, 74);
      pdf.setLineWidth(0.5);
      pdf.circle(cx, cy, 1.65, "FD");
      break;
    case "tiang-rencana-baja":
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(156, 163, 175);
      pdf.setLineWidth(0.5);
      pdf.circle(cx, cy, 1.65, "FD");
      break;
    case "kabel-existing":
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.6);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      break;
    case "kabel-existing-tr":
      pdf.setDrawColor(17, 24, 39);
      pdf.setLineWidth(0.55);
      pdf.setLineDashPattern([1.6, 1.1], 0);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "kabel-rencana-tm":
      pdf.setDrawColor(37, 99, 235);
      pdf.setLineWidth(0.65);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      break;
    case "kabel-rencana-tr":
      pdf.setDrawColor(21, 128, 61);
      pdf.setLineWidth(0.55);
      pdf.setLineDashPattern([1.6, 1.1], 0);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "kabel-skutr-perluasan":
      pdf.setDrawColor(37, 99, 235);
      pdf.setLineWidth(0.55);
      pdf.setLineDashPattern([1.6, 1.1], 0);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "kabel-skutm":
      pdf.setDrawColor(124, 58, 237);
      pdf.setLineWidth(0.65);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      break;
    case "kabel-sktm":
      pdf.setDrawColor(180, 83, 9);
      pdf.setLineWidth(0.9);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      break;
    case "kabel-sktr":
      pdf.setDrawColor(21, 128, 61);
      pdf.setLineWidth(0.75);
      pdf.line(cx - 5.5, cy, cx + 5.5, cy);
      break;
    case "konstruksi-box": {
      const bw = Math.min(cellW - 4, 12.5);
      const bh = Math.min(cellH - 1.4, 4.4);
      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.25);
      pdf.rect(cx - bw / 2, cy - bh / 2, bw, bh, "FD");
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(5.5);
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
      pdf.setFillColor(51, 65, 85);
      pdf.rect(cx - 4.5, cy - 1.3, 9.0, 2.6, "F");
      pdf.setDrawColor(255, 255, 255);
      pdf.setLineWidth(0.3);
      pdf.setLineDashPattern([1.2, 0.9], 0);
      pdf.line(cx - 4, cy, cx + 4, cy);
      pdf.setLineDashPattern([], 0);
      break;
    case "obstacle-alley":
      pdf.setFillColor(203, 213, 225);
      pdf.rect(cx - 4.5, cy - 0.9, 9.0, 1.8, "F");
      break;
  }
}

export async function renderVectorSchematicToPdf(
  scene: VectorSchematicScene
): Promise<jsPDF> {
  const { jsPDF: JsPDFCtor } = await import("jspdf");
  const pdf = new JsPDFCtor({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const PW = scene.pageWidthMm;
  const PH = scene.pageHeightMm;
  const M = scene.outerMarginMm;

  // Clean pure white page background
  pdf.setFillColor(255, 255, 255);
  pdf.rect(0, 0, PW, PH, "F");

  // 1. Thick Outer Engineering Border
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.95);
  pdf.rect(M, M, PW - 2 * M, PH - 2 * M, "S");

  // 2. Top-Left Kop Box
  const kr = scene.kopRect;
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.45);
  pdf.rect(kr.x, kr.y, kr.w, kr.h, "FD");

  const row1H = 16.5;
  const row2H = 12.5;
  const row3Start = kr.y + row1H + row2H;

  pdf.line(kr.x, kr.y + row1H, kr.x + kr.w, kr.y + row1H);
  pdf.line(kr.x, row3Start, kr.x + kr.w, row3Start);

  // PLN Logo
  drawPlnLogoVector(pdf, kr.x + 3.5, kr.y + 1.5, 9.5, 13.5);

  // Header Org Text
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.8);
  pdf.setTextColor(15, 23, 42);
  pdf.text(scene.kop.unitHeader, kr.x + kr.w * 0.52, kr.y + 6.8, { align: "center" });
  pdf.setFontSize(8.2);
  pdf.text(scene.kop.ulpName, kr.x + kr.w * 0.52, kr.y + 11.8, { align: "center" });

  // Custom or secondary emblem (right side of Kop header)
  if (scene.kop.customLogoUrl && scene.kop.customLogoUrl.startsWith("data:image")) {
    try {
      pdf.addImage(scene.kop.customLogoUrl, kr.x + kr.w - 20, kr.y + 1.8, 17, 13);
    } catch {
      // Ignore invalid image data
    }
  } else {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(11);
    pdf.setTextColor(29, 78, 216);
    pdf.text("OP", kr.x + kr.w - 13, kr.y + 9.5, { align: "center" });
    pdf.setDrawColor(234, 88, 12);
    pdf.setLineWidth(0.6);
    pdf.line(kr.x + kr.w - 7.5, kr.y + 4.5, kr.x + kr.w - 6, kr.y + 11.5);
  }

  // Row 2: Project Title
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8.2);
  pdf.setTextColor(15, 23, 42);
  const titleLines = pdf.splitTextToSize(scene.kop.projectTitle, kr.w - 8).slice(0, 2);
  const titleY =
    titleLines.length === 1
      ? kr.y + row1H + row2H / 2
      : kr.y + row1H + 4.5;
  pdf.text(titleLines, kr.x + kr.w / 2, titleY, { align: "center", baseline: "middle" });

  // Row 3..6: Signers, Tanggal, Paraf, A4, GAMBAR
  const colTglX = kr.x + 76;
  const colParafX = kr.x + 92;
  const colPaperX = kr.x + 108;
  const colPageX = kr.x + 119;
  const subHeadH = 5.0;
  const signRowH = (kr.y + kr.h - (row3Start + subHeadH)) / 3;

  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.4);
  pdf.line(colTglX, row3Start, colTglX, kr.y + kr.h);
  pdf.line(colParafX, row3Start, colParafX, kr.y + kr.h);
  pdf.line(colPaperX, row3Start, colPaperX, kr.y + kr.h);
  pdf.line(colPageX, row3Start, colPageX, kr.y + kr.h);

  // Horizontal lines across signer section
  pdf.line(kr.x, row3Start + subHeadH, colPaperX, row3Start + subHeadH);
  pdf.line(kr.x, row3Start + subHeadH + signRowH, colPageX + (kr.x + kr.w - colPageX), row3Start + subHeadH + signRowH);
  pdf.line(kr.x, row3Start + subHeadH + signRowH * 2, colPaperX, row3Start + subHeadH + signRowH * 2);

  // Sub-header labels
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(7.0);
  pdf.setTextColor(15, 23, 42);
  pdf.text("Tanggal", (colTglX + colParafX) / 2, row3Start + subHeadH / 2, { align: "center", baseline: "middle" });
  pdf.text("Paraf", (colParafX + colPaperX) / 2, row3Start + subHeadH / 2, { align: "center", baseline: "middle" });

  // A4 & GAMBAR
  pdf.setFontSize(10);
  pdf.text(scene.kop.paperSizeLabel, (colPaperX + colPageX) / 2, row3Start + (subHeadH + signRowH) / 2, {
    align: "center",
    baseline: "middle",
  });
  pdf.setFontSize(7.5);
  pdf.text(scene.kop.pageLabel, (colPageX + kr.x + kr.w) / 2, row3Start + (subHeadH + signRowH) / 2, {
    align: "center",
    baseline: "middle",
  });

  // 3 Signer Rows
  const signRows = [
    { role: "Disurvey / Digambar", name: scene.kop.disurveyOleh, tgl: scene.kop.tglSurvey },
    { role: "Diperiksa", name: scene.kop.diperiksaOleh, tgl: scene.kop.tglPeriksa },
    { role: "Disetujui", name: scene.kop.disetujuiOleh, tgl: scene.kop.tglSetuju },
  ];
  signRows.forEach((sr, idx) => {
    const ry = row3Start + subHeadH + idx * signRowH + signRowH / 2;
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.0);
    pdf.text(sr.role, kr.x + 2.5, ry, { baseline: "middle" });
    pdf.text(":", kr.x + 31, ry, { baseline: "middle" });
    pdf.setFont("helvetica", "bold");
    if (sr.name) {
      const clipped = pdf.splitTextToSize(sr.name.toUpperCase(), colTglX - (kr.x + 34))[0];
      pdf.text(clipped, kr.x + 33.5, ry, { baseline: "middle" });
    }
    if (sr.tgl) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(6.2);
      pdf.text(sr.tgl, (colTglX + colParafX) / 2, ry, { align: "center", baseline: "middle" });
    }
  });

  // 3. Top-Right Legend / BOM Table
  const lr = scene.legendRect;
  const colSimW = 19;
  const colUaiW = 78;
  const colVolW = 17;
  const colSatW = lr.w - colSimW - colUaiW - colVolW;

  const xSim = lr.x;
  const xUai = xSim + colSimW;
  const xVol = xUai + colUaiW;
  const xSat = xVol + colVolW;

  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.35);
  pdf.rect(lr.x, lr.y, lr.w, lr.h, "FD");

  // Header row
  pdf.line(lr.x, lr.y + lr.headerH, lr.x + lr.w, lr.y + lr.headerH);
  pdf.line(xUai, lr.y, xUai, lr.y + lr.h);
  pdf.line(xVol, lr.y, xVol, lr.y + lr.h);
  pdf.line(xSat, lr.y, xSat, lr.y + lr.h);

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(6.8);
  pdf.setTextColor(15, 23, 42);
  const hy = lr.y + lr.headerH / 2;
  pdf.text("SIMBOL", xSim + colSimW / 2, hy, { align: "center", baseline: "middle" });
  pdf.text("U  R  A  I  A  N", xUai + colUaiW / 2, hy, { align: "center", baseline: "middle" });
  pdf.text("VOL", xVol + colVolW / 2, hy, { align: "center", baseline: "middle" });
  pdf.text("SAT", xSat + colSatW / 2, hy, { align: "center", baseline: "middle" });

  scene.legendRows.forEach((row, idx) => {
    const ryTop = lr.y + lr.headerH + idx * lr.rowH;
    const ryMid = ryTop + lr.rowH / 2;
    if (idx > 0) {
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.25);
      pdf.line(lr.x, ryTop, lr.x + lr.w, ryTop);
    }

    drawLegendSymbolPdf(pdf, row, xSim + colSimW / 2, ryMid, colSimW, lr.rowH);

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(lr.rowH < 5.0 ? 5.8 : 6.4);
    pdf.setTextColor(15, 23, 42);
    const clippedDesc = pdf.splitTextToSize(row.uraian, colUaiW - 4)[0];
    pdf.text(clippedDesc, xUai + 2, ryMid, { baseline: "middle" });

    pdf.setFont("helvetica", "bold");
    pdf.text(row.vol, xVol + colVolW / 2, ryMid, { align: "center", baseline: "middle" });
    pdf.setFont("helvetica", "normal");
    pdf.text(row.sat, xSat + colSatW / 2, ryMid, { align: "center", baseline: "middle" });
  });

  // 4. Drawing Content (Clipped cleanly inside drawArea)
  pdf.saveGraphicsState();
  pdf.rect(scene.drawArea.x - 1, scene.drawArea.y - 1, scene.drawArea.w + 2, scene.drawArea.h + 2, null);
  pdf.clip();
  pdf.discardPath();

  // 4a. Obstacles (Roads, Alleys, Buildings)
  scene.obstacles.forEach((obs) => {
    if (obs.kind === "road" || obs.kind === "alley") {
      const pts = obs.points || [];
      if (pts.length < 2) return;
      const rw = obs.roadWidth || 3;
      const isRoad = obs.kind === "road";
      pdf.setLineCap("round");
      pdf.setLineJoin("round");

      // Outer curb
      setDrawRgb(pdf, isRoad ? "#1e293b" : "#94a3b8");
      pdf.setLineWidth(rw + (isRoad ? 0.7 : 0.4));
      for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);

      // Asphalt surface
      setDrawRgb(pdf, isRoad ? "#334155" : "#cbd5e1");
      pdf.setLineWidth(rw);
      for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);

      // Highway center dashed white line
      if (isRoad) {
        pdf.setDrawColor(255, 255, 255);
        pdf.setLineWidth(0.45);
        pdf.setLineDashPattern([2.2, 1.6], 0);
        for (let i = 1; i < pts.length; i++) pdf.line(pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
        pdf.setLineDashPattern([], 0);
      }

      if (obs.label) {
        const midIdx = Math.floor((pts.length - 1) / 2);
        const pA = pts[midIdx];
        const pB = pts[midIdx + 1] || pA;
        drawTextWithHalo(pdf, obs.label, (pA.x + pB.x) / 2, (pA.y + pB.y) / 2, 5.4, "#0f172a", true);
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
    const strokeW = node.isLast ? 0.58 : 0.42;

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

      pdf.setFillColor(255, 255, 255);
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.42);
      pdf.circle(gx, gy, r, "FD");

      if (node.garduJenis === "Cantol") {
        setFillRgb(pdf, SPARK_ASSET_COLORS.GARDU.fill);
        setDrawRgb(pdf, SPARK_ASSET_COLORS.GARDU.stroke);
        pdf.setLineWidth(0.45);
        drawPolygonPdf(
          pdf,
          [tPt(0, -(r + 3.0)), tPt(r, -(r - 0.2)), tPt(-r, -(r - 0.2))],
          "FD"
        );
      } else {
        const secondOffset = -(r * 2 + 0.8);
        const p2 = tPt(secondOffset, 0);
        pdf.setFillColor(255, 255, 255);
        pdf.setDrawColor(15, 23, 42);
        pdf.setLineWidth(0.42);
        pdf.circle(p2[0], p2[1], r, "FD");

        setFillRgb(pdf, SPARK_ASSET_COLORS.GARDU.fill);
        setDrawRgb(pdf, SPARK_ASSET_COLORS.GARDU.stroke);
        pdf.setLineWidth(0.45);
        drawPolygonPdf(
          pdf,
          [
            tPt(secondOffset / 2, -(r + 3.0)),
            tPt(r * 0.8, -(r - 0.2)),
            tPt(secondOffset - r * 0.8, -(r - 0.2)),
          ],
          "FD"
        );
      }
    } else if (node.kind === "box-app") {
      const s = r * 2.1;
      setFillRgb(pdf, SPARK_ASSET_COLORS.BOX_APP.bg);
      setDrawRgb(pdf, SPARK_ASSET_COLORS.BOX_APP.border);
      pdf.setLineWidth(0.45);
      pdf.rect(node.x - s / 2, node.y - s / 2, s, s, "FD");
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(4.4);
      setTextRgb(pdf, SPARK_ASSET_COLORS.BOX_APP.text);
      pdf.text("APP", node.x, node.y + 0.2, { align: "center", baseline: "middle" });
    }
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
      drawTextWithHalo(pdf, ln.text, lbl.x, curY + lineH / 2, ln.fontSizePt, ln.color, !!ln.bold, 0, lbl.align);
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

  pdf.restoreGraphicsState();
  return pdf;
}

export async function exportVectorSceneToPdf(
  scene: VectorSchematicScene,
  filename: string
): Promise<void> {
  const pdf = await renderVectorSchematicToPdf(scene);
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

function plnLogoToSvg(x: number, y: number, w: number, h: number): string {
  const badgeH = h * 0.78;
  const lx = (u: number) => +(x + u * w).toFixed(2);
  const ly = (v: number) => +(y + v * badgeH).toFixed(2);
  return [
    `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${badgeH.toFixed(2)}" fill="#facc15" stroke="#1e293b" stroke-width="0.2" />`,
    svgPoly(
      [
        [lx(0.58), ly(0.08)],
        [lx(0.24), ly(0.52)],
        [lx(0.52), ly(0.52)],
        [lx(0.4), ly(0.92)],
        [lx(0.76), ly(0.45)],
        [lx(0.5), ly(0.45)],
      ],
      `fill="#dc2626" stroke="#991b1b" stroke-width="0.15"`
    ),
    `<line x1="${lx(0.16)}" y1="${ly(0.75)}" x2="${lx(0.84)}" y2="${ly(0.75)}" stroke="#2563eb" stroke-width="0.35" />`,
    `<line x1="${lx(0.22)}" y1="${ly(0.84)}" x2="${lx(0.78)}" y2="${ly(0.84)}" stroke="#2563eb" stroke-width="0.35" />`,
    `<line x1="${lx(0.28)}" y1="${ly(0.93)}" x2="${lx(0.72)}" y2="${ly(0.93)}" stroke="#2563eb" stroke-width="0.35" />`,
    `<text x="${(x + w / 2).toFixed(2)}" y="${(y + h - 0.5).toFixed(2)}" font-size="${(7.5 * 0.3528).toFixed(3)}" font-weight="700" fill="#1d4ed8" text-anchor="middle" dominant-baseline="auto">PLN</text>`,
  ].join("");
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
  switch (row.simbolType) {
    case "tiang-existing-beton":
      return `<circle cx="${x}" cy="${y}" r="1.65" fill="#111827" stroke="#111827" stroke-width="0.3" />`;
    case "tiang-existing-baja":
      return `<circle cx="${x}" cy="${y}" r="1.65" fill="#111827" stroke="#9ca3af" stroke-width="0.45" />`;
    case "tiang-rencana-beton":
      return `<circle cx="${x}" cy="${y}" r="1.65" fill="#ffffff" stroke="#16a34a" stroke-width="0.5" />`;
    case "tiang-rencana-baja":
      return `<circle cx="${x}" cy="${y}" r="1.65" fill="#ffffff" stroke="#9ca3af" stroke-width="0.5" />`;
    case "kabel-existing":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#111827" stroke-width="0.6" />`;
    case "kabel-existing-tr":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#111827" stroke-width="0.55" stroke-dasharray="1.6 1.1" />`;
    case "kabel-rencana-tm":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#2563eb" stroke-width="0.65" />`;
    case "kabel-rencana-tr":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#15803d" stroke-width="0.55" stroke-dasharray="1.6 1.1" />`;
    case "kabel-skutr-perluasan":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#2563eb" stroke-width="0.55" stroke-dasharray="1.6 1.1" />`;
    case "kabel-skutm":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#7c3aed" stroke-width="0.65" />`;
    case "kabel-sktm":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#b45309" stroke-width="0.9" />`;
    case "kabel-sktr":
      return `<line x1="${x - 5.5}" y1="${y}" x2="${x + 5.5}" y2="${y}" stroke="#15803d" stroke-width="0.75" />`;
    case "konstruksi-box": {
      const bw = Math.min(cellW - 4, 12.5);
      const bh = Math.min(cellH - 1.4, 4.4);
      const fs = +(5.5 * 0.3528).toFixed(3);
      return [
        `<rect x="${(x - bw / 2).toFixed(2)}" y="${(y - bh / 2).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" fill="#ffffff" stroke="#0f172a" stroke-width="0.25" />`,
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
        `<rect x="${x - 4.5}" y="${y - 1.3}" width="9.0" height="2.6" fill="#334155" />`,
        `<line x1="${x - 4}" y1="${y}" x2="${x + 4}" y2="${y}" stroke="#ffffff" stroke-width="0.3" stroke-dasharray="1.2 0.9" />`,
      ].join("");
    case "obstacle-alley":
      return `<rect x="${x - 4.5}" y="${y - 0.9}" width="9.0" height="1.8" fill="#cbd5e1" />`;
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

  // Page background & thick outer border
  parts.push(`<rect x="0" y="0" width="${PW}" height="${PH}" fill="#ffffff" />`);
  parts.push(
    `<rect x="${M}" y="${M}" width="${PW - 2 * M}" height="${PH - 2 * M}" fill="none" stroke="#0f172a" stroke-width="0.95" />`
  );

  // Top-Left Kop Box
  const kr = scene.kopRect;
  const row1H = 16.5;
  const row2H = 12.5;
  const row3Start = kr.y + row1H + row2H;

  parts.push(
    `<rect x="${kr.x}" y="${kr.y}" width="${kr.w}" height="${kr.h}" fill="#ffffff" stroke="#0f172a" stroke-width="0.45" />`
  );
  parts.push(
    `<line x1="${kr.x}" y1="${kr.y + row1H}" x2="${kr.x + kr.w}" y2="${kr.y + row1H}" stroke="#0f172a" stroke-width="0.4" />`
  );
  parts.push(
    `<line x1="${kr.x}" y1="${row3Start}" x2="${kr.x + kr.w}" y2="${row3Start}" stroke="#0f172a" stroke-width="0.4" />`
  );
  parts.push(plnLogoToSvg(kr.x + 3.5, kr.y + 1.5, 9.5, 13.5));

  parts.push(
    `<text x="${(kr.x + kr.w * 0.52).toFixed(2)}" y="${(kr.y + 6.8).toFixed(2)}" font-size="${pt2mm(8.8)}" font-weight="700" fill="#0f172a" text-anchor="middle">${escXml(scene.kop.unitHeader)}</text>`
  );
  parts.push(
    `<text x="${(kr.x + kr.w * 0.52).toFixed(2)}" y="${(kr.y + 11.8).toFixed(2)}" font-size="${pt2mm(8.2)}" font-weight="700" fill="#0f172a" text-anchor="middle">${escXml(scene.kop.ulpName)}</text>`
  );

  if (scene.kop.customLogoUrl && scene.kop.customLogoUrl.startsWith("data:image")) {
    parts.push(
      `<image href="${escXml(scene.kop.customLogoUrl)}" x="${(kr.x + kr.w - 20).toFixed(2)}" y="${(kr.y + 1.8).toFixed(2)}" width="17" height="13" preserveAspectRatio="xMidYMid meet" />`
    );
  } else {
    parts.push(
      `<text x="${(kr.x + kr.w - 13).toFixed(2)}" y="${(kr.y + 9.5).toFixed(2)}" font-size="${pt2mm(11)}" font-weight="700" fill="#1d4ed8" text-anchor="middle">OP</text>`
    );
    parts.push(
      `<line x1="${(kr.x + kr.w - 7.5).toFixed(2)}" y1="${(kr.y + 4.5).toFixed(2)}" x2="${(kr.x + kr.w - 6).toFixed(2)}" y2="${(kr.y + 11.5).toFixed(2)}" stroke="#ea580c" stroke-width="0.6" />`
    );
  }

  // Row 2: Project Title
  const titleLines = wrapTextByWidthMm(scene.kop.projectTitle, kr.w - 8, 8.2, true).slice(0, 2);
  const titleStartY = titleLines.length === 1 ? kr.y + row1H + row2H / 2 : kr.y + row1H + 4.5;
  titleLines.forEach((line, idx) => {
    parts.push(
      `<text x="${(kr.x + kr.w / 2).toFixed(2)}" y="${(titleStartY + idx * 4.0).toFixed(2)}" font-size="${pt2mm(8.2)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(line)}</text>`
    );
  });

  // Row 3..6 Signers
  const colTglX = kr.x + 76;
  const colParafX = kr.x + 92;
  const colPaperX = kr.x + 108;
  const colPageX = kr.x + 119;
  const subHeadH = 5.0;
  const signRowH = (kr.y + kr.h - (row3Start + subHeadH)) / 3;

  [colTglX, colParafX, colPaperX, colPageX].forEach((vx) => {
    parts.push(
      `<line x1="${vx}" y1="${row3Start}" x2="${vx}" y2="${kr.y + kr.h}" stroke="#0f172a" stroke-width="0.4" />`
    );
  });
  parts.push(
    `<line x1="${kr.x}" y1="${row3Start + subHeadH}" x2="${colPaperX}" y2="${row3Start + subHeadH}" stroke="#0f172a" stroke-width="0.4" />`
  );
  parts.push(
    `<line x1="${kr.x}" y1="${(row3Start + subHeadH + signRowH).toFixed(2)}" x2="${kr.x + kr.w}" y2="${(row3Start + subHeadH + signRowH).toFixed(2)}" stroke="#0f172a" stroke-width="0.4" />`
  );
  parts.push(
    `<line x1="${kr.x}" y1="${(row3Start + subHeadH + signRowH * 2).toFixed(2)}" x2="${colPaperX}" y2="${(row3Start + subHeadH + signRowH * 2).toFixed(2)}" stroke="#0f172a" stroke-width="0.4" />`
  );

  parts.push(
    `<text x="${((colTglX + colParafX) / 2).toFixed(2)}" y="${(row3Start + subHeadH / 2).toFixed(2)}" font-size="${pt2mm(7.0)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">Tanggal</text>`
  );
  parts.push(
    `<text x="${((colParafX + colPaperX) / 2).toFixed(2)}" y="${(row3Start + subHeadH / 2).toFixed(2)}" font-size="${pt2mm(7.0)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">Paraf</text>`
  );
  parts.push(
    `<text x="${((colPaperX + colPageX) / 2).toFixed(2)}" y="${(row3Start + (subHeadH + signRowH) / 2).toFixed(2)}" font-size="${pt2mm(10)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(scene.kop.paperSizeLabel)}</text>`
  );
  parts.push(
    `<text x="${((colPageX + kr.x + kr.w) / 2).toFixed(2)}" y="${(row3Start + (subHeadH + signRowH) / 2).toFixed(2)}" font-size="${pt2mm(7.5)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(scene.kop.pageLabel)}</text>`
  );

  const signRows = [
    { role: "Disurvey / Digambar", name: scene.kop.disurveyOleh, tgl: scene.kop.tglSurvey },
    { role: "Diperiksa", name: scene.kop.diperiksaOleh, tgl: scene.kop.tglPeriksa },
    { role: "Disetujui", name: scene.kop.disetujuiOleh, tgl: scene.kop.tglSetuju },
  ];
  signRows.forEach((sr, idx) => {
    const ry = +(row3Start + subHeadH + idx * signRowH + signRowH / 2).toFixed(2);
    parts.push(
      `<text x="${(kr.x + 2.5).toFixed(2)}" y="${ry}" font-size="${pt2mm(7.0)}" fill="#0f172a" dominant-baseline="central">${escXml(sr.role)}</text>`
    );
    parts.push(
      `<text x="${(kr.x + 31).toFixed(2)}" y="${ry}" font-size="${pt2mm(7.0)}" fill="#0f172a" dominant-baseline="central">:</text>`
    );
    if (sr.name) {
      const clipped = clipTextByWidthMm(sr.name.toUpperCase(), colTglX - (kr.x + 34), 7.0, true);
      parts.push(
        `<text x="${(kr.x + 33.5).toFixed(2)}" y="${ry}" font-size="${pt2mm(7.0)}" font-weight="700" fill="#0f172a" dominant-baseline="central">${escXml(clipped)}</text>`
      );
    }
    if (sr.tgl) {
      parts.push(
        `<text x="${((colTglX + colParafX) / 2).toFixed(2)}" y="${ry}" font-size="${pt2mm(6.2)}" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(sr.tgl)}</text>`
      );
    }
  });

  // Top-Right Legend / BOM Table
  const lr = scene.legendRect;
  const colSimW = 19;
  const colUaiW = 78;
  const colVolW = 17;
  const colSatW = lr.w - colSimW - colUaiW - colVolW;

  const xSim = lr.x;
  const xUai = xSim + colSimW;
  const xVol = xUai + colUaiW;
  const xSat = xVol + colVolW;

  parts.push(
    `<rect x="${lr.x}" y="${lr.y}" width="${lr.w}" height="${lr.h}" fill="#ffffff" stroke="#0f172a" stroke-width="0.35" />`
  );
  parts.push(
    `<line x1="${lr.x}" y1="${lr.y + lr.headerH}" x2="${lr.x + lr.w}" y2="${lr.y + lr.headerH}" stroke="#0f172a" stroke-width="0.35" />`
  );
  [xUai, xVol, xSat].forEach((vx) => {
    parts.push(`<line x1="${vx}" y1="${lr.y}" x2="${vx}" y2="${lr.y + lr.h}" stroke="#0f172a" stroke-width="0.35" />`);
  });

  const hy = +(lr.y + lr.headerH / 2).toFixed(2);
  parts.push(`<text x="${(xSim + colSimW / 2).toFixed(2)}" y="${hy}" font-size="${pt2mm(6.8)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">SIMBOL</text>`);
  parts.push(`<text x="${(xUai + colUaiW / 2).toFixed(2)}" y="${hy}" font-size="${pt2mm(6.8)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">U  R  A  I  A  N</text>`);
  parts.push(`<text x="${(xVol + colVolW / 2).toFixed(2)}" y="${hy}" font-size="${pt2mm(6.8)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">VOL</text>`);
  parts.push(`<text x="${(xSat + colSatW / 2).toFixed(2)}" y="${hy}" font-size="${pt2mm(6.8)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">SAT</text>`);

  const legFsPt = lr.rowH < 5.0 ? 5.8 : 6.4;
  scene.legendRows.forEach((row, idx) => {
    const ryTop = lr.y + lr.headerH + idx * lr.rowH;
    const ryMid = +(ryTop + lr.rowH / 2).toFixed(2);
    if (idx > 0) {
      parts.push(`<line x1="${lr.x}" y1="${ryTop.toFixed(2)}" x2="${lr.x + lr.w}" y2="${ryTop.toFixed(2)}" stroke="#0f172a" stroke-width="0.25" />`);
    }
    parts.push(legendSymbolToSvg(row, xSim + colSimW / 2, ryMid, colSimW, lr.rowH));
    const clippedDesc = clipTextByWidthMm(row.uraian, colUaiW - 4, legFsPt, false);
    parts.push(`<text x="${(xUai + 2).toFixed(2)}" y="${ryMid}" font-size="${pt2mm(legFsPt)}" fill="#0f172a" dominant-baseline="central">${escXml(clippedDesc)}</text>`);
    parts.push(`<text x="${(xVol + colVolW / 2).toFixed(2)}" y="${ryMid}" font-size="${pt2mm(legFsPt)}" font-weight="700" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(row.vol)}</text>`);
    parts.push(`<text x="${(xSat + colSatW / 2).toFixed(2)}" y="${ryMid}" font-size="${pt2mm(legFsPt)}" fill="#0f172a" text-anchor="middle" dominant-baseline="central">${escXml(row.sat)}</text>`);
  });

  // Clipped Drawing Content
  parts.push(`<g clip-path="url(#draw-area-clip)">`);

  // Obstacles
  scene.obstacles.forEach((obs) => {
    if (obs.kind === "road" || obs.kind === "alley") {
      const pts = obs.points || [];
      if (pts.length < 2) return;
      const rw = obs.roadWidth || 3;
      const isRoad = obs.kind === "road";
      const ptsStr = pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
      parts.push(
        `<polyline points="${ptsStr}" fill="none" stroke="${isRoad ? "#1e293b" : "#94a3b8"}" stroke-width="${(rw + (isRoad ? 0.7 : 0.4)).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" />`
      );
      parts.push(
        `<polyline points="${ptsStr}" fill="none" stroke="${isRoad ? "#334155" : "#cbd5e1"}" stroke-width="${rw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" />`
      );
      if (isRoad) {
        parts.push(
          `<polyline points="${ptsStr}" fill="none" stroke="#ffffff" stroke-width="0.45" stroke-dasharray="2.2 1.6" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
      if (obs.label) {
        const midIdx = Math.floor((pts.length - 1) / 2);
        const pA = pts[midIdx];
        const pB = pts[midIdx + 1] || pA;
        parts.push(svgTextWithHalo(obs.label, (pA.x + pB.x) / 2, (pA.y + pB.y) / 2, 5.4, "#0f172a", true));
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
    const strokeW = node.isLast ? 0.58 : 0.42;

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

      parts.push(
        `<circle cx="${gx.toFixed(2)}" cy="${gy.toFixed(2)}" r="${r.toFixed(2)}" fill="#ffffff" stroke="#0f172a" stroke-width="0.42" />`
      );
      if (node.garduJenis === "Cantol") {
        parts.push(
          svgPoly(
            [tPt(0, -(r + 3.0)), tPt(r, -(r - 0.2)), tPt(-r, -(r - 0.2))],
            `fill="${SPARK_ASSET_COLORS.GARDU.fill}" stroke="${SPARK_ASSET_COLORS.GARDU.stroke}" stroke-width="0.45"`
          )
        );
      } else {
        const secondOffset = -(r * 2 + 0.8);
        const p2 = tPt(secondOffset, 0);
        parts.push(
          `<circle cx="${p2[0].toFixed(2)}" cy="${p2[1].toFixed(2)}" r="${r.toFixed(2)}" fill="#ffffff" stroke="#0f172a" stroke-width="0.42" />`
        );
        parts.push(
          svgPoly(
            [tPt(secondOffset / 2, -(r + 3.0)), tPt(r * 0.8, -(r - 0.2)), tPt(secondOffset - r * 0.8, -(r - 0.2))],
            `fill="${SPARK_ASSET_COLORS.GARDU.fill}" stroke="${SPARK_ASSET_COLORS.GARDU.stroke}" stroke-width="0.45"`
          )
        );
      }
    } else if (node.kind === "box-app") {
      const s = r * 2.1;
      parts.push(
        `<rect x="${(node.x - s / 2).toFixed(2)}" y="${(node.y - s / 2).toFixed(2)}" width="${s.toFixed(2)}" height="${s.toFixed(2)}" fill="${SPARK_ASSET_COLORS.BOX_APP.bg}" stroke="${SPARK_ASSET_COLORS.BOX_APP.border}" stroke-width="0.45" />`
      );
      parts.push(
        `<text x="${node.x.toFixed(2)}" y="${(node.y + 0.2).toFixed(2)}" font-size="${pt2mm(4.4)}" font-weight="700" fill="${SPARK_ASSET_COLORS.BOX_APP.text}" text-anchor="middle" dominant-baseline="central">APP</text>`
      );
    }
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
      parts.push(svgTextWithHalo(ln.text, lbl.x, curY + lineH / 2, ln.fontSizePt, ln.color, !!ln.bold, 0, lbl.align));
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
  const svgString = renderVectorSceneToSvgString(scene);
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
