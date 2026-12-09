import { haversineMeters } from "./geo";
import { getLayerJunctionSets } from "./networkGrouping";
import type { Connection, JunctionInfo } from "../types/spark";

export interface GeoRoadSegment {
  id: string;
  kind: "road" | "alley";
  name?: string;
  points: [number, number][]; // [lat, lng][]
  widthM?: number;
  source: "osm" | "corridor";
}

export interface GeoBBox {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

export interface RoadLayerLike {
  id: number;
  label?: string;
  poles: [number, number][];
  line?: [number, number][];
  jenisJaringan?: string;
  statusJaringan?: string;
  offsetSide?: number;
}

const EARTH_M_PER_DEG_LAT = 111320;

function cosMidLat(lat: number): number {
  return Math.max(0.1, Math.cos((lat * Math.PI) / 180));
}

function pointToSegmentDistanceM(
  p: [number, number],
  a: [number, number],
  b: [number, number]
): number {
  const cos = cosMidLat((a[0] + b[0] + p[0]) / 3);
  const px = p[1] * cos * EARTH_M_PER_DEG_LAT;
  const py = p[0] * EARTH_M_PER_DEG_LAT;
  const ax = a[1] * cos * EARTH_M_PER_DEG_LAT;
  const ay = a[0] * EARTH_M_PER_DEG_LAT;
  const bx = b[1] * cos * EARTH_M_PER_DEG_LAT;
  const by = b[0] * EARTH_M_PER_DEG_LAT;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function minDistancePointToPolylineM(
  pt: [number, number],
  poly: [number, number][]
): number {
  let best = Infinity;
  for (let i = 1; i < poly.length; i++) {
    const d = pointToSegmentDistanceM(pt, poly[i - 1], poly[i]);
    if (d < best) best = d;
  }
  return best;
}

function polylineLengthM(pts: [number, number][]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) {
    sum += haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  }
  return sum;
}

/**
 * Hitung bounding box jaringan dengan padding aman (meter) agar jalan di sekitar tetap ikut.
 */
export function computeNetworkBBox(
  layers: RoadLayerLike[],
  padMeters = 75
): GeoBBox | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let count = 0;

  for (const l of layers) {
    for (const p of l.poles || []) {
      if (Number.isFinite(p[0]) && Number.isFinite(p[1])) {
        if (p[0] < minLat) minLat = p[0];
        if (p[0] > maxLat) maxLat = p[0];
        if (p[1] < minLng) minLng = p[1];
        if (p[1] > maxLng) maxLng = p[1];
        count++;
      }
    }
    for (const p of l.line || []) {
      if (Number.isFinite(p[0]) && Number.isFinite(p[1])) {
        if (p[0] < minLat) minLat = p[0];
        if (p[0] > maxLat) maxLat = p[0];
        if (p[1] < minLng) minLng = p[1];
        if (p[1] > maxLng) maxLng = p[1];
        count++;
      }
    }
  }

  if (count === 0) return null;

  const midLat = (minLat + maxLat) / 2;
  const padLat = Math.max(padMeters, 50) / EARTH_M_PER_DEG_LAT;
  const padLng = Math.max(padMeters, 50) / (EARTH_M_PER_DEG_LAT * cosMidLat(midLat));

  return {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLng: minLng - padLng,
    maxLng: maxLng + padLng,
  };
}

/**
 * Liang-Barsky clipper untuk polyline [lat, lng][] terhadap GeoBBox.
 */
