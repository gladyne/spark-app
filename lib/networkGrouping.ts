import type { NetworkLayer, JunctionInfo, GarduConfig, SisipPoleConfig } from "../types/spark";
import { haversineMeters } from "./geo";
import { computePoleTypes, computeGroundedIndices, countPoleTypes, isDualSutmSkutr, parseDualKonstruksiOverride, resolveSameTypeJunctionMerge } from "./computePoleData";
import type { LayerStat, PoleSpecStat } from "../components/modals/RekapModal";

export interface BranchTapSpec {
  poleIdx: number;
  jenisJaringan: string;
  konstruksiCode: string;
  konduktorUkuran?: number;
  hostKonduktorUkuran?: number;
  kabelTipe?: string;
  isExistingHost?: boolean;
  /** Sambungan tipe sama (bukan cabang): tidak ada material sambungan cabang */
  isMerged?: boolean;
  /** Konstruksi tunggal tiang host hasil penggabungan sambungan tipe sama */
  mergedHostCode?: string;
}

export interface BranchTapLayerLike {
  id: number;
  poles: [number, number][];
  jenisJaringan: string;
  statusJaringan: string;
  kondukturUkuran?: number;
  kabelTipe?: string;
  konstruksiOverrides?: Record<number, string>;
  sisipPoles?: Record<number, SisipPoleConfig>;
}

/**
 * Mengumpulkan spesifikasi cabang baru (Perluasan/Rencana) yang menancap pada tiang host layer tertentu,
 * agar material terminasi cabang (misal FDE + Sistim Kumisan JTR atau A3 + Live Line Connector JTM)
 * tetap dihitung ke RAB meski titik cabang disuppress secara topologi.
 */
export function buildBranchTapSpecsForLayer(
  hostLayerId: number,
  allLayers: BranchTapLayerLike[],
  junctions: JunctionInfo[]
): BranchTapSpec[] {
  const hostLayer = allLayers.find((l) => l.id === hostLayerId);
  if (!hostLayer) return [];

  const resolved = resolveJunctionSets(allLayers, junctions);
  const isExistingHost = Boolean(hostLayer.statusJaringan?.toLowerCase().includes("exist"));
  const specs: BranchTapSpec[] = [];

  const mergeCache = new Map<number, ReturnType<typeof resolveSameTypeJunctionMerge>>();
  for (const j of resolved.resolvedJunctions) {
    if (j.hostLayerId !== hostLayerId) continue;
    const bLayer = allLayers.find((l) => l.id === j.branchLayerId);
    if (!bLayer || bLayer.poles.length === 0) continue;

    // Sambungan tipe & status sama yang bukan cabang → satu konstruksi di tiang host
    if (!mergeCache.has(j.hostPoleIdx)) {
      mergeCache.set(
        j.hostPoleIdx,
        resolveSameTypeJunctionMerge(hostLayer, j.hostPoleIdx, allLayers, resolved.resolvedJunctions)
      );
    }
    const merge = mergeCache.get(j.hostPoleIdx)!;
    if (merge.mergedKeys.has(`${j.branchLayerId}-${j.branchPoleIdx}`)) {
      specs.push({
        poleIdx: j.hostPoleIdx,
        jenisJaringan: bLayer.jenisJaringan,
        konstruksiCode: "",
        isExistingHost,
        isMerged: true,
        mergedHostCode:
          merge.mergedCode && !(hostLayer.jenisJaringan.includes("SUTM") && merge.hasRealBranch)
            ? merge.mergedCode
            : undefined,
      });
      continue;
    }

    // Cabang berstatus Existing (selama bukan sisipan) tidak memerlukan material pasang baru
    const bSt = (bLayer.statusJaringan || "").toLowerCase();
    const bIsExist =
      (bSt.includes("exist") || bSt.includes("eksist")) &&
      !bLayer.sisipPoles?.[j.branchPoleIdx];
    if (bIsExist) continue;

    const { branchIdxs, hostIdxs } = getLayerJunctionSets(bLayer.id, resolved.resolvedJunctions, allLayers);
    const bTypes = computePoleTypes(
      bLayer.poles,
      bLayer.jenisJaringan,
      bLayer.konstruksiOverrides ?? {},
      branchIdxs,
      hostIdxs
    );
    const rawManual = bLayer.konstruksiOverrides?.[j.branchPoleIdx];
    const parsedManual = parseDualKonstruksiOverride(bLayer.jenisJaringan, rawManual);
    const rawCode = isDualSutmSkutr(bLayer.jenisJaringan)
      ? (parsedManual.jtrOverride || bTypes[j.branchPoleIdx]?.short || "")
      : (rawManual || bTypes[j.branchPoleIdx]?.short || "");

    specs.push({
      poleIdx: j.hostPoleIdx,
      jenisJaringan: bLayer.jenisJaringan,
      konstruksiCode: rawCode,
      konduktorUkuran: bLayer.kondukturUkuran || (bLayer.jenisJaringan === "SR" ? 10 : 70),
      hostKonduktorUkuran: hostLayer.kondukturUkuran || 70,
      kabelTipe: bLayer.kabelTipe,
      isExistingHost,
    });
  }

  return specs;
}

