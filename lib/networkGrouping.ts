import type { NetworkLayer, JunctionInfo, GarduConfig } from "../types/spark";
import { haversineMeters } from "./geo";
import { computePoleTypes, computeGroundedIndices, countPoleTypes } from "./computePoleData";
import type { LayerStat } from "../components/modals/RekapModal";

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
export function getLayerJunctionSets(layerId: number, junctions: JunctionInfo[]): {
  branchIdxs: Set<number>;
  hostIdxs: Set<number>;
} {
  const branchIdxs = new Set<number>();
  const hostIdxs = new Set<number>();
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
      const { branchIdxs } = getLayerJunctionSets(layer.id, junctions);
      results.push({
        groupKey: String(layer.id),
        isUnified: false,
        displayName: layer.label,
        layers: [layer],
        layerIds: [layer.id],
        totalPoles: Math.max(0, layer.poles.length - branchIdxs.size),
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
      const { branchIdxs } = getLayerJunctionSets(cl.id, junctions);
      totalPoles += Math.max(0, cl.poles.length - branchIdxs.size);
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

  return groups.map((group) => {
    const konstruksiTypes: Record<string, { long: string; count: number }> = {};
    let treck = 0;
    let druck = 0;
    let kontramast = 0;
    let totalSchoor = 0;
    let garduCount = 0;
    let arresterCount = 0;
    let groundingCount = 0;
    const gardusDetail: Array<{ jenis: GarduConfig["jenis"]; trafo: string }> = [];
    const conductorSpecs: Array<{ jenisJaringan: string; ukuran: number; lengthM: number; statusJaringan: string }> = [];
    const poleSpecsMap = new Map<string, { material: string; tinggi: number; count: number }>();

    const jenisSet = new Set<string>();
    const statusSet = new Set<string>();

    for (const l of group.layers) {
      jenisSet.add(l.jenisJaringan);
      statusSet.add(l.statusJaringan);

      const { branchIdxs, hostIdxs } = getLayerJunctionSets(l.id, junctions);
      const layerLenM = calcPolylineLengthM(l.poles, l.line);
      const visiblePolesCount = Math.max(0, l.poles.length - branchIdxs.size);

      // Aggregate conductor & pole specs across segments cleanly
      conductorSpecs.push({
        jenisJaringan: l.jenisJaringan,
        ukuran: l.kondukturUkuran ?? 70,
        lengthM: layerLenM,
        statusJaringan: l.statusJaringan,
      });

      const isKt = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
      if (!isKt && visiblePolesCount > 0) {
        const pKey = `${l.materialTiang}__${l.tinggiTiang}`;
        const prev = poleSpecsMap.get(pKey);
        if (prev) prev.count += visiblePolesCount;
        else poleSpecsMap.set(pKey, { material: l.materialTiang, tinggi: l.tinggiTiang, count: visiblePolesCount });
      }

      // Count construction types skipping deduplicated branch junction poles
      const kMap = countPoleTypes(l.poles, l.jenisJaringan, l.konstruksiOverrides ?? {}, branchIdxs, hostIdxs, branchIdxs);
      for (const [k, v] of Object.entries(kMap)) {
        if (!konstruksiTypes[k]) konstruksiTypes[k] = { long: v.long, count: 0 };
        konstruksiTypes[k].count += v.count;
      }

      // Schoors
      for (const sch of Object.values(l.schoors || {})) {
        totalSchoor++;
        if (sch.jenis === "Treck") treck++;
        else if (sch.jenis === "Druck") druck++;
        else if (sch.jenis === "Kontramast") kontramast++;
      }

      // Gardus
      for (const g of Object.values(l.gardus || {})) {
        garduCount++;
        gardusDetail.push({ jenis: g.jenis, trafo: g.trafo });
      }

      // Arrester / Grounding across saved layers (skip suppressed branch junction poles)
      const pTypes = computePoleTypes(l.poles, l.jenisJaringan, l.konstruksiOverrides ?? {}, branchIdxs, hostIdxs);
      const grounded = computeGroundedIndices(l.poles, pTypes);
      const isArrester = l.jenisJaringan.includes("SUTM") || l.jenisJaringan === "SKUTM";
      for (const gi of grounded) {
        if (branchIdxs.has(gi)) continue;
        if (isArrester) arresterCount++;
        else groundingCount++;
      }
    }

    const first = group.layers[0];
    const combinedJenis = Array.from(jenisSet).join(" + ");
    const combinedStatus = Array.from(statusSet).join(" / ");

    return {
      id: first?.id ?? Date.now(),
      label: group.displayName,
      jenisJaringan: combinedJenis || first?.jenisJaringan || "SUTM",
      statusJaringan: combinedStatus || first?.statusJaringan || "Perluasan",
      polesCount: group.totalPoles,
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
      gardusDetail,
      arresterCount,
      groundingCount,
    };
  });
}
