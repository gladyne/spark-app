import type {
  SchematicData,
  SchematicNode,
  SchematicEdge,
  SchematicNodeType,
  SchematicEdgeType,
  SchematicKop,
  SchematicObstacle,
} from "../../types/schematic";
import type {
  NetworkLayer,
  JunctionInfo,
  Connection,
  MapAnnotation,
  MapNote,
  StandaloneBoxApp,
} from "../../types/spark";
import {
  computeGroundedIndices,
  computePoleTypes,
  filterJtmJunctionSets,
  isStatusExisting,
  layerHasJtm,
  resolveHostJunctionDisplayCode,
} from "../computePoleData";
import { buildBranchTapSpecsForLayer, getLayerJunctionSets, resolveJunctionSets } from "../networkGrouping";
import { haversineMeters } from "../geo";
import { parseKva } from "../assetStyles";
import { findTiangUpratingAt, resolveUpratingSideJenis } from "../uprating";
import { DEFAULT_NOTE_OFFSET, getMapNoteStyle, getWorksBadgeText } from "../mapNoteStyles";
import { formatMapNoteSummaryLines, getNoteWorks, sanitizeNoteTargetLabel } from "../rab/specialWorkRab";
import { calculateRabVolumes } from "../rab/rabMapper";
import { convertSchematicToRabLayers } from "../rab/schematicAdapter";
import {
  buildCombinedMapRoads,
  resolveTitikPengambilanKeys,
  type GeoRoadSegment,
} from "../geoRoads";
import {
  applyAutoSurveyMetadata,
  extractTitikPengambilanCoord,
  formatNomorGambarDefault,
  isPlaceholderJobName,
} from "./surveyMetadata";

export interface SparkMapSyncPayload {
  projectId?: string;
  projectName?: string;
  savedLayers: NetworkLayer[];
  draftLayer?: NetworkLayer | null;
  junctions?: JunctionInfo[];
  connections?: Connection[];
  roads?: GeoRoadSegment[];
  mapNotes?: MapNote[];
  mapAnnotations?: MapAnnotation[];
  standaloneBoxApps?: StandaloneBoxApp[];
  updatedAt?: number;
}

export interface UnsyncedItem {
  category: string;
  title: string;
  location: string;
  detail: string;
}

export interface NodeDiff {
  node: SchematicNode;
  isNew: boolean;
  changes?: string[];
}

export interface EdgeDiff {
  edge: SchematicEdge;
  isNew: boolean;
  changes?: string[];
}

export interface MapSyncPlan {
  // Ringkasan
  projectName: string;
  hasDraft: boolean;
  draftPolesCount: number;
  draftEdgesCount: number;

  // Diffs
  toAddNodes: SchematicNode[];
  toUpdateNodes: NodeDiff[];
  toDeleteNodes: SchematicNode[];

  toAddEdges: SchematicEdge[];
  toUpdateEdges: EdgeDiff[];
  toDeleteEdges: SchematicEdge[];

  // Item peta yang tidak didukung di skematik
  unsyncedItems: UnsyncedItem[];

  // Evaluasi RAB
  mapRabTotal: number;
  schematicRabTotal: number;
  rabDiff: number;

  // Data skematik kandidat hasil sinkronisasi
  candidateSchematic: SchematicData;
}

export const DRAWING_FRAME = {
  WIDTH: 1200,
  HEIGHT: 500,
  MARGIN: 40,
};

/**
 * Membuat fungsi proyeksi 1:1 (Equirectangular North=UP) beserta skala px-per-derajat dari daftar koordinat GPS.
 */
export function createGeoToCanvasProjectorInfo(
  coords: { lat: number; lng: number }[],
  canvasWidth = DRAWING_FRAME.WIDTH,
  canvasHeight = DRAWING_FRAME.HEIGHT,
  margin = DRAWING_FRAME.MARGIN
): {
  project: (lat: number, lng: number) => { x: number; y: number };
  pxPerMeter: number;
} {
  if (coords.length <= 1) {
    return {
      project: () => ({ x: Math.round(canvasWidth / 2), y: Math.round(canvasHeight / 2) }),
      pxPerMeter: 2,
    };
  }

  let minLat = Infinity,
    maxLat = -Infinity,
    minLng = Infinity,
    maxLng = -Infinity;

  for (const c of coords) {
    if (c.lat < minLat) minLat = c.lat;
    if (c.lat > maxLat) maxLat = c.lat;
    if (c.lng < minLng) minLng = c.lng;
    if (c.lng > maxLng) maxLng = c.lng;
  }

  const midLat = (minLat + maxLat) / 2;
  const cosMid = Math.cos((midLat * Math.PI) / 180);

  const spanX = Math.max(0.000001, (maxLng - minLng) * cosMid);
  const spanY = Math.max(0.000001, maxLat - minLat);

  const availW = Math.max(200, canvasWidth - 2 * margin);
  const availH = Math.max(200, canvasHeight - 2 * margin);

  // Skala seragam 1:1
  const scale = Math.min(availW / spanX, availH / spanY);

  const renderedW = spanX * scale;
  const renderedH = spanY * scale;

  const offsetX = margin + (availW - renderedW) / 2;
  const offsetY = margin + (availH - renderedH) / 2;

  return {
    project: (lat: number, lng: number) => ({
      x: Math.round(offsetX + (lng - minLng) * cosMid * scale),
      // North is UP: semakin besar lat, semakin kecil y (ke arah atas kanvas)
      y: Math.round(offsetY + (maxLat - lat) * scale),
    }),
    pxPerMeter: scale / 111320,
  };
}

/**
 * Membuat fungsi proyeksi 1:1 (Equirectangular North=UP) dari daftar koordinat GPS referensi ke kanvas.
 */
export function createGeoToCanvasProjector(
  coords: { lat: number; lng: number }[],
  canvasWidth = DRAWING_FRAME.WIDTH,
  canvasHeight = DRAWING_FRAME.HEIGHT,
  margin = DRAWING_FRAME.MARGIN
): (lat: number, lng: number) => { x: number; y: number } {
  return createGeoToCanvasProjectorInfo(coords, canvasWidth, canvasHeight, margin).project;
}

/**
 * Normalisasi dan proyeksi koordinat GPS (lat, lng) ke kanvas skematik (x, y).
 * Menggunakan Equirectangular Projection dengan:
 * - Arah Utara ke ATAS (North is UP)
 * - Skala aspek seragam 1:1 (tidak terdistorsi/stretch)
 * - Fit ke dalam batas area gambar (1200 x 500) dengan margin ±40px
 * - Terpusat secara proporsional di dalam area gambar
 */
export function projectCoordinatesToCanvas(
  coords: { id: string; lat: number; lng: number }[],
  canvasWidth = DRAWING_FRAME.WIDTH,
  canvasHeight = DRAWING_FRAME.HEIGHT,
  margin = DRAWING_FRAME.MARGIN
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (coords.length === 0) return result;
  const projector = createGeoToCanvasProjector(coords, canvasWidth, canvasHeight, margin);
  for (const c of coords) {
    result.set(c.id, projector(c.lat, c.lng));
  }
  return result;
}

/**
 * Membangun rencana sinkronisasi (Sync Plan) dari data SparkMap ke Schematic.
 */
