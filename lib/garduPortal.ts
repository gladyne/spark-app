import type { GarduConfig } from "../types/spark";
import type { SchematicNode } from "../types/schematic";
import { haversineMeters } from "./geo";

/**
 * Geometri tampilan Gardu Portal (2 tiang).
 *
 * Tiang ke-2 portal tidak punya koordinat sendiri: ia digambar di samping tiang induk,
 * mengikuti rotasi gardu. Cabang/jaringan yang tersambung ke gardu bisa memilih keluar dari
 * Tiang 1 (tiang induk, default) atau Tiang 2 — pilihan ini HANYA untuk gambar
 * (koordinat & RAB tetap di tiang induk).
 */

/** Jarak antar-tepi dua tiang portal di peta (px), sama dengan buildGarduSvg. */
export const PORTAL_MAP_GAP_PX = 6;
/** Jarak antar-tepi dua tiang portal di PDF (mm), sama dengan renderer vektor. */
export const PORTAL_PDF_GAP_MM = 0.8;
/** Toleransi ujung cabang dianggap tersambung di gardu (meter). */
export const PORTAL_BRANCH_TOL_M = 3;

export function garduRotationDeg(g?: Pick<GarduConfig, "rotationDeg" | "orientasi">): number {
  if (!g) return 0;
  if (typeof g.rotationDeg === "number") return g.rotationDeg;
  return g.orientasi === "Vertikal" ? 90 : 0;
}

/** Vektor dari pusat tiang induk ke pusat Tiang 2 (koordinat layar, y ke bawah). */
export function portalPole2Offset(rotDeg: number, centerDistance: number): { dx: number; dy: number } {
  const rad = (rotDeg * Math.PI) / 180;
  return { dx: -centerDistance * Math.cos(rad), dy: -centerDistance * Math.sin(rad) };
}

export interface PortalHostRef {
  layerId: number;
  poleIdx: number;
  pos: [number, number];
  rotDeg: number;
  isLast: boolean;
}

/** Semua Gardu Portal pada daftar layer. */
export function collectPortalHosts(
  layers: { id: number; poles: [number, number][]; gardus?: Record<number, GarduConfig> }[]
): PortalHostRef[] {
  const out: PortalHostRef[] = [];
  for (const l of layers) {
    for (const [k, g] of Object.entries(l.gardus || {})) {
      if (!g || g.jenis !== "Portal") continue;
      const idx = Number(k);
      const pos = l.poles[idx];
      if (!pos) continue;
      out.push({ layerId: l.id, poleIdx: idx, pos, rotDeg: garduRotationDeg(g), isLast: idx === l.poles.length - 1 });
    }
  }
  return out;
}

export function findPortalHostAt(
  hosts: PortalHostRef[],
  pt: [number, number],
  excludeLayerId?: number
): PortalHostRef | undefined {
  let best: PortalHostRef | undefined;
  let bestD = PORTAL_BRANCH_TOL_M;
  for (const h of hosts) {
    if (excludeLayerId !== undefined && h.layerId === excludeLayerId) continue;
    const d = haversineMeters(h.pos[0], h.pos[1], pt[0], pt[1]);
    if (d <= bestD) {
      bestD = d;
      best = h;
    }
  }
  return best;
}

export interface GarduBranchRef {
  layerId: number;
  label: string;
  end: "start" | "end";
  tiang2: boolean;
}

/** Jaringan lain yang ujungnya tersambung di gardu pada `pos` (untuk pilihan Tiang 1 / Tiang 2). */
export function findBranchesAtGardu(
  layers: {
    id: number;
    label: string;
    poles: [number, number][];
    line: [number, number][];
    garduTiang2?: { start?: boolean; end?: boolean };
  }[],
  hostLayerId: number,
  pos: [number, number]
): GarduBranchRef[] {
  const out: GarduBranchRef[] = [];
  for (const l of layers) {
    if (l.id === hostLayerId) continue;
    const coords = l.line && l.line.length >= 2 ? l.line : l.poles;
    if (coords.length < 2) continue;
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (haversineMeters(first[0], first[1], pos[0], pos[1]) <= PORTAL_BRANCH_TOL_M) {
      out.push({ layerId: l.id, label: l.label, end: "start", tiang2: Boolean(l.garduTiang2?.start) });
    }
    if (haversineMeters(last[0], last[1], pos[0], pos[1]) <= PORTAL_BRANCH_TOL_M) {
      out.push({ layerId: l.id, label: l.label, end: "end", tiang2: Boolean(l.garduTiang2?.end) });
    }
  }
  return out;
}

/** Jarak pusat tiang induk ke Tiang 2 portal di kanvas skematik (px): poleSize 17 + gap 3, sama dengan renderGarduSvg. */
export const PORTAL_SCHEMATIC_POLE_DIST_PX = 20;

/** Titik ujung kabel pada node skematik: Tiang 2 bila dipilih & node adalah Gardu Portal, selain itu pusat node. */
export function schematicEdgeEndPoint(
  node: Pick<SchematicNode, "x" | "y" | "type" | "garduJenis" | "rotationDeg" | "offsetX" | "offsetY">,
  useTiang2?: boolean
): { x: number; y: number } {
  if (!useTiang2 || node.type !== "gardu" || (node.garduJenis || "Portal") !== "Portal") {
    return { x: node.x, y: node.y };
  }
  const o = portalPole2Offset(node.rotationDeg || 0, PORTAL_SCHEMATIC_POLE_DIST_PX);
  return { x: node.x + (node.offsetX || 0) + o.dx, y: node.y + (node.offsetY || 0) + o.dy };
}

/** Mode traves Gardu Portal: 1 = satu traves (A1/B3), 2 = traves per tiang. */
export function getPortalTravesMode(g?: Pick<GarduConfig, "portalTraves" | "pole2Konstruksi"> | null): 1 | 2 {
  if (!g) return 1;
  if (g.portalTraves === 1 || g.portalTraves === 2) return g.portalTraves;
  return g.pole2Konstruksi ? 2 : 1;
}

/** Keterangan singkat susunan traves untuk label gambar, mis. "2 Traves (T2: B3)". */
export function getPortalTravesLabel(
  g?: Pick<GarduConfig, "jenis" | "portalTraves" | "pole2Konstruksi"> | null
): string {
  if (!g || g.jenis !== "Portal") return "";
  const mode = getPortalTravesMode(g);
  if (mode === 2) return `2 Traves (T2: ${g.pole2Konstruksi || "= T1"})`;
  return g.portalTraves === 1 ? "1 Traves" : "";
}