export function clipPolylineToBBox(
  points: [number, number][],
  bbox: GeoBBox
): [number, number][][] {
  if (!points || points.length < 2) return [];

  const chains: [number, number][][] = [];
  let curChain: [number, number][] = [];

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const x0 = a[1];
    const y0 = a[0];
    const dx = b[1] - x0;
    const dy = b[0] - y0;

    let t0 = 0;
    let t1 = 1;
    let visible = true;

    const pArr = [-dx, dx, -dy, dy];
    const qArr = [x0 - bbox.minLng, bbox.maxLng - x0, y0 - bbox.minLat, bbox.maxLat - y0];

    for (let k = 0; k < 4; k++) {
      const p = pArr[k];
      const q = qArr[k];
      if (Math.abs(p) < 1e-12) {
        if (q < 0) {
          visible = false;
          break;
        }
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) {
            visible = false;
            break;
          }
          if (r > t0) t0 = r;
        } else {
          if (r < t0) {
            visible = false;
            break;
          }
          if (r < t1) t1 = r;
        }
      }
    }

    if (!visible || t0 > t1) {
      if (curChain.length >= 2) chains.push(curChain);
      curChain = [];
      continue;
    }

    const cStart: [number, number] = [y0 + t0 * dy, x0 + t0 * dx];
    const cEnd: [number, number] = [y0 + t1 * dy, x0 + t1 * dx];

    if (t0 > 1e-6 && curChain.length > 0) {
      if (curChain.length >= 2) chains.push(curChain);
      curChain = [];
    }

    if (curChain.length === 0) {
      curChain.push(cStart);
    } else {
      const prev = curChain[curChain.length - 1];
      if (haversineMeters(prev[0], prev[1], cStart[0], cStart[1]) > 0.5) {
        if (curChain.length >= 2) chains.push(curChain);
        curChain = [cStart];
      }
    }
    if (haversineMeters(cStart[0], cStart[1], cEnd[0], cEnd[1]) >= 0.3) {
      curChain.push(cEnd);
    }

    if (t1 < 1 - 1e-6) {
      if (curChain.length >= 2) chains.push(curChain);
      curChain = [];
    }
  }

  if (curChain.length >= 2) {
    chains.push(curChain);
  }

  return chains.filter((c) => c.length >= 2 && polylineLengthM(c) >= 4);
}

/**
 * Menggeser polyline [lat, lng][] tegak lurus sejauh `offsetRightMeters` meter.
 * Konvensi Turf: positif = ke sisi kanan arah tempuh, negatif = ke sisi kiri.
 */
export function offsetPolylineMeters(
  pts: [number, number][],
  offsetRightMeters: number
): [number, number][] {
  if (pts.length < 2 || Math.abs(offsetRightMeters) < 0.1) {
    return pts.map((p) => [p[0], p[1]]);
  }

  const midLat = pts.reduce((acc, p) => acc + p[0], 0) / pts.length;
  const cos = cosMidLat(midLat);
  const scaleX = EARTH_M_PER_DEG_LAT * cos;
  const scaleY = EARTH_M_PER_DEG_LAT;

  const flat = pts.map((p) => ({ x: p[1] * scaleX, y: p[0] * scaleY }));
  const segNormals: { nx: number; ny: number }[] = [];

  for (let i = 0; i < flat.length - 1; i++) {
    const dx = flat[i + 1].x - flat[i].x;
    const dy = flat[i + 1].y - flat[i].y;
    const len = Math.hypot(dx, dy) || 1;
    // Right-hand normal in (east, north): (dy, -dx)
    segNormals.push({ nx: dy / len, ny: -dx / len });
  }

  const out: [number, number][] = [];
  for (let i = 0; i < flat.length; i++) {
    let nx: number;
    let ny: number;
    let miterScale = 1;

    if (i === 0) {
      nx = segNormals[0].nx;
      ny = segNormals[0].ny;
    } else if (i === flat.length - 1) {
      nx = segNormals[segNormals.length - 1].nx;
      ny = segNormals[segNormals.length - 1].ny;
    } else {
      const n1 = segNormals[i - 1];
      const n2 = segNormals[i];
      const sx = n1.nx + n2.nx;
      const sy = n1.ny + n2.ny;
      const slen = Math.hypot(sx, sy);
      if (slen < 1e-3) {
        nx = n2.nx;
        ny = n2.ny;
      } else {
        nx = sx / slen;
        ny = sy / slen;
        const dot = nx * n2.nx + ny * n2.ny;
        miterScale = Math.min(2.0, 1 / Math.max(0.5, dot));
      }
    }

    const px = flat[i].x + nx * offsetRightMeters * miterScale;
    const py = flat[i].y + ny * offsetRightMeters * miterScale;
    out.push([py / scaleY, px / scaleX]);
  }

  return out;
}