export interface DerivedJunctionGroup {
  groupKey: string;
  isUnified: boolean;
  displayName: string;
  layers: NetworkLayer[];
  layerIds: number[];
  totalPoles: number;
  totalLengthM: number;
  internalJunctions: JunctionInfo[];
}

export interface JunctionLayerBoundsLike {
  id: number;
  poles: [number, number][];
}

export interface ResolvedJunctionSets {
  /** Junction valid (endpoint in-bounds, bebas cycle, jarak fisik host-branch wajar). */
  validJunctions: JunctionInfo[];
  /** Junction yang sudah di-flatten agar host menunjuk ke root yang tampil. */
  resolvedJunctions: JunctionInfo[];
  /** Key `${layerId}-${poleIdx}` cabang yang disuppress karena menumpang ke root host. */
  suppressedKeys: Set<string>;
  /** Key `${layerId}-${poleIdx}` tiang root host yang wajib tampil & memakai penanda host junction. */
  hostKeys: Set<string>;
  /** Key `${layerId}-${poleIdx}` -> `[rootLayerId, rootPoleIdx]`. */
  rootByKey: Map<string, [number, number]>;
}

const MAX_JUNCTION_COLOCATION_M = 25;

/**
 * Validasi, deduplikasi, pecah cycle, dan resolusi root untuk daftar junction terhadap daftar layer aktual.
 * Menjamin di setiap titik pertemuan selalu ada minimal satu tiang root host yang tampil (tidak ikut disuppress).
 */
