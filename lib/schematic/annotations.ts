import type { AnnotationShapeKind, SchematicObstacle } from "../../types/schematic";

/** Palet warna garis simbol pendukung (gaya Draw.io). */
export const ANNOTATION_STROKE_COLORS = [
  "#0f172a", // hitam
  "#dc2626", // merah
  "#2563eb", // biru
  "#16a34a", // hijau
  "#ea580c", // oranye
  "#7c3aed", // ungu
];

/** Palet isi kotak/elips. "none" = transparan. */
export const ANNOTATION_FILL_COLORS = ["none", "#ffffff", "#fef9c3", "#fee2e2", "#dbeafe", "#dcfce7"];

/** Palet latar box catatan. "none" = teks saja tanpa box. */
export const NOTE_BG_COLORS: { color: string; label: string }[] = [
  { color: "#fde047", label: "Kuning" },
  { color: "#fca5a5", label: "Merah" },
  { color: "#93c5fd", label: "Biru" },
  { color: "#86efac", label: "Hijau" },
  { color: "#ffffff", label: "Putih" },
  { color: "none", label: "Tanpa box" },
];

export const SHAPE_KIND_LABELS: Record<AnnotationShapeKind, string> = {
  line: "Garis",
  arrow: "Panah",
  "double-arrow": "Panah 2 Arah",
  rect: "Kotak",
  ellipse: "Elips",
};

export function isLineShapeKind(kind?: AnnotationShapeKind): boolean {
  return kind === "line" || kind === "arrow" || kind === "double-arrow";
}

/**
 * Obstacle yang posisinya ditentukan oleh titik pusat x/y + width/height
 * (bukan oleh daftar titik jalur): bangunan, catatan, kotak & elips.
 */
export function isBoxObstacle(o: SchematicObstacle): boolean {
  if (o.obstacleType === "building" || o.obstacleType === "note") return true;
  if (o.obstacleType === "shape") return !isLineShapeKind(o.shapeKind);
  return false;
}

/** Batas (bounding box) obstacle dalam koordinat kanvas, dengan padding opsional. */
export function getObstacleBounds(
  o: SchematicObstacle,
  pad = 0
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (o.points && o.points.length > 0 && !isBoxObstacle(o)) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    o.points.forEach((p) => {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    });
    return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  }
  if (isBoxObstacle(o)) {
    const size = o.obstacleType === "note" ? getNoteBoxSize(o) : { w: o.width || 80, h: o.height || 50 };
    const hw = size.w / 2 + pad;
    const hh = size.h / 2 + pad;
    const b = { minX: o.x - hw, minY: o.y - hh, maxX: o.x + hw, maxY: o.y + hh };
    if (o.anchor) {
      b.minX = Math.min(b.minX, o.anchor.x - pad);
      b.minY = Math.min(b.minY, o.anchor.y - pad);
      b.maxX = Math.max(b.maxX, o.anchor.x + pad);
      b.maxY = Math.max(b.maxY, o.anchor.y + pad);
    }
    return b;
  }
  return null;
}

/** Apakah obstacle menyentuh persegi (dipakai paginasi lembar A2). */
export function obstacleTouchesRect(
  o: SchematicObstacle,
  rect: { x: number; y: number; width: number; height: number },
  pad = 0
): boolean {
  if (isBoxObstacle(o)) {
    return (
      o.x >= rect.x - pad &&
      o.x <= rect.x + rect.width + pad &&
      o.y >= rect.y - pad &&
      o.y <= rect.y + rect.height + pad
    );
  }
  return (o.points || []).some(
    (p) => p.x >= rect.x - pad && p.x <= rect.x + rect.width + pad && p.y >= rect.y - pad && p.y <= rect.y + rect.height + pad
  );
}

// ─── Catatan (note) ─────────────────────────────────────────────────────────

export const NOTE_FONT_PX = 9;
export const NOTE_LINE_H_PX = 12;

export function getNoteLines(o: Pick<SchematicObstacle, "text">): string[] {
  const lines = (o.text || "").split(/\r?\n/);
  return lines.length > 0 ? lines : [""];
}

/** Ukuran box catatan di kanvas (px): melebar mengikuti teks, minimal width/height yang diset. */
export function getNoteBoxSize(o: Pick<SchematicObstacle, "text" | "width" | "height">): { w: number; h: number } {
  const lines = getNoteLines(o);
  const maxLen = Math.max(8, ...lines.map((l) => l.length));
  const w = Math.max(o.width || 120, Math.min(320, maxLen * 5.4 + 16));
  const h = Math.max(o.height || 40, lines.length * NOTE_LINE_H_PX + 12);
  return { w, h };
}

/** Titik di tepi persegi (pusat cx,cy ukuran w×h) yang searah dengan titik target. */
export function rectEdgePointToward(
  cx: number,
  cy: number,
  w: number,
  h: number,
  tx: number,
  ty: number
): { x: number; y: number } {
  const dx = tx - cx;
  const dy = ty - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const sx = dx !== 0 ? w / 2 / Math.abs(dx) : Infinity;
  const sy = dy !== 0 ? h / 2 / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy);
  return { x: cx + dx * s, y: cy + dy * s };
}

// ─── Geometri Panah ─────────────────────────────────────────────────────────

/** Segitiga kepala panah dengan ujung di `tip`, mengarah dari `from` ke `tip`. */
export function arrowHeadPolygon(
  from: { x: number; y: number },
  tip: { x: number; y: number },
  length: number,
  halfWidth = length * 0.45
): [number, number][] {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip.x - ux * length;
  const by = tip.y - uy * length;
  return [
    [tip.x, tip.y],
    [bx - uy * halfWidth, by + ux * halfWidth],
    [bx + uy * halfWidth, by - ux * halfWidth],
  ];
}

/**
 * Potong ujung polyline agar garis berhenti di pangkal kepala panah
 * (supaya ujung garis tidak menembus lancipnya panah).
 */
export function trimPolylineForArrows<P extends { x: number; y: number }>(
  pts: P[],
  trimStart: number,
  trimEnd: number
): { x: number; y: number }[] {
  if (pts.length < 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  const out = pts.map((p) => ({ x: p.x, y: p.y }));
  const shorten = (a: { x: number; y: number }, b: { x: number; y: number }, by: number) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= 0.0001) return { ...b };
    const k = Math.max(0, d - by) / d;
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
  if (trimEnd > 0) {
    out[out.length - 1] = shorten(out[out.length - 2], out[out.length - 1], trimEnd);
  }
  if (trimStart > 0) {
    out[0] = shorten(out[1], out[0], trimStart);
  }
  return out;
}

/** Titik tengah sepanjang polyline (untuk menaruh label). */
export function polylineMidpoint(pts: { x: number; y: number }[]): { x: number; y: number } {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return { ...pts[0] };
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let half = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (half <= seg && seg > 0) {
      const k = half / seg;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k };
    }
    half -= seg;
  }
  return { ...pts[pts.length - 1] };
}

/** Titik-titik elips (untuk renderer yang hanya mendukung poligon). */
export function ellipsePolygon(cx: number, cy: number, rx: number, ry: number, rotationDeg = 0, steps = 48): [number, number][] {
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const out: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push([cx + ex * cos - ey * sin, cy + ex * sin + ey * cos]);
  }
  return out;
}

export function newAnnotationId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
}