function mergeNamedRoadChains(roads: GeoRoadSegment[]): GeoRoadSegment[] {
  const namedBuckets = new Map<string, GeoRoadSegment[]>();
  const unnamed: GeoRoadSegment[] = [];

  for (const r of roads) {
    if (!r.name || !r.name.trim()) {
      unnamed.push(r);
      continue;
    }
    const key = `${r.kind}:${r.name.trim().toLowerCase()}`;
    const list = namedBuckets.get(key) || [];
    list.push(r);
    namedBuckets.set(key, list);
  }

  const merged: GeoRoadSegment[] = [];
  namedBuckets.forEach((segs) => {
    const pool = segs.map((s) => ({ ...s, points: [...s.points] }));
    while (pool.length > 0) {
      const cur = pool.shift()!;
      let joined = true;
      while (joined) {
        joined = false;
        const curStart = cur.points[0];
        const curEnd = cur.points[cur.points.length - 1];
        for (let i = 0; i < pool.length; i++) {
          const cand = pool[i];
          const cStart = cand.points[0];
          const cEnd = cand.points[cand.points.length - 1];
          if (haversineMeters(curEnd[0], curEnd[1], cStart[0], cStart[1]) <= 6) {
            cur.points.push(...cand.points.slice(1));
            pool.splice(i, 1);
            joined = true;
            break;
          }
          if (haversineMeters(curEnd[0], curEnd[1], cEnd[0], cEnd[1]) <= 6) {
            cur.points.push(...[...cand.points].reverse().slice(1));
            pool.splice(i, 1);
            joined = true;
            break;
          }
          if (haversineMeters(cEnd[0], cEnd[1], curStart[0], curStart[1]) <= 6) {
            cur.points = [...cand.points.slice(0, -1), ...cur.points];
            pool.splice(i, 1);
            joined = true;
            break;
          }
          if (haversineMeters(cStart[0], cStart[1], curStart[0], curStart[1]) <= 6) {
            cur.points = [...[...cand.points].reverse().slice(0, -1), ...cur.points];
            pool.splice(i, 1);
            joined = true;
            break;
          }
        }
      }
      merged.push(cur);
    }
  });

  // Drop shorter duplicate segments having identical name too close, keeping longest per label group
  const seenNameMid = new Map<string, [number, number][]>();
  const finalNamed: GeoRoadSegment[] = [];
  merged
    .sort((a, b) => polylineLengthM(b.points) - polylineLengthM(a.points))
    .forEach((seg) => {
      const key = `${seg.kind}:${(seg.name || "").trim().toLowerCase()}`;
      const mid = seg.points[Math.floor(seg.points.length / 2)];
      const seenMids = seenNameMid.get(key) || [];
      const dupName = seenMids.some((m) => haversineMeters(m[0], m[1], mid[0], mid[1]) < 45);
      seenMids.push(mid);
      seenNameMid.set(key, seenMids);
      finalNamed.push(dupName ? { ...seg, name: undefined } : seg);
    });

  return [...finalNamed, ...unnamed];
}

function isLayerCoveredByRoads(
  coords: [number, number][],
  roads: GeoRoadSegment[],
  thresholdM = 20
): boolean {
  if (roads.length === 0 || coords.length === 0) return false;
  let covered = 0;
  for (const pt of coords) {
    let minD = Infinity;
    for (const r of roads) {
      if (r.points.length < 2) continue;
      const d = minDistancePointToPolylineM(pt, r.points);
      if (d < minD) minD = d;
      if (d <= thresholdM) break;
    }
    if (minD <= thresholdM) covered++;
  }
  return covered / coords.length >= 0.65;
}

/**
 * Memastikan apakah jaringan sudah punya cakupan jalan OSM di sekitarnya (dalam radius thresholdM)
 * sehingga tidak menyintesis jalan palsu menumpuk di bawah jaringan.
 */