export function resolveJunctionSets(
  layers: JunctionLayerBoundsLike[],
  junctions: JunctionInfo[],
  options?: { maxColocationM?: number }
): ResolvedJunctionSets {
  const maxDistM = options?.maxColocationM ?? MAX_JUNCTION_COLOCATION_M;
  const layerOrder = new Map<number, number>();
  const layerMap = new Map<number, JunctionLayerBoundsLike>();
  layers.forEach((l, orderIdx) => {
    layerOrder.set(l.id, orderIdx);
    layerMap.set(l.id, l);
  });

  // 1. Saring junction yang endpoint-nya valid, bukan self-pole, dan jarak fisiknya masih berhimpitan
  const candidates: JunctionInfo[] = [];
  for (const j of junctions) {
    if (j.hostLayerId === j.branchLayerId && j.hostPoleIdx === j.branchPoleIdx) continue;
    const hLayer = layerMap.get(j.hostLayerId);
    const bLayer = layerMap.get(j.branchLayerId);
    if (!hLayer || !bLayer) continue;
    if (j.hostPoleIdx < 0 || j.hostPoleIdx >= hLayer.poles.length) continue;
    if (j.branchPoleIdx < 0 || j.branchPoleIdx >= bLayer.poles.length) continue;
    const hp = hLayer.poles[j.hostPoleIdx];
    const bp = bLayer.poles[j.branchPoleIdx];
    if (!hp || !bp) continue;
    if (haversineMeters(hp[0], hp[1], bp[0], bp[1]) > maxDistM) continue;
    candidates.push(j);
  }

  // 2. Maksimum satu induk langsung per branch pole (entry terakhir menang, konsisten dengan handleCreateJunction)
  const parentByBranchKey = new Map<string, JunctionInfo>();
  for (const j of candidates) {
    parentByBranchKey.set(`${j.branchLayerId}-${j.branchPoleIdx}`, j);
  }

  // 3. Deteksi & pecah cycle (misal A->B dan B->A) dengan mempertahankan tiang berurutan terawal sebagai root
  const compareKeyOrder = (aKey: string, bKey: string): number => {
    const [aLStr, aIStr] = aKey.split("-");
    const [bLStr, bIStr] = bKey.split("-");
    const aOrder = layerOrder.get(Number(aLStr)) ?? Number.MAX_SAFE_INTEGER;
    const bOrder = layerOrder.get(Number(bLStr)) ?? Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return Number(aIStr) - Number(bIStr);
  };

  for (const startKey of Array.from(parentByBranchKey.keys())) {
    if (!parentByBranchKey.has(startKey)) continue;
    const path: string[] = [];
    const indexInPath = new Map<string, number>();
    let cur: string | undefined = startKey;

    while (cur && parentByBranchKey.has(cur)) {
      if (indexInPath.has(cur)) {
        // Cycle ditemukan dari cycleStart..path.length-1; pertahankan simpul paling awal sebagai root (hapus parent-nya)
        const cycleStart = indexInPath.get(cur)!;
        const cycleNodes = path.slice(cycleStart);
        let rootCandidate = cycleNodes[0];
        for (const k of cycleNodes) {
          if (compareKeyOrder(k, rootCandidate) < 0) rootCandidate = k;
        }
        parentByBranchKey.delete(rootCandidate);
        break;
      }
      indexInPath.set(cur, path.length);
      path.push(cur);
      const pj: JunctionInfo | undefined = parentByBranchKey.get(cur);
      if (!pj) break;
      cur = `${pj.hostLayerId}-${pj.hostPoleIdx}`;
    }
  }

  const validJunctions = Array.from(parentByBranchKey.values());
  const suppressedKeys = new Set<string>(parentByBranchKey.keys());
  const rootByKey = new Map<string, [number, number]>();

  const findRoot = (layerId: number, poleIdx: number): [number, number] => {
    let curL = layerId;
    let curI = poleIdx;
    const seen = new Set<string>();
    while (true) {
      const k = `${curL}-${curI}`;
      if (seen.has(k)) break;
      seen.add(k);
      const pj = parentByBranchKey.get(k);
      if (!pj) break;
      curL = pj.hostLayerId;
      curI = pj.hostPoleIdx;
    }
    return [curL, curI];
  };

  const resolvedJunctions: JunctionInfo[] = [];
  const hostKeys = new Set<string>();

  for (const j of validJunctions) {
    const [rootL, rootI] = findRoot(j.branchLayerId, j.branchPoleIdx);
    const branchKey = `${j.branchLayerId}-${j.branchPoleIdx}`;
    const rootKey = `${rootL}-${rootI}`;
    if (rootKey === branchKey || suppressedKeys.has(rootKey)) continue;
    rootByKey.set(branchKey, [rootL, rootI]);
    hostKeys.add(rootKey);
    const rootCoord = layerMap.get(rootL)?.poles[rootI] ?? j.hostCoord;
    resolvedJunctions.push({
      ...j,
      hostLayerId: rootL,
      hostPoleIdx: rootI,
      hostCoord: rootCoord ? [rootCoord[0], rootCoord[1]] : j.hostCoord,
    });
  }

  return {
    validJunctions,
    resolvedJunctions,
    suppressedKeys,
    hostKeys,
    rootByKey,
  };
}

/** Kembalikan daftar junctions yang aman & bersih dari cycle, out-of-bounds, atau drift koordinat. */
export function sanitizeJunctions(
  layers: JunctionLayerBoundsLike[],
  junctions: JunctionInfo[],
  options?: { maxColocationM?: number }
): JunctionInfo[] {
  return resolveJunctionSets(layers, junctions, options).validJunctions;
}

export function calcPolylineLengthM(poles: [number, number][], line?: [number, number][]): number {
  const pts = line && line.length > 1 ? line : poles;
  if (!pts || pts.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
  }
  return total;
}

/** Index sets per layer from junction topology (branch poles are suppressed because they physically sit on host pole). */
export function getLayerJunctionSets(
  layerId: number,
  junctions: JunctionInfo[],
  allLayers?: JunctionLayerBoundsLike[]
): {
  branchIdxs: Set<number>;
  hostIdxs: Set<number>;
} {
  const branchIdxs = new Set<number>();
  const hostIdxs = new Set<number>();
  if (allLayers && allLayers.length > 0) {
    const resolved = resolveJunctionSets(allLayers, junctions);
    for (const key of resolved.suppressedKeys) {
      const [lid, pidx] = key.split("-").map(Number);
      if (lid === layerId) branchIdxs.add(pidx);
    }
    for (const key of resolved.hostKeys) {
      const [lid, pidx] = key.split("-").map(Number);
      if (lid === layerId) hostIdxs.add(pidx);
    }
    return { branchIdxs, hostIdxs };
  }
  for (const j of junctions) {
    if (j.branchLayerId === layerId) branchIdxs.add(j.branchPoleIdx);
    if (j.hostLayerId === layerId) hostIdxs.add(j.hostPoleIdx);
  }
  return { branchIdxs, hostIdxs };
}