export function buildMapSyncPlan(
  mapData: SparkMapSyncPayload,
  currentSchematic: SchematicData,
  options: {
    includeDraft: boolean;
    deleteRemovedNodes?: boolean;
    excludedDeleteNodeIds?: Set<string>;
    syncPositionsFromMap?: boolean;
  }
): MapSyncPlan {
  const {
    includeDraft,
    deleteRemovedNodes = false,
    excludedDeleteNodeIds = new Set<string>(),
    syncPositionsFromMap = true,
  } = options;

  // 1. Kumpulkan layer yang akan disinkronkan
  const activeLayers: NetworkLayer[] = [...(mapData.savedLayers || [])];
  let draftPolesCount = 0;
  let draftEdgesCount = 0;
  const hasDraft = Boolean(mapData.draftLayer && mapData.draftLayer.poles && mapData.draftLayer.poles.length > 0);

  if (hasDraft && mapData.draftLayer) {
    draftPolesCount = mapData.draftLayer.poles.length;
    draftEdgesCount = Math.max(0, mapData.draftLayer.poles.length - 1);
    if (includeDraft) {
      activeLayers.push(mapData.draftLayer);
    }
  }

  const resolvedJunctionData = resolveJunctionSets(activeLayers, mapData.junctions || []);
  const junctions = resolvedJunctionData.resolvedJunctions;
  const rawConnections = mapData.connections || [];
  const titikPengambilanKeys = resolveTitikPengambilanKeys(
    activeLayers,
    junctions,
    rawConnections
  );
  const unsyncedItems: UnsyncedItem[] = [];

  // Pre-build auto-snap map untuk endpoint antar-layer yang menempel persis (<= 2.5m) tanpa duplikasi jalur sejajar
  const layerSharedCount = new Map<string, number>();
  for (let a = 0; a < activeLayers.length; a++) {
    for (let b = a + 1; b < activeLayers.length; b++) {
      const la = activeLayers[a];
      const lb = activeLayers[b];
      let shared = 0;
      for (const pa of la.poles) {
        if (lb.poles.some((pb) => haversineMeters(pa[0], pa[1], pb[0], pb[1]) <= 2.5)) {
          shared++;
        }
      }
      const key = la.id < lb.id ? `${la.id}|${lb.id}` : `${lb.id}|${la.id}`;
      layerSharedCount.set(key, shared);
    }
  }

  // Helper canonical key (mendukung rantai junction bertingkat + bebas cycle + endpoint snap antar layer)
  const resolveJunctionRoot = (layerId: number, poleIdx: number): [number, number] => {
    const root = resolvedJunctionData.rootByKey.get(`${layerId}-${poleIdx}`);
    if (root) return root;
    return [layerId, poleIdx];
  };

  const coLocatedKeyMap = new Map<string, string>();
  activeLayers.forEach((l) => {
    l.poles.forEach((p, idx) => {
      const [rL, rI] = resolveJunctionRoot(l.id, idx);
      const baseKey = `canonical_${rL}_pole_${rI}`;
      const rawKey = `${l.id}_${idx}`;
      if (coLocatedKeyMap.has(rawKey)) return;

      const isEndpoint = idx === 0 || idx === l.poles.length - 1;
      let matchedKey: string | null = null;
      if (isEndpoint) {
        for (const other of activeLayers) {
          if (other.id === l.id) continue;
          const pairKey = l.id < other.id ? `${l.id}|${other.id}` : `${other.id}|${l.id}`;
          // Jangan gabung jalur paralel yang berjalan berhimpitan sepanjang >= 2 tiang
          if ((layerSharedCount.get(pairKey) || 0) >= 2) continue;
          for (let oi = 0; oi < other.poles.length; oi++) {
            const op = other.poles[oi];
            if (haversineMeters(p[0], p[1], op[0], op[1]) <= 2.5) {
              const [orL, orI] = resolveJunctionRoot(other.id, oi);
              const targetBase = `canonical_${orL}_pole_${orI}`;
              matchedKey = coLocatedKeyMap.get(`${orL}_${orI}`) || targetBase;
              break;
            }
          }
          if (matchedKey) break;
        }
      }
      coLocatedKeyMap.set(rawKey, matchedKey || baseKey);
    });
  });

  const getCanonicalKey = (layerId: number, poleIdx: number): string => {
    const k = `${layerId}_${poleIdx}`;
    if (coLocatedKeyMap.has(k)) return coLocatedKeyMap.get(k)!;
    const [rL, rI] = resolveJunctionRoot(layerId, poleIdx);
    return `canonical_${rL}_pole_${rI}`;
  };

  const standaloneBoxApps = mapData.standaloneBoxApps || [];
  const findStandaloneBoxAppAt = (lat: number, lng: number): StandaloneBoxApp | undefined =>
    standaloneBoxApps.find((app) => haversineMeters(lat, lng, app.lat, app.lng) <= 2.5);
  const standaloneAppByPoleKey = new Map<string, StandaloneBoxApp>();
  activeLayers.forEach((l) => {
    l.poles.forEach((p, idx) => {
      const isEndpoint = l.poles.length === 1 || idx === 0 || idx === l.poles.length - 1;
      if (!isEndpoint || l.gardus?.[idx] || l.sisipPoles?.[idx]) return;
      const appMatch = findStandaloneBoxAppAt(p[0], p[1]);
      if (appMatch) {
        standaloneAppByPoleKey.set(`${l.id}_${idx}`, appMatch);
      }
    });
  });

  // 2. Ekstraksi tiang dan gardu dari peta
  interface ExtractedPole {
    canonicalId: string;
    sourceId: string;
    lat: number;
    lng: number;
    label: string;
    layerId: number;
    poleIdx: number;
    statusJaringan: string;
    isPoleExisting: boolean;
    jenisJaringan: string;
    materialTiang: "Beton" | "Baja";
    tinggiTiang: number;
    kekuatanTiang: number;
    posisiTiang: "Tumpu" | "Topang-Sudut" | "Ujung";
    konstruksi: string;
    gardu?: NetworkLayer["gardus"][number];
    schoor?: NetworkLayer["schoors"][number];
    poleAttributes?: NetworkLayer["poleAttributes"];
    isStartPoint?: boolean;
    autoArrester?: boolean;
    autoGrounding?: boolean;
  }

  const mapPolesMap = new Map<string, ExtractedPole>();

  activeLayers.forEach((l) => {
    // Deteksi Underbuild (jaringan ganda)
    if (l.jenisJaringan.toLowerCase().includes("underbuild")) {
      unsyncedItems.push({
        category: "Jaringan Khusus",
        title: "Konstruksi Underbuild Ganda",
        location: `Layer '${l.label}' (${l.jenisJaringan})`,
        detail: "Konstruksi underbuild ganda pada tiang yang sama tidak memiliki node gabungan tunggal di kanvas skematik; kabel disinkronkan secara terpisah.",
      });
    }

    // Deteksi Kabel Tanah (SKTM/SKTR) dengan Jointing & Terminasi
    if (l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR") {
      unsyncedItems.push({
        category: "Kabel Tanah",
        title: `Aksesoris Jointing & Terminasi ${l.jenisJaringan}`,
        location: `Layer '${l.label}'`,
        detail: "Simbol jointing (JNT) dan terminasi (TRM) kabel tanah belum didukung sebagai simbol mandiri di kanvas skematik (tetap dihitung dalam RAB).",
      });
    }

    const isTM =
      l.jenisJaringan.startsWith("SUTM") ||
      l.jenisJaringan.startsWith("SKUTM") ||
      l.jenisJaringan.startsWith("SKTM");

    const junctionSets = layerHasJtm(l.jenisJaringan)
      ? filterJtmJunctionSets(l.id, junctions, activeLayers)
      : getLayerJunctionSets(l.id, junctions, activeLayers);
    const { branchIdxs, hostIdxs } = junctionSets;
    const layerPoleTypes = computePoleTypes(
      l.poles,
      l.jenisJaringan,
      l.konstruksiOverrides ?? {},
      branchIdxs,
      hostIdxs
    );
    const isUnderground = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    const layerGrounded = !isUnderground ? computeGroundedIndices(l.poles, layerPoleTypes) : new Set<number>();

    l.poles.forEach((p, idx) => {
      if (standaloneAppByPoleKey.has(`${l.id}_${idx}`)) return;
      const canonicalId = getCanonicalKey(l.id, idx);
      const isStart = idx === 0;
      const isEnd = idx === l.poles.length - 1;
      const mat: "Beton" | "Baja" = (l.materialTiang || "")
        .toLowerCase()
        .includes("baja")
        ? "Baja"
        : "Beton";

      const hostJunction = junctions.find(
        (j) => j.hostLayerId === l.id && j.hostPoleIdx === idx
      );
      const isBranch = branchIdxs.has(idx);
      const computedKonst = layerPoleTypes[idx]?.short;
      const baseKonst =
        l.konstruksiOverrides?.[idx] ||
        computedKonst ||
        (isTM ? (isStart || isEnd ? "A3 Pole" : "A1") : isEnd ? "BDL+DE" : isStart ? "FDE" : "S");
      const konstruksi = resolveHostJunctionDisplayCode(
        l,
        idx,
        baseKonst,
        activeLayers,
        junctions
      );

      const posisi: "Tumpu" | "Topang-Sudut" | "Ujung" =
        isEnd && !isBranch && !hostJunction
          ? "Ujung"
          : konstruksi === "2xA3" || konstruksi === "A2" || konstruksi === "LA" || konstruksi.startsWith("LA+")
          ? "Topang-Sudut"
          : "Tumpu";

      const garduCfg = l.gardus?.[idx];
      const schoorCfg = l.schoors?.[idx];

      // Cek item yang belum punya padanan simbol skematik resmi
      const attr = l.poleAttributes?.[idx];
      if (attr?.hasArrester) {
        unsyncedItems.push({
          category: "Aksesoris Tiang",
          title: "Lightning Arrester (LA)",
          location: `Layer ${l.label} - Tiang T.${idx + 1}`,
          detail: "Belum ada simbol skematik mandiri untuk arrester (diakomodasi dalam RAB saja).",
        });
      }
      if (attr?.hasGrounding) {
        unsyncedItems.push({
          category: "Aksesoris Tiang",
          title: "Sistem Grounding / Pembumian",
          location: `Layer ${l.label} - Tiang T.${idx + 1}`,
          detail: "Belum ada simbol skematik mandiri untuk grounding.",
        });
      }
      if (attr?.hasCutOut) {
        unsyncedItems.push({
          category: "Aksesoris Tiang",
          title: "Fused Cut Out (FCO)",
          location: `Layer ${l.label} - Tiang T.${idx + 1}`,
          detail: "Belum ada simbol skematik mandiri untuk FCO.",
        });
      }

      let resolvedSchoor = schoorCfg;
      if (resolvedSchoor && resolvedSchoor.rotation === undefined && l.poles.length >= 2) {
        const midLatRad = (p[0] * Math.PI) / 180;
        const cosLat = Math.cos(midLatRad);
        const toScreenVec = (from: [number, number], to: [number, number]) => {
          const dx = (to[1] - from[1]) * cosLat;
          const dy = -(to[0] - from[0]);
          const len = Math.hypot(dx, dy) || 1;
          return { x: dx / len, y: dy / len };
        };
        let dirX = 0;
        let dirY = 0;
        if (idx === 0) {
          const vNext = toScreenVec(p, l.poles[1]);
          dirX = -vNext.x;
          dirY = -vNext.y;
        } else if (idx === l.poles.length - 1) {
          const vPrev = toScreenVec(l.poles[idx - 1], p);
          dirX = vPrev.x;
          dirY = vPrev.y;
        } else {
          const u1 = toScreenVec(p, l.poles[idx - 1]);
          const u2 = toScreenVec(p, l.poles[idx + 1]);
          const sumX = u1.x + u2.x;
          const sumY = u1.y + u2.y;
          const sumLen = Math.hypot(sumX, sumY);
          if (sumLen > 0.08) {
            // Bisector exterior points opposite the concave interior sum
            dirX = -sumX / sumLen;
            dirY = -sumY / sumLen;
          } else {
            // Nearly collinear: pick outward perpendicular based on offsetSide
            const sideSign = (l.offsetSide ?? 4) >= 0 ? 1 : -1;
            dirX = -u2.y * sideSign;
            dirY = u2.x * sideSign;
          }
        }
        const autoAngle = Math.round(((Math.atan2(dirX, -dirY) * 180) / Math.PI + 360) % 360);
        resolvedSchoor = { ...resolvedSchoor, rotation: autoAngle };
      }

      if (!mapPolesMap.has(canonicalId)) {
        const sisipCfg = l.sisipPoles?.[idx];
        // Uprating tiang: tiang existing diganti tiang baru (tampil sebagai tiang baru di skematik)
        const upTiang = findTiangUpratingAt(l, idx)?.tiang;
        const effStatus = sisipCfg || upTiang
          ? "Perluasan"
          : garduCfg?.status === "Existing"
          ? "Existing"
          : l.statusJaringan || "Rencana";
        const isEffExist = isStatusExisting(effStatus);
        const isAutoGroundedPole = !isEffExist && !isUnderground && layerGrounded.has(idx);
        const effMat = upTiang?.material ?? sisipCfg?.material ?? mat;
        const effTinggi = upTiang?.tinggi ?? sisipCfg?.tinggi ?? (l.tinggiTiang || (isTM ? 12 : 9));
        const effKekuatan = upTiang?.kekuatan ?? sisipCfg?.kekuatan ?? (l.kekuatanTiang || 200);
        mapPolesMap.set(canonicalId, {
          canonicalId,
          sourceId: `map_pole_${canonicalId}`,
          lat: p[0],
          lng: p[1],
          label: garduCfg ? `G.${idx + 1}` : `T.${idx + 1}`,
          layerId: l.id,
          poleIdx: idx,
          statusJaringan: effStatus,
          isPoleExisting: isEffExist,
          jenisJaringan: l.jenisJaringan,
          materialTiang: effMat,
          tinggiTiang: effTinggi,
          kekuatanTiang: effKekuatan,
          posisiTiang: posisi,
          konstruksi,
          gardu: garduCfg,
          schoor: resolvedSchoor,
          poleAttributes: l.poleAttributes,
          isStartPoint: titikPengambilanKeys.has(`${l.id}-${idx}`),
          autoArrester: isTM && isAutoGroundedPole,
          autoGrounding: !isTM && isAutoGroundedPole,
        });
      } else {
        // Jika sudah ada (junction host atau endpoint snap), gabungkan atribut terkuat
        const existing = mapPolesMap.get(canonicalId)!;
        const sisipCfg = l.sisipPoles?.[idx];
        if (!sisipCfg && (isStatusExisting(l.statusJaringan) || garduCfg?.status === "Existing")) {
          existing.isPoleExisting = true;
          existing.statusJaringan = "Existing";
        }
        if (titikPengambilanKeys.has(`${l.id}-${idx}`)) {
          existing.isStartPoint = true;
        }
        if (garduCfg && !existing.gardu) existing.gardu = garduCfg;
        if (resolvedSchoor && !existing.schoor) existing.schoor = resolvedSchoor;
        if (l.konstruksiOverrides?.[idx]) {
          existing.konstruksi = l.konstruksiOverrides[idx];
        } else if (hostJunction) {
          existing.konstruksi = resolveHostJunctionDisplayCode(
            l,
            idx,
            computedKonst || (isTM ? "A1" : "S"),
            activeLayers,
            junctions
          );
        } else {
          const replaceableCodes = new Set(["S", "FDE", "A1", "BDL+DE", "A3 Pole", "A3 Branch", ""]);
          if (
            replaceableCodes.has(existing.konstruksi) &&
            konstruksi &&
            !replaceableCodes.has(konstruksi)
          ) {
            existing.konstruksi = konstruksi;
          }
        }
      }
    });
  });

  // 3. Proyeksikan koordinat GPS ke kanvas untuk seluruh tiang & Standalone Box APP peta
  const coordsToProject = [
    ...Array.from(mapPolesMap.values()).map((p) => ({
      id: p.sourceId,
      lat: p.lat,
      lng: p.lng,
    })),
    ...standaloneBoxApps.map((app) => ({
      id: `map_standalone_app_${app.id}`,
      lat: app.lat,
      lng: app.lng,
    })),
  ];
  const { project: canvasProjector, pxPerMeter } = createGeoToCanvasProjectorInfo(coordsToProject);
  const projectedPositions = projectCoordinatesToCanvas(coordsToProject);

  // 4. Cocokkan dengan node skematik saat ini (Re-sync & Diffing)
  const currentNodesBySourceId = new Map<string, SchematicNode>();
  const manualNodes: SchematicNode[] = [];

  (currentSchematic.nodes || []).forEach((n) => {
    if (n.sourceId) {
      currentNodesBySourceId.set(n.sourceId, n);
    } else {
      manualNodes.push(n);
    }
  });

  const toAddNodes: SchematicNode[] = [];
  const toUpdateNodes: NodeDiff[] = [];
  const candidateNodes: SchematicNode[] = [...manualNodes];

  mapPolesMap.forEach((pole) => {
    const existing = currentNodesBySourceId.get(pole.sourceId);
    const proj = projectedPositions.get(pole.sourceId) || { x: 400, y: 300 };

    const isTM =
      pole.jenisJaringan.startsWith("SUTM") ||
      pole.jenisJaringan.startsWith("SKUTM") ||
      pole.jenisJaringan.startsWith("SKTM");

    let nodeType: SchematicNodeType = "tiang-rencana";
    if (pole.gardu) {
      nodeType = "gardu";
    } else if (isStatusExisting(pole.statusJaringan) || pole.isPoleExisting) {
      nodeType = "tiang-existing";
    } else if (isTM) {
      nodeType = "tiang-tm";
    } else {
      nodeType = "tiang-tr";
    }

    const schoorData = pole.schoor
      ? {
          jenis: pole.schoor.jenis,
          rotation: pole.schoor.rotation,
          tipe: "Standar" as const,
        }
      : undefined;

    const perPoleAttr = pole.poleAttributes?.[pole.poleIdx];
    const isArresterNet =
      pole.jenisJaringan.includes("SUTM") || pole.jenisJaringan === "SKUTM";
    const hasArrester = perPoleAttr?.hasArrester ?? Boolean((isArresterNet && !!pole.gardu) || pole.autoArrester);
    const hasGrounding = perPoleAttr?.hasGrounding ?? Boolean(pole.autoGrounding);
    const hasCutOut = perPoleAttr?.hasCutOut ?? !!pole.gardu;

    if (!existing) {
      // 🟢 Node Baru (Add)
      const newNode: SchematicNode = {
        id: `node_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        sourceId: pole.sourceId,
        geoPlaced: true,
        schematicPlaced: true,
        type: nodeType,
        x: proj.x,
        y: proj.y,
        lat: pole.lat,
        lng: pole.lng,
        label: pole.label,
        kategori: isTM ? "TM" : "TR",
        materialTiang: pole.materialTiang,
        tinggiTiang: pole.tinggiTiang,
        kekuatanTiang: pole.kekuatanTiang,
        posisiTiang: pole.posisiTiang,
        konstruksi: pole.konstruksi,
        hasArrester,
        hasGrounding,
        hasCutOut,
        isStartPoint: pole.isStartPoint,
        garduJenis: pole.gardu?.jenis,
        garduStatus: pole.gardu?.status,
        isPoleExisting: pole.isPoleExisting,
        namaGardu: pole.gardu?.namaGardu,
        trafoKva:
          pole.gardu?.uprating?.enabled && pole.gardu?.uprating?.trafoBaru
            ? parseKva(pole.gardu.uprating.trafoBaru)
            : pole.gardu?.trafo
            ? parseKva(pole.gardu.trafo)
            : undefined,
        trafoLamaKva:
          pole.gardu?.uprating?.enabled && pole.gardu?.uprating?.trafoLama
            ? parseKva(pole.gardu.uprating.trafoLama)
            : undefined,
        upratingTrafo: Boolean(pole.gardu?.uprating?.enabled),
        garduPole2Konstruksi: pole.gardu?.pole2Konstruksi,
        garduPortalTraves: pole.gardu?.portalTraves,
        rotationDeg:
          pole.gardu?.rotationDeg ||
          (pole.gardu?.orientasi === "Vertikal" ? 90 : 0),
        offsetX: 0,
        offsetY: 0,
        schoor: schoorData,
      };
      toAddNodes.push(newNode);
      candidateNodes.push(newNode);
    } else {
      // 🔵 Node Sudah Ada (Update atribut, pertahankan posisi x/y)
      const changes: string[] = [];
      if (existing.materialTiang !== pole.materialTiang) {
        changes.push(`Material: ${existing.materialTiang || "-"} → ${pole.materialTiang}`);
      }
      if (existing.tinggiTiang !== pole.tinggiTiang) {
        changes.push(`Tinggi: ${existing.tinggiTiang || "-"}m → ${pole.tinggiTiang}m`);
      }
      if (existing.kekuatanTiang !== pole.kekuatanTiang) {
        changes.push(`Kekuatan: ${existing.kekuatanTiang || "-"} daN → ${pole.kekuatanTiang} daN`);
      }
      if (existing.konstruksi !== pole.konstruksi) {
        changes.push(`Konstruksi: ${existing.konstruksi || "-"} → ${pole.konstruksi}`);
      }
      if (pole.gardu && existing.garduJenis !== pole.gardu.jenis) {
        changes.push(`Gardu: ${existing.garduJenis || "-"} → ${pole.gardu.jenis}`);
      }
      if (pole.schoor && existing.schoor?.jenis !== pole.schoor.jenis) {
        changes.push(`Schoor: ${existing.schoor?.jenis || "-"} → ${pole.schoor.jenis}`);
      }

      const posDiff = syncPositionsFromMap
        ? Math.hypot(existing.x - proj.x, existing.y - proj.y)
        : 0;
      if (posDiff > 4) {
        changes.push("Posisi & belokan diselaraskan ke koordinat peta");
      }
      if (existing.posisiTiang !== pole.posisiTiang) {
        changes.push(`Posisi tiang: ${existing.posisiTiang || "-"} → ${pole.posisiTiang}`);
      }
      if (Boolean(existing.isStartPoint) !== Boolean(pole.isStartPoint)) {
        changes.push(
          pole.isStartPoint
            ? "Ditandai sebagai Titik Pengambilan (Start)"
            : "Tanda Titik Pengambilan dipindahkan"
        );
      }

      const updatedNode: SchematicNode = {
        ...existing,
        // Selaraskan ke posisi Peta (North=UP 1:1) saat syncPositionsFromMap aktif
        x: syncPositionsFromMap ? proj.x : existing.x,
        y: syncPositionsFromMap ? proj.y : existing.y,
        lat: pole.lat,
        lng: pole.lng,
        isStartPoint: pole.isStartPoint,
        offsetX: existing.offsetX ?? 0,
        offsetY: existing.offsetY ?? 0,
        rotationDeg: existing.rotationDeg ?? (pole.gardu?.rotationDeg || 0),
        // PERBARUI ATRIBUT TEKNIS DARI PETA
        type: nodeType,
        kategori: isTM ? "TM" : "TR",
        materialTiang: pole.materialTiang,
        tinggiTiang: pole.tinggiTiang,
        kekuatanTiang: pole.kekuatanTiang,
        posisiTiang: pole.posisiTiang,
        konstruksi: pole.konstruksi,
        hasArrester: hasArrester || existing.hasArrester,
        hasGrounding: hasGrounding || existing.hasGrounding,
        hasCutOut: hasCutOut || existing.hasCutOut,
        garduJenis: pole.gardu?.jenis,
        garduStatus: pole.gardu?.status,
        isPoleExisting: pole.isPoleExisting,
        namaGardu: pole.gardu?.namaGardu,
        trafoKva:
          pole.gardu?.uprating?.enabled && pole.gardu?.uprating?.trafoBaru
            ? parseKva(pole.gardu.uprating.trafoBaru)
            : pole.gardu?.trafo
            ? parseKva(pole.gardu.trafo)
            : existing.trafoKva,
        trafoLamaKva:
          pole.gardu?.uprating?.enabled && pole.gardu?.uprating?.trafoLama
            ? parseKva(pole.gardu.uprating.trafoLama)
            : undefined,
        upratingTrafo: Boolean(pole.gardu?.uprating?.enabled),
        garduPole2Konstruksi: pole.gardu?.pole2Konstruksi,
        garduPortalTraves: pole.gardu?.portalTraves,
        schoor: schoorData,
      };

      if (changes.length > 0) {
        toUpdateNodes.push({ node: updatedNode, isNew: false, changes });
      }
      candidateNodes.push(updatedNode);
    }
  });

  const standaloneAppSourceIds = new Set<string>();
  standaloneBoxApps.forEach((app) => {
    const srcId = `map_standalone_app_${app.id}`;
    standaloneAppSourceIds.add(srcId);
    const existing = currentNodesBySourceId.get(srcId);
    const proj = projectedPositions.get(srcId) || { x: 400, y: 300 };
    const kvaNum = parseKva(app.config?.kva) || 41.5;
    const lbl = app.config?.label || `Box APP ${app.config?.kva || "41.5"} kVA`;
    const boxDudukan = app.config?.dudukan || "Tembok";
    const boxStatus = app.config?.status || "Baru";
    const boxType = app.config?.jenisPengukuran;
    const boxOldKva = app.config?.oldKva ? parseKva(app.config.oldKva) : undefined;
    const boxOldType = app.config?.oldJenisPengukuran;
    const boxOldDudukan = app.config?.oldDudukan;
    const boxBongkarRangkaLama = app.config?.bongkarRangkaLama;
    const boxPasangRangkaBaru = app.config?.pasangRangkaBaru;

    if (!existing) {
      const newAppNode: SchematicNode = {
        id: `node_app_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        sourceId: srcId,
        geoPlaced: true,
        schematicPlaced: true,
        type: "box-app",
        x: proj.x,
        y: proj.y,
        lat: app.lat,
        lng: app.lng,
        label: lbl,
        boxKva: kvaNum,
        boxType,
        boxDudukan,
        boxStatus,
        boxOldKva,
        boxOldType,
        boxOldDudukan,
        boxBongkarRangkaLama,
        boxPasangRangkaBaru,
      };
      toAddNodes.push(newAppNode);
      candidateNodes.push(newAppNode);
    } else {
      const changes: string[] = [];
      if (existing.label !== lbl) changes.push(`Label Box APP: ${existing.label || "-"} → ${lbl}`);
      if (existing.boxKva !== kvaNum) changes.push(`Daya Box APP: ${existing.boxKva || "-"} → ${kvaNum} kVA`);
      if (existing.boxStatus !== boxStatus) changes.push(`Status Box APP: ${existing.boxStatus || "-"} → ${boxStatus}`);
      const updatedAppNode: SchematicNode = {
        ...existing,
        x: syncPositionsFromMap ? proj.x : existing.x,
        y: syncPositionsFromMap ? proj.y : existing.y,
        lat: app.lat,
        lng: app.lng,
        label: lbl,
        boxKva: kvaNum,
        boxType,
        boxDudukan,
        boxStatus,
        boxOldKva,
        boxOldType,
        boxOldDudukan,
        boxBongkarRangkaLama,
        boxPasangRangkaBaru,
      };
      if (changes.length > 0) {
        toUpdateNodes.push({ node: updatedAppNode, isNew: false, changes });
      }
      candidateNodes.push(updatedAppNode);
    }
  });

  // 🟠 Node yang dihapus di peta (ada di skematik tapi tidak di peta)
  const toDeleteNodes: SchematicNode[] = [];
  currentNodesBySourceId.forEach((node, sId) => {
    const isRemoved = sId.startsWith("map_standalone_app_")
      ? !standaloneAppSourceIds.has(sId)
      : !mapPolesMap.has(sId.replace("map_pole_", ""));
    if (isRemoved) {
      toDeleteNodes.push(node);
      // Jika user memilih untuk mempertahankan, tetap masukkan ke candidateNodes
      if (!deleteRemovedNodes || excludedDeleteNodeIds.has(node.id)) {
        candidateNodes.push(node);
      }
    }
  });

  // ─── Task 1: Fit-to-Canvas Guard ──────────────────────────────────────────
  // Periksa apakah ada node baru yang melebihi batas area gambar [40, 1160] x [40, 460]
  // Jika ya, skalakan SERAGAM (tanpa stretch) dan pusatkan di dalam area gambar.
  let applyFitTransform = (pt: { x: number; y: number }) => pt;
  if (toAddNodes.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    toAddNodes.forEach((n) => {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    });

    const targetW = DRAWING_FRAME.WIDTH - 2 * DRAWING_FRAME.MARGIN; // 1120
    const targetH = DRAWING_FRAME.HEIGHT - 2 * DRAWING_FRAME.MARGIN; // 420

    if (
      minX < DRAWING_FRAME.MARGIN ||
      maxX > DRAWING_FRAME.WIDTH - DRAWING_FRAME.MARGIN ||
      minY < DRAWING_FRAME.MARGIN ||
      maxY > DRAWING_FRAME.HEIGHT - DRAWING_FRAME.MARGIN
    ) {
      const spanX = Math.max(1, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      const fitScale = Math.min(targetW / spanX, targetH / spanY);
      const renderedW = spanX * fitScale;
      const renderedH = spanY * fitScale;
      const offX = DRAWING_FRAME.MARGIN + (targetW - renderedW) / 2;
      const offY = DRAWING_FRAME.MARGIN + (targetH - renderedH) / 2;

      applyFitTransform = (pt: { x: number; y: number }) => ({
        x: Math.round(offX + (pt.x - minX) * fitScale),
        y: Math.round(offY + (pt.y - minY) * fitScale),
      });

      toAddNodes.forEach((n) => {
        const fitted = applyFitTransform(n);
        n.x = fitted.x;
        n.y = fitted.y;
      });
    }
  }

  // Map untuk lookup ID node kandidat berdasarkan sourceId
  const candidateNodeIdBySourceId = new Map<string, string>();
  candidateNodes.forEach((n) => {
    if (n.sourceId) candidateNodeIdBySourceId.set(n.sourceId, n.id);
  });

  // 5. Ekstraksi kabel / span dari peta
  interface ExtractedSpan {
    sourceId: string;
    fromSourceId: string;
    toSourceId: string;
    lengthM: number;
    geoLengthM?: number;
    jenisJaringan: string;
    konduktorJenis: "AAAC" | "AAAC/S";
    kondukturUkuran: number;
    statusJaringan: string;
    fromGarduTiang2?: boolean;
    toGarduTiang2?: boolean;
  }

  const mapSpans: ExtractedSpan[] = [];

  activeLayers.forEach((l) => {
    const isTR =
      l.jenisJaringan.startsWith("SUTR") ||
      l.jenisJaringan.startsWith("SKUTR") ||
      l.jenisJaringan.startsWith("SKTR") ||
      l.jenisJaringan.startsWith("SR");

    for (let i = 0; i < l.poles.length - 1; i++) {
      const fromApp = standaloneAppByPoleKey.get(`${l.id}_${i}`);
      const toApp = standaloneAppByPoleKey.get(`${l.id}_${i + 1}`);
      const fromCan = fromApp ? `app_${fromApp.id}` : getCanonicalKey(l.id, i);
      const toCan = toApp ? `app_${toApp.id}` : getCanonicalKey(l.id, i + 1);
      const fromSourceId = fromApp ? `map_standalone_app_${fromApp.id}` : `map_pole_${fromCan}`;
      const toSourceId = toApp ? `map_standalone_app_${toApp.id}` : `map_pole_${toCan}`;

      // Jarak nyata geodesik (meter)
      const rawDist = haversineMeters(l.poles[i][0], l.poles[i][1], l.poles[i + 1][0], l.poles[i + 1][1]);
      const dist = Math.max(1, Math.round(rawDist));

      const spanSourceId = `map_span_${fromCan}_${toCan}`;
      // Uprating konduktor: ruas existing ini diganti konduktor baru
      const upKond = (l.upratingSpans || []).find(
        (sp) => sp.konduktor && i >= Math.min(sp.startPoleIdx, sp.endPoleIdx) && i + 1 <= Math.max(sp.startPoleIdx, sp.endPoleIdx)
      )?.konduktor;
      const upJenis = upKond ? resolveUpratingSideJenis(l.jenisJaringan, upKond.side) : undefined;
      mapSpans.push({
        sourceId: spanSourceId,
        fromSourceId,
        toSourceId,
        lengthM: dist,
        geoLengthM: rawDist,
        jenisJaringan: upJenis ?? l.jenisJaringan,
        konduktorJenis: ((upKond?.konduktorJenis ?? l.konduktorJenis) === "AAAC" ? "AAAC" : "AAAC/S") as "AAAC" | "AAAC/S",
        kondukturUkuran: upKond?.kondukturUkuran ?? (l.kondukturUkuran || (isTR ? 70 : 70)),
        statusJaringan: upKond ? "Perluasan" : l.statusJaringan || "Rencana",
        // Pilihan titik sambung Tiang 2 Gardu Portal (tampilan saja)
        fromGarduTiang2: i === 0 && Boolean(l.garduTiang2?.start) ? true : undefined,
        toGarduTiang2: i + 1 === l.poles.length - 1 && Boolean(l.garduTiang2?.end) ? true : undefined,
      });
    }
  });

  // Ekstraksi kabel penghubung antar-layer (connections) jika ada
  const mapConnections = (
    mapData as { connections?: { id: number; from: [number, number]; to: [number, number] }[] }
  ).connections || [];
  if (mapConnections.length > 0) {
    const allPolesList = Array.from(mapPolesMap.values());
    const findClosestSourceId = (coord: [number, number]): string | undefined => {
      let bestId: string | undefined;
      let bestDist = Infinity;
      for (const pl of allPolesList) {
        const d = haversineMeters(coord[0], coord[1], pl.lat, pl.lng);
        if (d < bestDist) {
          bestDist = d;
          bestId = pl.sourceId;
        }
      }
      return bestDist <= 25 ? bestId : undefined;
    };

    mapConnections.forEach((conn) => {
      const fromSrc = findClosestSourceId(conn.from);
      const toSrc = findClosestSourceId(conn.to);
      if (!fromSrc || !toSrc || fromSrc === toSrc) return;
      const alreadyExists = mapSpans.some(
        (s) =>
          (s.fromSourceId === fromSrc && s.toSourceId === toSrc) ||
          (s.fromSourceId === toSrc && s.toSourceId === fromSrc)
      );
      if (alreadyExists) return;
      const rawDist = haversineMeters(conn.from[0], conn.from[1], conn.to[0], conn.to[1]);
      const dist = Math.max(1, Math.round(rawDist));
      const fromPoleMeta = allPolesList.find((pl) => pl.sourceId === fromSrc);
      const firstLayer = activeLayers[0];
      mapSpans.push({
        sourceId: `map_conn_${conn.id}`,
        fromSourceId: fromSrc,
        toSourceId: toSrc,
        lengthM: dist,
        geoLengthM: rawDist,
        jenisJaringan: fromPoleMeta?.jenisJaringan || firstLayer?.jenisJaringan || "SUTM",
        konduktorJenis: "AAAC/S",
        kondukturUkuran: firstLayer?.kondukturUkuran || 70,
        statusJaringan: fromPoleMeta?.statusJaringan || firstLayer?.statusJaringan || "Perluasan",
      });
    });
  }

  // Normalisasi status "Ujung" / "BDL+DE" pada node sambungan yang punya >= 2 jalur terhubung
  const spanDegree = new Map<string, number>();
  mapSpans.forEach((s) => {
    spanDegree.set(s.fromSourceId, (spanDegree.get(s.fromSourceId) || 0) + 1);
    spanDegree.set(s.toSourceId, (spanDegree.get(s.toSourceId) || 0) + 1);
  });
  candidateNodes.forEach((cn) => {
    if (!cn.sourceId) return;
    const deg = spanDegree.get(cn.sourceId) || 0;
    if (deg >= 2 && cn.posisiTiang === "Ujung") {
      cn.posisiTiang = cn.konstruksi === "LA" || cn.konstruksi === "2xA3" || cn.konstruksi === "A2"
        ? "Topang-Sudut"
        : "Tumpu";
      if (cn.konstruksi === "BDL+DE") {
        cn.konstruksi = "LA";
      }
    }
  });

  // 6. Cocokkan edges skematik
  const currentEdgesBySourceId = new Map<string, SchematicEdge>();
  const manualEdges: SchematicEdge[] = [];

  (currentSchematic.edges || []).forEach((e) => {
    if (e.sourceId) {
      currentEdgesBySourceId.set(e.sourceId, e);
    } else {
      manualEdges.push(e);
    }
  });

  const toAddEdges: SchematicEdge[] = [];
  const toUpdateEdges: EdgeDiff[] = [];
  const candidateEdges: SchematicEdge[] = [...manualEdges];

  mapSpans.forEach((span) => {
    const fromNodeId = candidateNodeIdBySourceId.get(span.fromSourceId);
    const toNodeId = candidateNodeIdBySourceId.get(span.toSourceId);

    if (!fromNodeId || !toNodeId) return;

    const existingEdge = currentEdgesBySourceId.get(span.sourceId);

    const isTR =
      span.jenisJaringan.startsWith("SUTR") ||
      span.jenisJaringan.startsWith("SKUTR") ||
      span.jenisJaringan.startsWith("SKTR") ||
      span.jenisJaringan.startsWith("SR");

    let edgeType: SchematicEdgeType = "kabel-rencana";
    if (isStatusExisting(span.statusJaringan)) {
      edgeType = "kabel-existing";
    } else if (isTR) {
      edgeType = "kabel-tr";
    } else {
      edgeType = "kabel-tm";
    }

    if (!existingEdge) {
      const newEdge: SchematicEdge = {
        id: `edge_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
        sourceId: span.sourceId,
        geoPlaced: true,
        schematicPlaced: true,
        type: edgeType,
        fromNodeId,
        toNodeId,
        lengthM: span.lengthM,
        geoLengthM: span.geoLengthM,
        jenisJaringan: span.jenisJaringan,
        statusJaringan: span.statusJaringan,
        konduktorJenis: span.konduktorJenis,
        kondukturUkuran: span.kondukturUkuran,
        fromGarduTiang2: span.fromGarduTiang2,
        toGarduTiang2: span.toGarduTiang2,
      };
      toAddEdges.push(newEdge);
      candidateEdges.push(newEdge);
    } else {
      const changes: string[] = [];
      if (existingEdge.lengthM !== span.lengthM) {
        changes.push(`Panjang: ${existingEdge.lengthM}m → ${span.lengthM}m`);
      }
      if (existingEdge.jenisJaringan !== span.jenisJaringan) {
        changes.push(`Jenis: ${existingEdge.jenisJaringan} → ${span.jenisJaringan}`);
      }
      if (existingEdge.statusJaringan !== span.statusJaringan) {
        changes.push(`Status: ${existingEdge.statusJaringan || "-"} → ${span.statusJaringan}`);
      }
      if (
        Boolean(existingEdge.fromGarduTiang2) !== Boolean(span.fromGarduTiang2) ||
        Boolean(existingEdge.toGarduTiang2) !== Boolean(span.toGarduTiang2)
      ) {
        changes.push("Titik sambung Gardu Portal (Tiang 1/Tiang 2)");
      }

      const updatedEdge: SchematicEdge = {
        ...existingEdge,
        fromNodeId,
        toNodeId,
        type: edgeType,
        lengthM: span.lengthM,
        geoLengthM: span.geoLengthM,
        jenisJaringan: span.jenisJaringan,
        statusJaringan: span.statusJaringan,
        konduktorJenis: span.konduktorJenis,
        kondukturUkuran: span.kondukturUkuran,
        fromGarduTiang2: span.fromGarduTiang2,
        toGarduTiang2: span.toGarduTiang2,
      };

      if (changes.length > 0) {
        toUpdateEdges.push({ edge: updatedEdge, isNew: false, changes });
      }
      candidateEdges.push(updatedEdge);
    }
  });

  const toDeleteEdges: SchematicEdge[] = [];
  currentEdgesBySourceId.forEach((edge, sId) => {
    if (!mapSpans.some((s) => s.sourceId === sId)) {
      toDeleteEdges.push(edge);
      if (!deleteRemovedNodes) {
        candidateEdges.push(edge);
      }
    }
  });

  // 6b. Bangun / selaraskan rintangan Jalan dari peta (OSM + koridor fallback) tanpa menghapus gambar manual user
  const combinedRoads = buildCombinedMapRoads(activeLayers, mapData.roads || []);
  const currentObstacles = currentSchematic.obstacles || [];
  const isMapSyncedAnnotation = (o: SchematicObstacle) =>
    Boolean(o.sourceId?.startsWith("map_note_") || o.sourceId?.startsWith("map_ann_"));
  const manualObstacles = currentObstacles.filter(
    (o) => !o.sourceId?.startsWith("map_road_") && !isMapSyncedAnnotation(o)
  );
  const existingMapRoadsBySourceId = new Map<string, SchematicObstacle>();
  currentObstacles.forEach((o) => {
    if (o.sourceId?.startsWith("map_road_")) {
      existingMapRoadsBySourceId.set(o.sourceId, o);
    }
  });

  const syncedRoadObstacles: SchematicObstacle[] = [];
  combinedRoads.forEach((road) => {
    const srcId = `map_road_${road.id}`;
    const rawPts: { x: number; y: number }[] = [];
    road.points.forEach((p) => {
      const projected = applyFitTransform(canvasProjector(p[0], p[1]));
      if (
        rawPts.length === 0 ||
        Math.hypot(
          projected.x - rawPts[rawPts.length - 1].x,
          projected.y - rawPts[rawPts.length - 1].y
        ) >= 3
      ) {
        rawPts.push(projected);
      }
    });
    if (rawPts.length < 2) return;

    const existingRoad = existingMapRoadsBySourceId.get(srcId);
    const midPt = rawPts[Math.floor(rawPts.length / 2)];
    const physPx = (road.widthM ?? (road.kind === "road" ? 4.0 : 2.4)) * pxPerMeter;
    const proportionalRoadWidth =
      road.kind === "road"
        ? Math.round(Math.max(6, Math.min(12, physPx)))
        : Math.round(Math.max(4, Math.min(7, physPx)));
    const hasCustomWidth =
      existingRoad?.roadWidth !== undefined &&
      existingRoad.roadWidth !== 22 &&
      existingRoad.roadWidth !== 11;
    syncedRoadObstacles.push({
      id: existingRoad?.id || `obs_road_${road.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      sourceId: srcId,
      type: "obstacle",
      obstacleType: road.kind,
      x: midPt.x,
      y: midPt.y,
      points: rawPts,
      roadWidth: hasCustomWidth ? existingRoad!.roadWidth : proportionalRoadWidth,
      label: existingRoad?.label ?? road.name,
    });
  });

  // 6c. Box catatan & simbol pendukung (garis, panah, kotak, elips, pagar) dari peta
  const existingSyncedAnnBySourceId = new Map<string, SchematicObstacle>();
  currentObstacles.forEach((o) => {
    if (isMapSyncedAnnotation(o) && o.sourceId) existingSyncedAnnBySourceId.set(o.sourceId, o);
  });
  const syncedAnnotationObstacles: SchematicObstacle[] = [];
  (mapData.mapNotes || []).forEach((note) => {
    const srcId = `map_note_${note.id}`;
    const anchor = applyFitTransform(canvasProjector(note.lat, note.lng));
    const existing = existingSyncedAnnBySourceId.get(srcId);
    const lines: string[] = [];
    const noteWorks = getNoteWorks(note);
    if (noteWorks.length > 0) lines.push(`[${getWorksBadgeText(noteWorks)}]`);
    const target = sanitizeNoteTargetLabel(note.targetLabel);
    if (target) lines.push(target);
    if (note.text?.trim()) lines.push(note.text.trim());
    formatMapNoteSummaryLines(note).forEach((rabLine) => lines.push(`RAB: ${rabLine}`));
    const offX = note.offsetX ?? DEFAULT_NOTE_OFFSET.offsetX;
    const offY = note.offsetY ?? DEFAULT_NOTE_OFFSET.offsetY;
    syncedAnnotationObstacles.push({
      id: existing?.id || `obs_note_map_${note.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      sourceId: srcId,
      type: "obstacle",
      obstacleType: "note",
      x: existing ? existing.x : Math.round(anchor.x + offX),
      y: existing ? existing.y : Math.round(anchor.y + offY),
      text: lines.join("\n") || "-",
      color: existing?.color || getMapNoteStyle(note.color).bgHex,
      anchor: { x: Math.round(anchor.x), y: Math.round(anchor.y) },
    });
  });
  (mapData.mapAnnotations || []).forEach((ann) => {
    if (!ann.points || ann.points.length < 2) return;
    const srcId = `map_ann_${ann.id}`;
    const existing = existingSyncedAnnBySourceId.get(srcId);
    const pts = ann.points.map((p) => {
      const pr = applyFitTransform(canvasProjector(p[0], p[1]));
      return { x: Math.round(pr.x), y: Math.round(pr.y) };
    });
    const baseId = existing?.id || `obs_ann_map_${ann.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const strokeWidth = Math.max(1, Math.min(6, Math.round((ann.weight || 3) * 0.7 * 2) / 2));
    if (ann.kind === "fence") {
      syncedAnnotationObstacles.push({
        id: baseId,
        sourceId: srcId,
        type: "obstacle",
        obstacleType: "fence",
        x: pts[0].x,
        y: pts[0].y,
        points: pts,
        roadWidth: 4,
        label: ann.label || "Pagar",
      });
      return;
    }
    if (ann.kind === "rect" || ann.kind === "ellipse") {
      const [p1, p2] = pts;
      syncedAnnotationObstacles.push({
        id: baseId,
        sourceId: srcId,
        type: "obstacle",
        obstacleType: "shape",
        shapeKind: ann.kind,
        x: Math.round((p1.x + p2.x) / 2),
        y: Math.round((p1.y + p2.y) / 2),
        width: Math.max(20, Math.abs(p2.x - p1.x)),
        height: Math.max(14, Math.abs(p2.y - p1.y)),
        rotationDeg: 0,
        strokeColor: ann.color,
        strokeWidth,
        dashed: ann.dashed,
        fillColor: "none",
        label: ann.label,
      });
      return;
    }
    syncedAnnotationObstacles.push({
      id: baseId,
      sourceId: srcId,
      type: "obstacle",
      obstacleType: "shape",
      shapeKind: ann.kind,
      x: pts[0].x,
      y: pts[0].y,
      points: pts,
      strokeColor: ann.color,
      strokeWidth,
      dashed: ann.dashed,
      label: ann.label,
    });
  });

  // 7. Bangun Candidate Schematic (Pertahankan obstacle manual & Kop yang ada)
  const cleanProjectName = !isPlaceholderJobName(mapData.projectName)
    ? mapData.projectName!.trim()
    : "";
  const startCoordStr = extractTitikPengambilanCoord(
    candidateNodes,
    activeLayers,
    junctions,
    rawConnections
  );
  const existingSurveyKop = currentSchematic.surveyData?.kop || currentSchematic.surveyForm?.kop;
  const candidateNama =
    (!isPlaceholderJobName(currentSchematic.kop?.namaPekerjaan)
      ? currentSchematic.kop.namaPekerjaan
      : "") ||
    (!isPlaceholderJobName(existingSurveyKop?.namaPekerjaan)
      ? existingSurveyKop?.namaPekerjaan || ""
      : "") ||
    cleanProjectName;

  const defaultKop: SchematicKop = {
    unit: "UP3 KUPANG - ULP KUPANG",
    namaPekerjaan: candidateNama,
    lokasi: "",
    nomorGambar: formatNomorGambarDefault(1),
    skala: "NOT TO SCALE (NTS)",
    ukuranKertas: "A2",
    disurveyOleh: "",
    tglSurvey: new Date().toISOString().slice(0, 10),
    diperiksaOleh: "",
    tglPeriksa: new Date().toISOString().slice(0, 10),
    disetujuiOleh: "",
    tglSetuju: new Date().toISOString().slice(0, 10),
  };

  const baseKop: SchematicKop = currentSchematic.kop
    ? {
        ...currentSchematic.kop,
        namaPekerjaan: candidateNama || currentSchematic.kop.namaPekerjaan,
      }
    : defaultKop;

  const { surveyData: syncedSurveyData, kop: syncedKop } = applyAutoSurveyMetadata(
    currentSchematic.surveyData || currentSchematic.surveyForm,
    baseKop,
    {
      namaPekerjaan: cleanProjectName,
      titikKoordinat: startCoordStr,
    }
  );

  const candidateSchematic: SchematicData = {
    ...currentSchematic,
    nodes: candidateNodes,
    edges: candidateEdges,
    obstacles: [...manualObstacles, ...syncedRoadObstacles, ...syncedAnnotationObstacles],
    kop: syncedKop,
    surveyData: syncedSurveyData,
  };

  // 8. Evaluasi Perbandingan RAB (Peta vs Skematik Hasil Sinkron)
  // Evaluasi RAB peta:
  const mapInputLayers = activeLayers.map((l) => {
    const normalizedGardus: Record<number, any> = {};
    if (l.gardus) {
      Object.entries(l.gardus).forEach(([k, g]: [string, any]) => {
        if (!g) return;
        normalizedGardus[Number(k)] = {
          ...g,
          trafo: g.trafo || (g.kapasitasKva ? `${g.kapasitasKva} kVA` : "50 kVA"),
        };
      });
    }
    const { branchIdxs, hostIdxs } = getLayerJunctionSets(l.id, junctions, activeLayers);
    return {
      id: l.id,
      label: l.label,
      poles: l.poles,
      line: l.line,
      jenisJaringan: l.jenisJaringan,
      statusJaringan: l.statusJaringan,
      tinggiTiang: l.tinggiTiang,
      materialTiang: l.materialTiang,
      kekuatanTiang: l.kekuatanTiang,
      posisiTiang: l.posisiTiang,
      konduktorJenis: l.konduktorJenis,
      kondukturUkuran: l.kondukturUkuran,
      kondukturUkuranTr: l.kondukturUkuranTr,
      kabelTipe: l.kabelTipe,
      gardus: normalizedGardus,
      schoors: l.schoors,
      boxApps: l.boxApps,
      konstruksiOverrides: l.konstruksiOverrides,
      poleData: (l as any).poleData,
      sisipPoles: l.sisipPoles,
      upratingSpans: l.upratingSpans,
      branchTapSpecs: buildBranchTapSpecsForLayer(l.id, activeLayers, junctions),
      suppressedBranchIdxs: branchIdxs,
      junctionHostIdxs: hostIdxs,
    };
  });

  const mapRab = calculateRabVolumes(mapInputLayers, {
    mapNotes: mapData.mapNotes,
    standaloneBoxApps: mapData.standaloneBoxApps,
  });
  const schematicRabInput = convertSchematicToRabLayers(candidateSchematic);
  const schematicRab = calculateRabVolumes(schematicRabInput);

  const mapRabTotal = mapRab.grandTotal;
  const schematicRabTotal = schematicRab.grandTotal;
  const rabDiff = Math.abs(mapRabTotal - schematicRabTotal);

  return {
    projectName: mapData.projectName || "Project Peta",
    hasDraft,
    draftPolesCount,
    draftEdgesCount,
    toAddNodes,
    toUpdateNodes,
    toDeleteNodes,
    toAddEdges,
    toUpdateEdges,
    toDeleteEdges,
    unsyncedItems,
    mapRabTotal,
    schematicRabTotal,
    rabDiff,
    candidateSchematic,
  };
}