function hasNearbyOsmCoverage(
  layers: RoadLayerLike[],
  roads: GeoRoadSegment[],
  thresholdM = 55
): boolean {
  if (roads.length === 0) return false;
  for (const l of layers) {
    const pts = l.poles || [];
    for (const pt of pts) {
      for (const r of roads) {
        if (r.points.length < 2) continue;
        if (minDistancePointToPolylineM(pt, r.points) <= thresholdM) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Fallback deterministik HANYA saat benar-benar offline / OSM kosong:
 * menggambar koridor jalan di SISI jaringan (-offsetSide, tidak pernah 0m tepat di tengah kabel udara).
 */
export function deriveCorridorRoadsFromLayers(
  layers: RoadLayerLike[],
  existingRoads: GeoRoadSegment[] = []
): GeoRoadSegment[] {
  // Jika sudah ada jalan asli dari peta OSM di area ini, jangan menyintesis jalan tambahan di bawah jaringan
  if (hasNearbyOsmCoverage(layers, existingRoads, 55)) {
    return [];
  }

  const synth: GeoRoadSegment[] = [];
  const accumulated = [...existingRoads];

  for (const l of layers) {
    const rawCoords = l.line && l.line.length >= 2 ? l.line : l.poles;
    if (!rawCoords || rawCoords.length < 2) continue;
    if (polylineLengthM(rawCoords) < 5) continue;

    if (isLayerCoveredByRoads(rawCoords, accumulated, 18)) continue;

    const isKabelTanah = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    const effOffset =
      typeof l.offsetSide === "number"
        ? l.offsetSide
        : isKabelTanah
        ? 0
        : 4;
    // Pastikan jalan koridor fallback berada di pinggir (minimal 4.5m dari tiang), tidak pas di tengah kabel udara
    const reverseShift =
      effOffset !== 0
        ? -Math.sign(effOffset) * Math.max(4.5, Math.abs(effOffset))
        : isKabelTanah
        ? 0
        : -4.5;
    const centerPts = offsetPolylineMeters(rawCoords, reverseShift);

    const roadSeg: GeoRoadSegment = {
      id: `corridor_layer_${l.id}`,
      kind: "road",
      points: centerPts,
      widthM: 4.0,
      source: "corridor",
    };
    synth.push(roadSeg);
    accumulated.push(roadSeg);
  }

  return synth;
}

/**
 * Menggabungkan jalan hasil OSM (dipotong ketat ke BBox jaringan agar skala skematik tetap optimal)
 * dengan jalan koridor fallback bagi segmen yang tidak punya cakupan OSM.
 */
export function buildCombinedMapRoads(
  layers: RoadLayerLike[],
  osmRoads: GeoRoadSegment[] = []
): GeoRoadSegment[] {
  if (!layers || layers.length === 0) return [];

  const bbox = computeNetworkBBox(layers, 75);
  if (!bbox) return [];

  const clippedOsm: GeoRoadSegment[] = [];
  for (const road of osmRoads) {
    if (!road.points || road.points.length < 2) continue;
    const chains = clipPolylineToBBox(road.points, bbox);
    chains.forEach((chain, ci) => {
      clippedOsm.push({
        ...road,
        id: chains.length > 1 ? `${road.id}_part_${ci}` : road.id,
        points: chain,
      });
    });
  }

  const mergedOsm = mergeNamedRoadChains(clippedOsm);
  const corridorFallback = deriveCorridorRoadsFromLayers(layers, mergedOsm);

  // Deduplicate OSM ways with identical geometries / near-identical centerlines
  const combined = [...mergedOsm, ...corridorFallback];
  combined.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "road" ? -1 : 1;
    if (Boolean(a.name) !== Boolean(b.name)) return a.name ? -1 : 1;
    return polylineLengthM(b.points) - polylineLengthM(a.points);
  });

  return combined.slice(0, 45);
}

// ─── Client-Side BBox Road Fetch Cache ────────────────────────────────────────

const clientRoadCache = new Map<string, { ts: number; roads: GeoRoadSegment[] }>();
const ROAD_CACHE_TTL_MS = 10 * 60 * 1000;

export async function fetchOsmRoadsForLayers(
  layers: RoadLayerLike[],
  timeoutMs = 5500
): Promise<GeoRoadSegment[]> {
  if (typeof window === "undefined") return [];
  const bbox = computeNetworkBBox(layers, 90);
  if (!bbox) return [];

  const key = [
    bbox.minLat.toFixed(4),
    bbox.minLng.toFixed(4),
    bbox.maxLat.toFixed(4),
    bbox.maxLng.toFixed(4),
  ].join(",");

  const cached = clientRoadCache.get(key);
  if (cached && cached.roads.length > 0 && Date.now() - cached.ts < ROAD_CACHE_TTL_MS) {
    return cached.roads;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(`/api/roads?bbox=${encodeURIComponent(key)}`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    const roads: GeoRoadSegment[] = Array.isArray(data?.roads) ? data.roads : [];
    if (roads.length > 0) {
      clientRoadCache.set(key, { ts: Date.now(), roads });
    }
    return roads;
  } catch {
    return [];
  }
}

// ─── Shared Root Intake ("Titik Pengambilan") Resolver ────────────────────────

/**
 * Menentukan himpunan titik start utama jaringan ("Titik Pengambilan") per kesatuan jaringan terhubung.
 * Prioritas per komponen terhubung:
 * 1. Jika ada layer non-Existing yang titik awalnya menempel/mencabang ke jaringan Existing -> node sambungan Existing tsb.
 * 2. Jika tidak -> titik awal (idx === 0) dari layer non-Existing akar (yang tidak melanjutkan layer non-Existing lain).
 * 3. Fallback jika semua layer Existing -> titik awal (idx === 0) layer pertama pada komponen tsb.
 * Mengembalikan Set kunci "<layerId>-<poleIdx>" untuk lookup instan.
 */
export function resolveTitikPengambilanKeys(
  layers: RoadLayerLike[],
  junctions: JunctionInfo[] = [],
  connections: Connection[] = []
): Set<string> {
  const result = new Set<string>();
  const validLayers = layers.filter((l) => l.poles && l.poles.length > 0);
  if (validLayers.length === 0) return result;

  const layerById = new Map<number, RoadLayerLike>();
  validLayers.forEach((l) => layerById.set(l.id, l));

  // Union-find antar layer ID dalam komponen terhubung
  const parent = new Map<number, number>();
  validLayers.forEach((l) => parent.set(l.id, l.id));
  const find = (x: number): number => {
    let cur = x;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    let walker = x;
    while (walker !== cur) {
      const nxt = parent.get(walker)!;
      parent.set(walker, cur);
      walker = nxt;
    }
    return cur;
  };
  const unite = (a: number, b: number) => {
    if (!layerById.has(a) || !layerById.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const j of junctions) {
    unite(j.hostLayerId, j.branchLayerId);
  }

  for (let a = 0; a < validLayers.length; a++) {
    for (let b = a + 1; b < validLayers.length; b++) {
      const la = validLayers[a];
      const lb = validLayers[b];
      const endsA = [la.poles[0], la.poles[la.poles.length - 1]];
      let connected = false;
      for (const ea of endsA) {
        if (lb.poles.some((pb) => haversineMeters(ea[0], ea[1], pb[0], pb[1]) <= 2.5)) {
          connected = true;
          break;
        }
      }
      if (!connected) {
        const endsB = [lb.poles[0], lb.poles[lb.poles.length - 1]];
        for (const eb of endsB) {
          if (la.poles.some((pa) => haversineMeters(eb[0], eb[1], pa[0], pa[1]) <= 2.5)) {
            connected = true;
            break;
          }
        }
      }
      if (connected) unite(la.id, lb.id);
    }
  }

  if (connections.length > 0) {
    const findLayerForCoord = (coord: [number, number]): number | null => {
      let bestId: number | null = null;
      let bestD = Infinity;
      for (const l of validLayers) {
        for (const p of l.poles) {
          const d = haversineMeters(coord[0], coord[1], p[0], p[1]);
          if (d < bestD) {
            bestD = d;
            bestId = l.id;
          }
        }
      }
      return bestD <= 25 ? bestId : null;
    };
    for (const c of connections) {
      const la = findLayerForCoord(c.from);
      const lb = findLayerForCoord(c.to);
      if (la !== null && lb !== null) unite(la, lb);
    }
  }

  // Kelompokkan per root komponen
  const components = new Map<number, RoadLayerLike[]>();
  validLayers.forEach((l) => {
    const r = find(l.id);
    const arr = components.get(r) || [];
    arr.push(l);
    components.set(r, arr);
  });

  const keyOf = (layerId: number, idx: number) => `${layerId}-${idx}`;

  components.forEach((compLayers) => {
    // Pastikan urutan layer deterministik (layer tersimpan terlama -> terbaru, draft id=-1 terakhir)
    const ordered = [...compLayers].sort((a, b) => {
      if (a.id === -1) return 1;
      if (b.id === -1) return -1;
      return a.id - b.id;
    });

    const isExisting = (l: RoadLayerLike) =>
      (l.statusJaringan || "").toLowerCase().includes("exist") ||
      (l.statusJaringan || "").toLowerCase().includes("eksist");
    const nonExist = ordered.filter((l) => !isExisting(l));

    let chosenKey: string | null = null;

    // 1. Cek cabang non-Existing yang menancap pada host Existing
    for (const l of nonExist) {
      const jAtStart = junctions.find((j) => j.branchLayerId === l.id && j.branchPoleIdx === 0);
      if (jAtStart) {
        const host = layerById.get(jAtStart.hostLayerId);
        if (host && isExisting(host)) {
          chosenKey = keyOf(host.id, jAtStart.hostPoleIdx);
          break;
        }
      }
      const startPt = l.poles[0];
      for (const other of ordered) {
        if (other.id === l.id || !isExisting(other)) continue;
        for (let oi = 0; oi < other.poles.length; oi++) {
          if (haversineMeters(startPt[0], startPt[1], other.poles[oi][0], other.poles[oi][1]) <= 2.5) {
            chosenKey = keyOf(other.id, oi);
            break;
          }
        }
        if (chosenKey) break;
      }
      if (chosenKey) break;
    }

    // 2. Jika tidak ada Existing host -> cari akar non-Existing yang idx=0 bukan branch/kelanjutan
    if (!chosenKey && nonExist.length > 0) {
      for (const l of nonExist) {
        const { branchIdxs } = getLayerJunctionSets(l.id, junctions);
        if (branchIdxs.has(0)) continue;
        const startPt = l.poles[0];
        let continuesFromOther = false;
        for (const other of nonExist) {
          if (other.id === l.id) continue;
          for (let oi = 0; oi < other.poles.length; oi++) {
            if (haversineMeters(startPt[0], startPt[1], other.poles[oi][0], other.poles[oi][1]) <= 2.5) {
              // Teruskan dari ujung/tengah layer non-Existing lain
              if (oi > 0 || other.id < l.id) {
                continuesFromOther = true;
                break;
              }
            }
          }
          if (continuesFromOther) break;
        }
        if (!continuesFromOther) {
          chosenKey = keyOf(l.id, 0);
          break;
        }
      }
      if (!chosenKey) {
        chosenKey = keyOf(nonExist[0].id, 0);
      }
    }

    // 3. Fallback (komponen seluruhnya Existing)
    if (!chosenKey) {
      for (const l of ordered) {
        const { branchIdxs } = getLayerJunctionSets(l.id, junctions);
        if (!branchIdxs.has(0)) {
          chosenKey = keyOf(l.id, 0);
          break;
        }
      }
      if (!chosenKey && ordered[0]) {
        chosenKey = keyOf(ordered[0].id, 0);
      }
    }

    if (chosenKey) result.add(chosenKey);
  });

  return result;
}