/** Shared connected-component grouper for junction-linked networks (ordered cleanly). */
export function deriveJunctionGroups(
  layers: NetworkLayer[],
  junctions: JunctionInfo[],
  groupNames: Record<string, string> = {}
): DerivedJunctionGroup[] {
  const layerMap = new Map(layers.map(l => [l.id, l]));
  const adj = new Map<number, Set<number>>();
  const resolved = resolveJunctionSets(layers, junctions);

  for (const j of junctions) {
    if (!layerMap.has(j.hostLayerId) || !layerMap.has(j.branchLayerId)) continue;
    if (j.hostLayerId === j.branchLayerId) continue;
    if (!adj.has(j.hostLayerId)) adj.set(j.hostLayerId, new Set());
    if (!adj.has(j.branchLayerId)) adj.set(j.branchLayerId, new Set());
    adj.get(j.hostLayerId)!.add(j.branchLayerId);
    adj.get(j.branchLayerId)!.add(j.hostLayerId);
  }

  const visited = new Set<number>();
  const results: DerivedJunctionGroup[] = [];
  let unifiedCounter = 0;

  for (const layer of layers) {
    if (visited.has(layer.id)) continue;

    if (!adj.has(layer.id)) {
      visited.add(layer.id);
      const { branchIdxs } = getLayerJunctionSets(layer.id, resolved.resolvedJunctions, layers);
      const ownedPoles = layer.underbuildHost
        ? 0
        : Math.max(0, layer.poles.length - branchIdxs.size);
      results.push({
        groupKey: String(layer.id),
        isUnified: false,
        displayName: layer.label,
        layers: [layer],
        layerIds: [layer.id],
        totalPoles: ownedPoles,
        totalLengthM: calcPolylineLengthM(layer.poles, layer.line),
        internalJunctions: [],
      });
      continue;
    }

    const compIds: number[] = [];
    const queue = [layer.id];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (visited.has(id)) continue;
      visited.add(id);
      compIds.push(id);
      for (const nb of adj.get(id) ?? []) {
        if (!visited.has(nb)) queue.push(nb);
      }
    }

    const compLayers = compIds.map(id => layerMap.get(id)!).filter(Boolean);
    const isUnified = compLayers.length >= 2;
    const groupKey = [...compIds].sort((a, b) => a - b).join("-");
    if (isUnified) unifiedCounter++;
    const defaultName = isUnified ? `Jaringan Gabungan #${unifiedCounter}` : (compLayers[0]?.label || "Jaringan");

    let totalPoles = 0;
    let totalLengthM = 0;
    for (const cl of compLayers) {
      const { branchIdxs } = getLayerJunctionSets(cl.id, resolved.resolvedJunctions, layers);
      if (!cl.underbuildHost) {
        totalPoles += Math.max(0, cl.poles.length - branchIdxs.size);
      }
      totalLengthM += calcPolylineLengthM(cl.poles, cl.line);
    }

    const idSet = new Set(compIds);
    const internalJunctions = junctions.filter(j => idSet.has(j.hostLayerId) && idSet.has(j.branchLayerId));

    results.push({
      groupKey,
      isUnified,
      displayName: groupNames[groupKey] || defaultName,
      layers: compLayers,
      layerIds: compIds,
      totalPoles,
      totalLengthM,
      internalJunctions,
    });
  }

  return results;
}

/** Build Rekap LayerStat[] where saved layers connected by junctions are merged into 1 unified network ("kesatuan jaringan"). */
export function buildUnifiedSavedLayerStats(
  savedLayers: NetworkLayer[],
  junctions: JunctionInfo[],
  groupNames: Record<string, string> = {}
): LayerStat[] {
  const groups = deriveJunctionGroups(savedLayers, junctions, groupNames);
  const resolved = resolveJunctionSets(savedLayers, junctions);

  return groups.map((group) => {
    const konstruksiTypes: Record<string, { long: string; count: number }> = {};
    let treck = 0;
    let druck = 0;
    let kontramast = 0;
    let totalSchoor = 0;
    let garduCount = 0;
    let arresterCount = 0;
    let groundingCount = 0;
    const gardusDetail: Array<{
      jenis: GarduConfig["jenis"];
      trafo: string;
      status?: "Baru" | "Existing";
      namaGardu?: string;
      uprating?: GarduConfig["uprating"];
    }> = [];
    const conductorSpecs: Array<{
      jenisJaringan: string;
      ukuran: number;
      lengthM: number;
      statusJaringan: string;
      kabelTipe?: string;
    }> = [];
    let boxAppCount = 0;
    const poleSpecsMap = new Map<string, PoleSpecStat>();
    let basePolesTotal = 0;
    let sisipPolesTotal = 0;
    let druckPolesTotal = 0;
    let kontramastPolesTotal = 0;
    let existingPolesTotal = 0;

    const addPoleSpecCount = (
      key: string,
      material: string,
      tinggi: number,
      kind: "base" | "sisip" | "druck" | "kontramast"
    ) => {
      const prev = poleSpecsMap.get(key) ?? {
        material,
        tinggi,
        count: 0,
        baseCount: 0,
        sisipCount: 0,
        druckCount: 0,
        kontramastCount: 0,
      };
      prev.count += 1;
      if (kind === "base") {
        prev.baseCount = (prev.baseCount ?? 0) + 1;
        basePolesTotal++;
      } else if (kind === "sisip") {
        prev.sisipCount = (prev.sisipCount ?? 0) + 1;
        sisipPolesTotal++;
      } else if (kind === "druck") {
        prev.druckCount = (prev.druckCount ?? 0) + 1;
        druckPolesTotal++;
      } else if (kind === "kontramast") {
        prev.kontramastCount = (prev.kontramastCount ?? 0) + 1;
        kontramastPolesTotal++;
      }
      poleSpecsMap.set(key, prev);
    };

    const jenisSet = new Set<string>();
    const statusSet = new Set<string>();

    for (const l of group.layers) {
      jenisSet.add(l.jenisJaringan);
      statusSet.add(l.statusJaringan);

      const { branchIdxs, hostIdxs } = getLayerJunctionSets(l.id, resolved.resolvedJunctions, savedLayers);
      const layerLenM = calcPolylineLengthM(l.poles, l.line);
      const visiblePolesCount = Math.max(0, l.poles.length - branchIdxs.size);

      // Aggregate conductor & pole specs across segments cleanly
      conductorSpecs.push({
        jenisJaringan: l.jenisJaringan,
        ukuran: l.kondukturUkuran ?? 70,
        lengthM: layerLenM,
        statusJaringan: l.statusJaringan,
        kabelTipe: l.kabelTipe,
      });

      const isKt = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
      const isExistLayer = Boolean(l.statusJaringan?.toLowerCase().includes("exist"));
      if (!isKt && !l.underbuildHost && visiblePolesCount > 0) {
        l.poles.forEach((_, pi) => {
          if (branchIdxs.has(pi)) return;
          const sCfg = l.sisipPoles?.[pi];
          if (isExistLayer) {
            if (!sCfg) {
              existingPolesTotal++;
              return;
            }
            const pKey = `${sCfg.material}__${sCfg.tinggi} (Sisip)`;
            addPoleSpecCount(pKey, `${sCfg.material} (Sisip)`, sCfg.tinggi, "sisip");
          } else if (sCfg) {
            const pKey = `${sCfg.material}__${sCfg.tinggi} (Sisip)`;
            addPoleSpecCount(pKey, `${sCfg.material} (Sisip)`, sCfg.tinggi, "sisip");
          } else {
            const pKey = `${l.materialTiang}__${l.tinggiTiang}`;
            addPoleSpecCount(pKey, l.materialTiang, l.tinggiTiang, "base");
          }
        });
      }

      // Count construction types skipping deduplicated branch junction poles
      const kMap = countPoleTypes(l.poles, l.jenisJaringan, l.konstruksiOverrides ?? {}, branchIdxs, hostIdxs, branchIdxs);
      for (const [k, v] of Object.entries(kMap)) {
        if (!konstruksiTypes[k]) konstruksiTypes[k] = { long: v.long, count: 0 };
        konstruksiTypes[k].count += v.count;
      }

      // Schoors (Druck & Kontramast ikut dihitung sebagai tiang penopang tambahan untuk tiang baru / sisip)
      for (const [poleIdxStr, sch] of Object.entries(l.schoors || {})) {
        const poleIdx = Number(poleIdxStr);
        if (branchIdxs.has(poleIdx)) continue;
        totalSchoor++;
        if (sch.jenis === "Treck") treck++;
        else if (sch.jenis === "Druck") druck++;
        else if (sch.jenis === "Kontramast") kontramast++;

        if (!isKt && (!isExistLayer || Boolean(l.sisipPoles?.[poleIdx])) && (sch.jenis === "Druck" || sch.jenis === "Kontramast")) {
          const sCfg = l.sisipPoles?.[poleIdx];
          const pMat = sCfg ? `${sCfg.material} (Sisip)` : l.materialTiang;
          const pTinggi = sCfg ? sCfg.tinggi : l.tinggiTiang;
          const pKey = sCfg ? `${sCfg.material}__${sCfg.tinggi} (Sisip)` : `${l.materialTiang}__${l.tinggiTiang}`;
          addPoleSpecCount(pKey, pMat, pTinggi, sch.jenis === "Druck" ? "druck" : "kontramast");
        }
      }

      // Gardus
      for (const [gIdxStr, g] of Object.entries(l.gardus || {})) {
        garduCount++;
        // Gardu Portal baru: lokasi yang tadinya 1 tiang menjadi 2 tiang → +1 tiang
        if (!isKt && !l.underbuildHost && g.jenis === "Portal" && g.status !== "Existing") {
          const sCfg = l.sisipPoles?.[Number(gIdxStr)];
          const pMat = sCfg?.material ?? l.materialTiang;
          const pTinggi = sCfg?.tinggi ?? l.tinggiTiang;
          if (isExistLayer || sCfg) {
            addPoleSpecCount(`${pMat}__${pTinggi} (Sisip)`, `${pMat} (Sisip)`, pTinggi, "sisip");
          } else {
            addPoleSpecCount(`${pMat}__${pTinggi}`, pMat, pTinggi, "base");
          }
        }
        gardusDetail.push({
          jenis: g.jenis,
          trafo: g.trafo,
          status: g.status,
          namaGardu: g.namaGardu,
          uprating: g.uprating,
        });
      }

      // Box APPs
      if (l.boxApps) {
        boxAppCount += Object.keys(l.boxApps).length;
      }

      // Arrester / Grounding across saved layers (skip Existing context poles, underground cables & suppressed junction poles)
      const isExistingLayer = (l.statusJaringan || "").toLowerCase().includes("exist");
      const isUnderground = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
      if (!isExistingLayer && !isUnderground) {
        const pTypes = computePoleTypes(l.poles, l.jenisJaringan, l.konstruksiOverrides ?? {}, branchIdxs, hostIdxs);
        const grounded = computeGroundedIndices(l.poles, pTypes);
        const isArrester = l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM";
        for (const gi of grounded) {
          if (branchIdxs.has(gi)) continue;
          if (isArrester) arresterCount++;
          else groundingCount++;
        }
      }
    }

    const first = group.layers[0];
    const combinedJenis = Array.from(jenisSet).join(" + ");
    const combinedStatus = Array.from(statusSet).join(" / ");

    const totalComputedPoles = basePolesTotal + sisipPolesTotal + druckPolesTotal + kontramastPolesTotal;

    return {
      id: first?.id ?? Date.now(),
      label: group.displayName,
      jenisJaringan: combinedJenis || first?.jenisJaringan || "SUTM",
      statusJaringan: combinedStatus || first?.statusJaringan || "Perluasan",
      polesCount: totalComputedPoles > 0 || existingPolesTotal > 0 ? totalComputedPoles : group.totalPoles,
      lengthM: group.totalLengthM,
      schoors: { treck, druck, kontramast, total: totalSchoor },
      garduCount,
      konstruksiTypes,
      kondukturUkuran: first?.kondukturUkuran ?? 70,
      tinggiTiang: first?.tinggiTiang ?? 12,
      materialTiang: first?.materialTiang ?? "Beton",
      isUnifiedGroup: group.isUnified,
      segmentCount: group.layers.length,
      segmentLabels: group.layers.map(l => l.label),
      conductorSpecs,
      poleSpecs: Array.from(poleSpecsMap.values()),
      poleBreakdown: {
        utama: basePolesTotal,
        sisip: sisipPolesTotal,
        druck: druckPolesTotal,
        kontramast: kontramastPolesTotal,
        existing: existingPolesTotal,
      },
      gardusDetail,
      boxAppCount,
      arresterCount,
      groundingCount,
    };
  });
}
