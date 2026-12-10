"use client";
import { Fragment, useState, useEffect, useRef, useCallback } from "react";
import { Marker, Popup, Polyline, useMap } from "react-leaflet";
import { sliceHostSpanGeometry } from "../../lib/underbuildUtils";
import {
  describeLayerKonduktor,
  describeUpratingKonduktor,
  describeUpratingKonduktorBaru,
  describeUpratingKonduktorLama,
  describeUpratingTiang,
  findTiangUpratingAt,
  getUpratingSymbolLayout,
  resolveUpratingSideJenis,
} from "../../lib/uprating";
import L from "leaflet";
import * as turf from "@turf/turf";
import type { NetworkLayer, Connection, ConnectFirstState, JunctionInfo, DragSource, DragTarget, GarduConfig, StandaloneBoxApp } from "../../types/spark";
import { getLayerColor } from "../../lib/layerColors";
import { buildBoxAppSvg, buildGarduSvg, buildSchoorSvg } from "../../lib/svgUtils";
import { formatGarduUpratingText, getPoleStyle } from "../../lib/assetStyles";
import { computePoleTypes, computeGroundedIndices, filterJtmJunctionSets, isDualSutmSkutr, isStatusExisting, layerHasJtm, poleSupportsJtm, parseDualKonstruksiOverride, resolveHostJunctionDisplayParts, resolveSameTypeJunctionMerge } from "../../lib/computePoleData";
import { getLayerJunctionSets, resolveJunctionSets } from "../../lib/networkGrouping";
import { offsetCartesianPolyline } from "../../lib/underbuildUtils";
import {
  collectPortalHosts,
  findPortalHostAt,
  getPortalTravesLabel,
  portalPole2Offset,
  PORTAL_MAP_GAP_PX,
} from "../../lib/garduPortal";

interface Props {
  savedLayers: NetworkLayer[];
  connections: Connection[];
  junctions: JunctionInfo[];
  connectMode: boolean;
  connectFirst: ConnectFirstState;
  setConnectFirst: (v: ConnectFirstState) => void;
  setConnectMode: (v: boolean) => void;
  startPos: [number, number] | null;
  endPos: [number, number] | null;
  poles: [number, number][];
  activeEditLayerId?: number | null;
  activeDraftLayer?: {
    id: number;
    poles: [number, number][];
    jenisJaringan: string;
    konstruksiOverrides?: Record<number, string>;
  } | null;
  snapStart: { layerId: number; label: string; isMidLine?: boolean } | null;
  snapEnd: { layerId: number; label: string; isMidLine?: boolean } | null;
  onLoadLayerForEdit: (layer: NetworkLayer) => void;
  onConnected?: () => void;
  onUpdateSchoorRotation: (layerId: number, poleIdx: number, rotation: number) => void;
  onUpdateSavedPole: (layerId: number, poleIdx: number, newLatLng: [number, number]) => void;
  onCreateJunction: (hostLayerId: number, hostPoleIdx: number, branchLayerId: number, branchPoleIdx: number) => void;

  // Props for drag-to-connect (managed by parent SparkMap)
  dragSource: DragSource | null;
  dragSnapTarget: DragTarget | null;
  startDragConn: (layerId: number, label: string, pos: [number, number], poleIdx: number, isFromActiveLayer?: boolean) => void;
  didDragRef: React.MutableRefObject<boolean>;
  /** Layer IDs yang di-highlight saat mode group-edit aktif */
  highlightedLayerIds: Set<number>;
  editMode?: "insert" | "delete" | "gardu" | "schoor" | "konstruksi" | "note" | "underbuild" | "uprating" | "box-app" | "outlet-baru" | "rehab-inlet" | "rehab-phbtr" | null;
  onPoleEdit?: (layerId: number, poleIdx: number, mode: string) => void;
  onEditKonstruksi?: (layerId: number, poleIdx: number) => void;
  onUpdateGarduConfig?: (layerId: number, poleIdx: number, updates: Partial<GarduConfig>) => void;
  onEditSavedGardu?: (layerId: number, poleIdx: number) => void;
  onOpenBoxAppForPole?: (layerId: number, poleIdx: number) => void;
  onAddNoteAt?: (lat: number, lng: number, targetLabel: string) => void;
  onAddSpecialWorkAt?: (workType: "outlet-baru" | "rehab-inlet" | "rehab-phbtr", lat: number, lng: number, targetLabel: string) => void;
  underbuildStartPole?: { layerId: number; poleIdx: number } | null;
  onSelectUnderbuildPole?: (layerId: number, poleIdx: number) => void;
  /** Mode Uprating: klik tiang awal & akhir pada jaringan existing */
  onSelectUpratingPole?: (layerId: number, poleIdx: number) => void;
  /** Mulai uprating dari popup tiang (tiang ini sebagai tiang awal) */
  onStartUprating?: (layerId: number, poleIdx: number) => void;
  onEditUprating?: (layerId: number, spanId: string) => void;
  onPoleDragEndWithSnap?: (
    layerId: number,
    poleIdx: number,
    originalCoord: [number, number],
    droppedCoord: [number, number],
    revertMarker: () => void
  ) => void;
  onEditSisipPole?: (layerId: number, poleIdx: number) => void;
  onDeleteSavedPole?: (layerId: number, poleIdx: number) => void;
  standaloneBoxApps?: StandaloneBoxApp[];
  drawMode?: "start" | "end" | null;
  onSnapEndpointClick?: (lat: number, lng: number, opts?: { garduTiang2?: boolean }) => void;
}

// ─── Tipe data untuk state rotasi aktif ──────────────────────────────────────
interface RotatingState {
  layerId: number; poleIdx: number; centerX: number; centerY: number;
}

interface RotatingSchoorState extends RotatingState {
  startX: number; startY: number;
}

interface OffsettingGarduState {
  layerId: number; poleIdx: number; startX: number; startY: number; initOffX: number; initOffY: number;
}

// ─── Helper: hitung sudut bisector/tegak-lurus untuk schoor ─────────────────
function computeBisectorAngle(
  poles: [number, number][],
  idx: number,
  offsetSide: number
): number {
  if (poles.length < 2) return 0;
  const pt = (p: [number, number]) => turf.point([p[1], p[0]]);
  const isLast = idx === poles.length - 1;
  const perpAngle = (b: number) => b + (offsetSide >= 0 ? 90 : -90);

  if (idx === 0) return perpAngle(turf.bearing(pt(poles[0]), pt(poles[1])));
  if (isLast)   return perpAngle(turf.bearing(pt(poles[idx - 1]), pt(poles[idx])));

  const poleBearing = turf.bearing(pt(poles[idx - 1]), pt(poles[idx]));
  const b1 = turf.bearing(pt(poles[idx]), pt(poles[idx - 1])) * (Math.PI / 180);
  const b2 = turf.bearing(pt(poles[idx]), pt(poles[idx + 1])) * (Math.PI / 180);
  const vx = Math.sin(b1) + Math.sin(b2);
  const vy = Math.cos(b1) + Math.cos(b2);
  if (Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01) return perpAngle(poleBearing);
  return Math.atan2(vx, vy) * (180 / Math.PI) + 180;
}

export default function SavedLayersRenderer({
  savedLayers, connections, junctions, connectMode, connectFirst,
  setConnectFirst, setConnectMode,
  startPos, endPos, snapStart, snapEnd, onLoadLayerForEdit,
  onConnected, onUpdateSchoorRotation, onUpdateSavedPole, onCreateJunction, poles,
  activeEditLayerId, activeDraftLayer,
  dragSource, dragSnapTarget, startDragConn, didDragRef,
  highlightedLayerIds, editMode, onPoleEdit, onEditKonstruksi, onUpdateGarduConfig,
  onEditSavedGardu, onOpenBoxAppForPole, onAddNoteAt, onAddSpecialWorkAt,
  underbuildStartPole, onSelectUnderbuildPole, onSelectUpratingPole, onStartUprating, onEditUprating,
  onPoleDragEndWithSnap, onEditSisipPole, onDeleteSavedPole,
  standaloneBoxApps = [], drawMode = null, onSnapEndpointClick
}: Props) {
  const map = useMap();
  const [mapZoom, setMapZoom] = useState<number>(() => map.getZoom());
  useEffect(() => {
    const onZoom = () => setMapZoom(map.getZoom());
    map.on("zoomend", onZoom);
    return () => {
      map.off("zoomend", onZoom);
    };
  }, [map]);

  const offsetLatLngLineByPx = useCallback(
    (coords: [number, number][], offsetPx: number): [number, number][] => {
      if (coords.length < 2 || Math.abs(offsetPx) < 0.1) return coords;
      const pxPts = coords.map(c => map.project(L.latLng(c[0], c[1]), mapZoom));
      const shifted = offsetCartesianPolyline(pxPts, offsetPx);
      return shifted.map(p => {
        const ll = map.unproject(L.point(p.x, p.y), mapZoom);
        return [ll.lat, ll.lng] as [number, number];
      });
    },
    [map, mapZoom]
  );

  // ─── Uprating konduktor: label cukup sekali per pekerjaan (lintas layer → ruas terpanjang) ───
  const upratingLabelSpanIds = new Set<string>();
  {
    const bestByGroup = new Map<string, { id: string; len: number }>();
    savedLayers.forEach((l) =>
      (l.upratingSpans || []).forEach((sp) => {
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

  // ─── Gardu Portal: cabang yang memilih "Tiang 2" digambar keluar dari tiang ke-2 portal ───
  const portalHosts = collectPortalHosts(savedLayers);
  const withGarduTiang2 = (layer: NetworkLayer, coords: [number, number][]): [number, number][] => {
    const t2 = layer.garduTiang2;
    if (!t2 || (!t2.start && !t2.end) || coords.length < 2) return coords;
    const shift = (pt: [number, number]): [number, number] => {
      const host = findPortalHostAt(portalHosts, pt, layer.id);
      if (!host) return pt;
      const garduExisting = isStatusExisting(savedLayers.find((l) => l.id === host.layerId)?.statusJaringan || "");
      // Ukuran ikon tiang induk (ujung jaringan baru tampil sedikit lebih besar), sama dengan getPoleStyle
      const sizePx = host.isLast && !garduExisting ? 21 : 17;
      const o = portalPole2Offset(host.rotDeg, sizePx + PORTAL_MAP_GAP_PX);
      const px = map.project(L.latLng(host.pos[0], host.pos[1]), mapZoom);
      const ll = map.unproject(L.point(px.x + o.dx, px.y + o.dy), mapZoom);
      return [ll.lat, ll.lng];
    };
    const out = coords.slice();
    if (t2.start) out[0] = shift(out[0]);
    if (t2.end) out[out.length - 1] = shift(out[out.length - 1]);
    return out;
  };

  const mapContainerRef = useRef<HTMLElement | null>(null);
  const [isRotating, setIsRotating] = useState(false);
  const rotatingRef = useRef<RotatingSchoorState | null>(null);
  const [isRotatingGardu, setIsRotatingGardu] = useState(false);
  const rotatingGarduRef = useRef<RotatingState | null>(null);
  const [isOffsettingGardu, setIsOffsettingGardu] = useState(false);
  const offsettingGarduRef = useRef<OffsettingGarduState | null>(null);
  const rafRef = useRef<number | null>(null);
  const schoorMovedRef = useRef(false);
  // ─── Pending drag-to-connect (200ms delay, cancelled by Leaflet dragstart) ───
  const pendingDragConnRef = useRef<{ layerId: number; label: string; pos: [number,number]; poleIdx: number } | null>(null);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleDragConn = useCallback((layerId: number, label: string, pos: [number,number], poleIdx: number) => {
    if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
    pendingDragConnRef.current = { layerId, label, pos, poleIdx };
    pendingTimerRef.current = setTimeout(() => {
      const p = pendingDragConnRef.current;
      if (p) { startDragConn(p.layerId, p.label, p.pos, p.poleIdx); pendingDragConnRef.current = null; }
    }, 200);
  }, [startDragConn]);

  const cancelPendingDragConn = useCallback(() => {
    if (pendingTimerRef.current) { clearTimeout(pendingTimerRef.current); pendingTimerRef.current = null; }
    pendingDragConnRef.current = null;
  }, []);

  useEffect(() => {
    mapContainerRef.current = map.getContainer();
  }, [map]);

  // ─── Mulai mode rotasi schoor ─────────────────────────────────────────────
  const startRotation = useCallback((layerId: number, poleIdx: number, pos: [number, number], startX: number, startY: number) => {
    const containerPoint = map.latLngToContainerPoint(L.latLng(pos[0], pos[1]));
    rotatingRef.current = { layerId, poleIdx, centerX: containerPoint.x, centerY: containerPoint.y, startX, startY };
    schoorMovedRef.current = false;
    map.dragging.disable();
    setIsRotating(true);
  }, [map]);

  // ─── Mulai mode rotasi gardu ─────────────────────────────────────────────
  const startGarduRotation = useCallback((layerId: number, poleIdx: number, pos: [number, number]) => {
    const containerPoint = map.latLngToContainerPoint(L.latLng(pos[0], pos[1]));
    rotatingGarduRef.current = { layerId, poleIdx, centerX: containerPoint.x, centerY: containerPoint.y };
    map.dragging.disable();
    map.getContainer().style.cursor = "crosshair";
    setIsRotatingGardu(true);
  }, [map]);

  // ─── Mulai mode offset gardu ─────────────────────────────────────────────
  const startGarduOffset = useCallback((layerId: number, poleIdx: number, startX: number, startY: number, curOffX: number, curOffY: number) => {
    offsettingGarduRef.current = { layerId, poleIdx, startX, startY, initOffX: curOffX, initOffY: curOffY };
    map.dragging.disable();
    map.getContainer().style.cursor = "move";
    setIsOffsettingGardu(true);
  }, [map]);

  // ─── Effect: listener mouse saat rotasi schoor aktif ─────────────────────────────
  useEffect(() => {
    if (!isRotating) return;
    const container = mapContainerRef.current;
    if (!container) return;

    const onMouseMove = (e: MouseEvent) => {
      const state = rotatingRef.current;
      if (!state) return;
      if (!schoorMovedRef.current) {
        if (Math.hypot(e.clientX - state.startX, e.clientY - state.startY) < 4) return;
        schoorMovedRef.current = true;
        didDragRef.current = true;
        map.getContainer().style.cursor = "crosshair";
      }
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const curState = rotatingRef.current;
        if (!curState) return;
        const rect = container.getBoundingClientRect();
        const dx = (e.clientX - rect.left) - curState.centerX;
        const dy = (e.clientY - rect.top) - curState.centerY;
        const rawAngle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
        const snapped = Math.round(((rawAngle % 360) + 360) % 360 / 5) * 5 % 360;
        onUpdateSchoorRotation(curState.layerId, curState.poleIdx, snapped);
      });
    };

    const onMouseUp = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (schoorMovedRef.current) {
        setTimeout(() => { didDragRef.current = false; }, 80);
      }
      schoorMovedRef.current = false;
      map.dragging.enable();
      map.getContainer().style.cursor = "";
      setIsRotating(false);
      rotatingRef.current = null;
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isRotating, onUpdateSchoorRotation, map]);

  // ─── Effect: listener mouse saat rotasi gardu aktif ─────────────────────────────
  useEffect(() => {
    if (!isRotatingGardu) return;
    const container = mapContainerRef.current;
    if (!container) return;

    const onMouseMove = (e: MouseEvent) => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const state = rotatingGarduRef.current;
        if (!state || !onUpdateGarduConfig) return;
        const rect = container.getBoundingClientRect();
        const dx = (e.clientX - rect.left) - state.centerX;
        const dy = (e.clientY - rect.top) - state.centerY;
        const rawAngle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
        const snapped = Math.round(((rawAngle % 360) + 360) % 360 / 5) * 5 % 360;
        const isVert = (snapped >= 45 && snapped < 135) || (snapped >= 225 && snapped < 315);
        onUpdateGarduConfig(state.layerId, state.poleIdx, {
          rotationDeg: snapped,
          orientasi: isVert ? "Vertikal" : "Horizontal",
        });
      });
    };

    const onMouseUp = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      map.dragging.enable();
      map.getContainer().style.cursor = "";
      setIsRotatingGardu(false);
      rotatingGarduRef.current = null;
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isRotatingGardu, onUpdateGarduConfig, map]);

  // ─── Effect: listener mouse saat offset gardu aktif ─────────────────────────────
  useEffect(() => {
    if (!isOffsettingGardu) return;
    const onMouseMove = (e: MouseEvent) => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        const state = offsettingGarduRef.current;
        if (!state || !onUpdateGarduConfig) return;
        const dx = e.clientX - state.startX;
        const dy = e.clientY - state.startY;
        onUpdateGarduConfig(state.layerId, state.poleIdx, {
          offsetX: Math.round(state.initOffX + dx),
          offsetY: Math.round(state.initOffY + dy),
        });
      });
    };

    const onMouseUp = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      map.dragging.enable();
      map.getContainer().style.cursor = "";
      setIsOffsettingGardu(false);
      offsettingGarduRef.current = null;
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isOffsettingGardu, onUpdateGarduConfig, map]);

  // Pre-compute junction sets (cycle-free, in-bounds, proximity-verified)
  const activeCandidate =
    activeDraftLayer && activeDraftLayer.poles.length > 0
      ? activeDraftLayer
      : poles.length > 0
      ? { id: activeEditLayerId ?? -1, poles, jenisJaringan: "", konstruksiOverrides: {} }
      : null;
  const allLayersForJunctions = activeCandidate ? [...savedLayers, activeCandidate] : savedLayers;
  const {
    suppressedKeys: suppressedPoles,
    hostKeys: a3HostPoles,
    resolvedJunctions,
  } = resolveJunctionSets(allLayersForJunctions, junctions);

  // Pole dragging is allowed only when NOT in draw/connect mode, NOT rotating, and NOT in note/underbuild mode
  const isDraggablePole = !drawMode && !connectMode && !isRotating && !isRotatingGardu && !isOffsettingGardu && editMode !== "note" && editMode !== "underbuild";

  // Indeks peta Underbuild overlay yang menempel di tiang layer host & slot stacking per sisi
  const savedLayerIdSet = new Set(savedLayers.map(l => l.id));
  const underbuildAtHostPole = new Map<string, { code: string; isExisting: boolean; isGrounded: boolean; isArrester: boolean }[]>();
  const ubLayerSlotStart = new Map<number, { startSlot: number; totalSideSlots: number }>();
  const ubSideTotals = new Map<string, number>();
  savedLayers.forEach(ub => {
    if (!ub.underbuildHost || !savedLayerIdSet.has(ub.underbuildHost.hostLayerId)) return;
    const isUbExist = (ub.statusJaringan || "").toLowerCase().includes("exist");
    const isUbArrester = ub.jenisJaringan.includes("SUTM") || ub.jenisJaringan === "SKUTM";
    const isDualUb = isDualSutmSkutr(ub.jenisJaringan);
    const ubTmTypes = isDualUb ? computePoleTypes(ub.poles, "SUTM", {}, new Set(), new Set()) : null;
    const ubTypes = computePoleTypes(ub.poles, isDualUb ? "SKUTR" : ub.jenisJaringan, ub.konstruksiOverrides ?? {}, new Set(), new Set());
    const ubGrd = !isUbExist ? computeGroundedIndices(ub.poles, ubTypes) : new Set<number>();
    const step = ub.underbuildHost.endPoleIdx >= ub.underbuildHost.startPoleIdx ? 1 : -1;
    ub.poles.forEach((_, ui) => {
      const hIdx = ub.underbuildHost!.startPoleIdx + step * ui;
      let code = ub.konstruksiOverrides?.[ui] || ubTypes[ui]?.short || (ui === 0 ? "FDE" : ui === ub.poles.length - 1 ? "BDL+DE" : "S");
      if (isDualUb) {
        const parsedUb = parseDualKonstruksiOverride(ub.jenisJaringan, ub.konstruksiOverrides?.[ui]);
        const ubTm = parsedUb.jtmOverride || ubTmTypes?.[ui]?.short || "A1";
        const ubTr = parsedUb.jtrOverride || ubTypes[ui]?.short || "S";
        code = `${ubTm} / ${ubTr}`;
      }
      const key = `${ub.underbuildHost!.hostLayerId}-${hIdx}`;
      const arr = underbuildAtHostPole.get(key) || [];
      arr.push({ code, isExisting: isUbExist, isGrounded: ubGrd.has(ui), isArrester: isUbArrester });
      underbuildAtHostPole.set(key, arr);
    });
    const sideKey = `${ub.underbuildHost.hostLayerId}:${(ub.offsetSide ?? 4) >= 0 ? 1 : -1}`;
    const c = ub.underbuildHost.circuits ?? 1;
    const prevSlots = ubSideTotals.get(sideKey) || 0;
    ubLayerSlotStart.set(ub.id, { startSlot: prevSlots, totalSideSlots: prevSlots + c });
    ubSideTotals.set(sideKey, prevSlots + c);
  });
  savedLayers.forEach(ub => {
    if (!ub.underbuildHost || !savedLayerIdSet.has(ub.underbuildHost.hostLayerId)) return;
    const sideKey = `${ub.underbuildHost.hostLayerId}:${(ub.offsetSide ?? 4) >= 0 ? 1 : -1}`;
    const entry = ubLayerSlotStart.get(ub.id);
    if (entry) entry.totalSideSlots = ubSideTotals.get(sideKey) || entry.totalSideSlots;
  });

  return (
    <>
      {savedLayers.map(layer => {
        const isUbOverlay = Boolean(layer.underbuildHost && savedLayerIdSet.has(layer.underbuildHost.hostLayerId));
        const isKT = layer.jenisJaringan === "SKTM" || layer.jenisJaringan === "SKTR";
        const isSkutm = layer.jenisJaringan === "SKUTM";
        const isSr = layer.jenisJaringan === "SR";
        const lc = getLayerColor(layer.jenisJaringan, layer.statusJaringan);
        const isDash = layer.jenisJaringan === "SKUTR" || isSr;

        const { branchIdxs: layerBranchIdxs, hostIdxs: layerHostIdxs } = layerHasJtm(layer.jenisJaringan)
          ? filterJtmJunctionSets(layer.id, resolvedJunctions, allLayersForJunctions)
          : getLayerJunctionSets(layer.id, resolvedJunctions, allLayersForJunctions);
        const layerPoleTypes = computePoleTypes(
          layer.poles,
          layer.jenisJaringan,
          layer.konstruksiOverrides ?? {},
          layerBranchIdxs,
          layerHostIdxs
        );
        const groundedSet = computeGroundedIndices(layer.poles, layerPoleTypes);

        // Pre-compute cumulative distances untuk SKUTM
        const skutmCumDists: number[] = [];
        if (isSkutm && layer.poles.length > 0) {
          skutmCumDists[0] = 0;
          for (let i = 1; i < layer.poles.length; i++) {
            const a = layer.poles[i - 1]; const b = layer.poles[i];
            const R = 6371000;
            const dLat = (b[0] - a[0]) * Math.PI / 180;
            const dLon = (b[1] - a[1]) * Math.PI / 180;
            const s = Math.sin(dLat/2)**2 + Math.cos(a[0]*Math.PI/180) * Math.cos(b[0]*Math.PI/180) * Math.sin(dLon/2)**2;
            skutmCumDists[i] = skutmCumDists[i - 1] + R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
          }
        }
        // Garis yang digambar (ujung bisa digeser ke Tiang 2 Gardu Portal — tampilan saja)
        const drawLine = withGarduTiang2(layer, layer.line);
        const drawBase = withGarduTiang2(layer, layer.line.length >= 2 ? layer.line : layer.poles);
        return (
          <Fragment key={`saved-layer-${layer.id}`}>
            {isUbOverlay ? (
              (() => {
                const isUbExist = (layer.statusJaringan || "").toLowerCase().includes("exist");
                const rawLc = getLayerColor(layer.jenisJaringan, isUbExist ? "Existing" : "Perluasan");
                const ubColor = isUbExist ? "#1e293b" : (rawLc === "blue" ? "#2563eb" : rawLc);
                const ubDash = layer.jenisJaringan.includes("SKUTR");
                const sideSign = (layer.offsetSide ?? 4) >= 0 ? 1 : -1;
                const ubCount = layer.underbuildHost?.circuits ?? 1;
                const slotMeta = ubLayerSlotStart.get(layer.id) || { startSlot: 0, totalSideSlots: ubCount };
                // Offset dalam piksel layar relatif terhadap titik tengah tiang (radius tiang = 8.5px),
                // sehingga kabel menempel rapat di pinggiran tiang di setiap level zoom
                const slotOffsetsPx =
                  slotMeta.totalSideSlots >= 3
                    ? [4.3, 7.1, 9.8, 12.4]
                    : slotMeta.totalSideSlots === 2
                    ? [4.5, 7.7, 10.4]
                    : [4.8, 7.7, 10.4];
                const slotWeights = slotMeta.totalSideSlots >= 3 ? [2.3, 2.2, 2.0, 1.9] : slotMeta.totalSideSlots === 2 ? [2.6, 2.4, 2.1] : [3.0, 2.5, 2.2];
                const slotDashes = ["7,5", "6,5", "5,4", "4,4"];
                const baseCoords = drawBase;
                return (
                  <>
                    {Array.from({ length: ubCount }, (_, ci) => {
                      const slot = slotMeta.startSlot + ci;
                      const pxOff = sideSign * (slotOffsetsPx[slot] ?? 4.8 + slot * 2.8);
                      const weight = slotWeights[slot] ?? 2.0;
                      const pts = offsetLatLngLineByPx(baseCoords, pxOff);
                      return (
                        <Polyline
                          key={`ub-c-${layer.id}-${ci}`}
                          positions={pts}
                          pathOptions={{
                            color: ubColor,
                            weight,
                            opacity: 0.92,
                            dashArray: ubDash ? (slotDashes[slot] ?? "5,4") : undefined,
                          }}
                        />
                      );
                    })}
                  </>
                );
              })()
            ) : isKT ? (
              <>
                <Polyline positions={drawLine} pathOptions={{ color: lc, weight: 8, opacity: 0.75 }} />
                <Polyline positions={drawLine} pathOptions={{ color: "white", weight: 3, opacity: 0.5, dashArray: "12,8" }} />
              </>
            ) : layer.jenisJaringan === "SUTM + SKUTR" ? (
              // Dua garis paralel rapat dalam piksel layar sehingga selalu menempel menembus lingkaran tiang
              (() => {
                const skutrColor = layer.statusJaringan === "Perluasan" ? "darkgreen" : lc;
                const baseCoords = drawBase;
                if (baseCoords.length < 2) return <Polyline positions={baseCoords} pathOptions={{ color: lc, weight: 4, opacity: 0.75 }} />;
                const l1 = offsetLatLngLineByPx(baseCoords, 2.8);
                const l2 = offsetLatLngLineByPx(baseCoords, -2.8);
                return (<>
                  <Polyline positions={l1} pathOptions={{ color: lc, weight: 3.4, opacity: 0.8 }} />
                  <Polyline positions={l2} pathOptions={{ color: skutrColor, weight: 3.4, opacity: 0.8, dashArray: "7,6" }} />
                </>);
              })()
            ) : layer.jenisJaringan.includes("Underbuild") ? (
              // Legacy Underbuild: garis paralel rapat di sisi tiang
              (() => {
                const baseCoords = drawBase;
                const has3 = layer.jenisJaringan.includes("3 Jaringan");
                const line2 = baseCoords.length > 1 ? offsetLatLngLineByPx(baseCoords, 4.8) : null;
                const line3 = has3 && baseCoords.length > 1 ? offsetLatLngLineByPx(baseCoords, -4.8) : null;
                return (<>
                  <Polyline positions={baseCoords} pathOptions={{ color: lc, weight: 3.6, opacity: 0.8 }} />
                  {line2 && <Polyline positions={line2} pathOptions={{ color: lc, weight: 3.0, opacity: 0.85, dashArray: "7,5" }} />}
                  {line3 && <Polyline positions={line3} pathOptions={{ color: lc, weight: 2.8, opacity: 0.85, dashArray: "4,4" }} />}
                </>);
              })()
            ) : (
              <Polyline positions={drawLine} pathOptions={{ color: lc, weight: 4, opacity: 0.75, dashArray: isDash ? "8,8" : undefined }} />
            )}

            {/* Klik garis jaringan → popup info spesifikasi (hanya saat tidak ada mode lain aktif) */}
            {!drawMode && !connectMode && !editMode && !isUbOverlay && drawBase.length >= 2 && (
              <Polyline
                positions={drawBase}
                pathOptions={{ color: "#000000", opacity: 0, weight: 16 }}
              >
                <Popup maxWidth={300}>
                  {(() => {
                    const spec = describeLayerKonduktor(layer);
                    let lenM = 0;
                    for (let i = 1; i < drawBase.length; i++) {
                      lenM += turf.distance(
                        turf.point([drawBase[i - 1][1], drawBase[i - 1][0]]),
                        turf.point([drawBase[i][1], drawBase[i][0]]),
                        { units: "meters" }
                      );
                    }
                    const isExist = isStatusExisting(layer.statusJaringan);
                    return (
                      <div className="min-w-[230px] text-xs text-slate-700">
                        <div className="font-extrabold text-sm text-slate-900 mb-1 leading-tight">{layer.label}</div>
                        <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5 space-y-0.5">
                          <div className="flex justify-between gap-2"><span className="text-slate-500">Jenis</span><b className="text-blue-700 text-right">{layer.jenisJaringan}</b></div>
                          <div className="flex justify-between gap-2"><span className="text-slate-500">Status</span><b>{layer.statusJaringan}</b></div>
                          {spec.tm && (
                            <div className="flex justify-between gap-2"><span className="text-slate-500">Konduktor TM</span><b className="text-right">{spec.tm}</b></div>
                          )}
                          {spec.tr && (
                            <div className="flex justify-between gap-2"><span className="text-slate-500">Kabel TR</span><b className="text-right">{spec.tr}</b></div>
                          )}
                          <div className="flex justify-between gap-2"><span className="text-slate-500">Tiang</span><b>{layer.poles.length} · {layer.materialTiang} {layer.tinggiTiang}m</b></div>
                          <div className="flex justify-between gap-2"><span className="text-slate-500">Panjang</span><b className="text-purple-700">{Math.round(lenM)} m</b></div>
                        </div>
                        {(layer.upratingSpans || []).length > 0 && (
                          <div className="mt-1.5 rounded border border-orange-200 bg-orange-50 px-2 py-1 text-[10.5px] space-y-0.5">
                            {(layer.upratingSpans || []).map((sp) => (
                              <div key={sp.id} className="flex items-center justify-between gap-1.5">
                                <span className="font-semibold text-orange-900 truncate">
                                  ⬆ T{Math.min(sp.startPoleIdx, sp.endPoleIdx) + 1}–T{Math.max(sp.startPoleIdx, sp.endPoleIdx) + 1}
                                  {sp.konduktor ? ` · ${describeUpratingKonduktor(layer, sp).replace("Uprating ", "")}` : ""}
                                  {sp.tiang ? ` · Tiang ${sp.tiang.tinggi}m` : ""}
                                </span>
                                {onEditUprating && (
                                  <button
                                    onClick={() => { map.closePopup(); onEditUprating(layer.id, sp.id); }}
                                    className="text-[10px] font-bold text-orange-700 hover:underline cursor-pointer flex-shrink-0"
                                  >
                                    Edit
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5 justify-center mt-2">
                          <button
                            onClick={() => { map.closePopup(); onLoadLayerForEdit(layer); }}
                            className="text-[11px] bg-blue-600 text-white px-3 py-1 rounded-full font-bold hover:bg-blue-700 cursor-pointer"
                          >
                            ✏️ Edit Layer
                          </button>
                          {onStartUprating && isExist && (
                            <button
                              onClick={() => { map.closePopup(); onStartUprating(layer.id, -1); }}
                              className="text-[11px] bg-orange-500 text-white px-2.5 py-1 rounded-full font-bold hover:bg-orange-600 cursor-pointer"
                              title="Uprating konduktor / tiang pada jaringan existing ini"
                            >
                              ⬆ Uprating
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </Popup>
              </Polyline>
            )}

            {/* Uprating konduktor: ruas existing yang konduktornya diganti */}
            {(layer.upratingSpans || []).filter((sp) => sp.konduktor).map((sp) => {
              const lo = Math.max(0, Math.min(sp.startPoleIdx, sp.endPoleIdx));
              const hi = Math.min(layer.poles.length - 1, Math.max(sp.startPoleIdx, sp.endPoleIdx));
              if (hi <= lo) return null;
              const geom = sliceHostSpanGeometry(layer.poles, layer.line.length >= 2 ? layer.line : layer.poles, lo, hi);
              // Simbol uprating: merah putus-putus = bongkar konduktor lama, biru putus-putus = pasang konduktor baru
              // Jaringan ganda (SUTM + SKUTR): hanya garis sisi yang di-uprating yang ditutup, sisi lain tetap tampil
              const PX_PER_MM = 8;
              const lay = getUpratingSymbolLayout(layer.jenisJaringan, sp.konduktor?.side);
              const isDualLayer = isDualSutmSkutr(layer.jenisJaringan);
              const maskLine = offsetLatLngLineByPx(geom.line, lay.maskOff * PX_PER_MM);
              const redLine = offsetLatLngLineByPx(geom.line, lay.redOff * PX_PER_MM);
              const blueLine = offsetLatLngLineByPx(geom.line, lay.blueOff * PX_PER_MM);
              const symW = isDualLayer ? 3 : 3.5;
              let labelEls: React.ReactNode = null;
              if (upratingLabelSpanIds.has(sp.id)) {
                // Label di tengah gawang tengah, diputar searah kabel, di sisi garisnya masing-masing
                const g = lo + Math.floor((hi - lo - 1) / 2);
                const a = map.project(L.latLng(layer.poles[g][0], layer.poles[g][1]), mapZoom);
                const b = map.project(L.latLng(layer.poles[g + 1][0], layer.poles[g + 1][1]), mapZoom);
                let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
                if (deg > 90) deg -= 180;
                if (deg <= -90) deg += 180;
                // Normal satuan untuk offset positif
                const plusSeg = offsetCartesianPolyline([{ x: a.x, y: a.y }, { x: b.x, y: b.y }], 1);
                const nx = plusSeg[0].x - a.x;
                const ny = plusSeg[0].y - a.y;
                const mx = (a.x + b.x) / 2;
                const my = (a.y + b.y) / 2;
                const LABEL_GAP_PX = 11.5;
                const redD = lay.redLabel.base * PX_PER_MM + lay.redLabel.dir * LABEL_GAP_PX;
                const blueD = lay.blueLabel.base * PX_PER_MM + lay.blueLabel.dir * LABEL_GAP_PX;
                const redPos = map.unproject(L.point(mx + nx * redD, my + ny * redD), mapZoom);
                const bluePos = map.unproject(L.point(mx + nx * blueD, my + ny * blueD), mapZoom);
                const sideJenis = resolveUpratingSideJenis(layer.jenisJaringan, sp.konduktor?.side);
                const mkLabel = (text: string, color: string) =>
                  L.divIcon({
                    className: "spark-upr-lbl",
                    html: `<div style="position:absolute;left:0;top:0;transform:translate(-50%,-50%) rotate(${deg.toFixed(1)}deg);white-space:nowrap;font-size:10.5px;font-weight:800;letter-spacing:0.01em;color:${color};text-shadow:0 0 2px #fff,0 0 2px #fff,0 0 3px #fff,0 0 4px #fff;pointer-events:none;">${text}</div>`,
                    iconSize: [0, 0],
                    iconAnchor: [0, 0],
                  });
                labelEls = (
                  <>
                    <Marker
                      position={[redPos.lat, redPos.lng]}
                      icon={mkLabel(`Bongkar ${describeUpratingKonduktorLama(layer, sideJenis)}`, "#dc2626")}
                      interactive={false}
                      keyboard={false}
                    />
                    <Marker
                      position={[bluePos.lat, bluePos.lng]}
                      icon={mkLabel(`Pasang ${describeUpratingKonduktorBaru(layer, sp)}`, "#1d4ed8")}
                      interactive={false}
                      keyboard={false}
                    />
                  </>
                );
              }
              return (
                <Fragment key={`upr-${layer.id}-${sp.id}`}>
                  {/* Tutup garis existing pada ruas uprating */}
                  <Polyline positions={maskLine} pathOptions={{ color: "#ffffff", weight: lay.maskW * PX_PER_MM, opacity: isDualLayer ? 0.95 : 0.85, lineCap: "butt", interactive: false }} />
                  <Polyline positions={redLine} pathOptions={{ color: "#dc2626", weight: symW, dashArray: "10 7", lineCap: "round", interactive: false }} />
                  <Polyline positions={blueLine} pathOptions={{ color: "#1d4ed8", weight: symW, dashArray: "10 7", lineCap: "round", interactive: false }} />
                  {labelEls}
                </Fragment>
              );
            })}

            {/* Segment labels (Distance) */}
            {!isUbOverlay && layer.poles.map((pos, idx) => {
              if (idx === layer.poles.length - 1) return null;
              const p1 = turf.point([pos[1], pos[0]]);
              const p2 = turf.point([layer.poles[idx + 1][1], layer.poles[idx + 1][0]]);
              const dist = turf.distance(p1, p2, { units: "meters" });
              const mid = turf.midpoint(p1, p2);
              let angle = turf.bearing(p1, p2) - 90;
              if (angle > 90) angle -= 180; else if (angle < -90) angle += 180;
              
              const labelIcon = L.divIcon({
                className: "bg-transparent border-0",
                html: `<div style="position: absolute; left: 0; top: 0; transform: translate(-50%, -50%) rotate(${angle}deg) translateY(-14px); font-size: 13px; font-weight: 900; color: ${lc}; text-shadow: -1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff, 1px 1px 0 #fff; pointer-events: none; white-space: nowrap;">${dist.toFixed(0)} m</div>`,
                iconSize: [0, 0], iconAnchor: [0, 0],
              });
              
              return (
                <Marker
                  key={`dist-${layer.id}-${idx}`}
                  position={[mid.geometry.coordinates[1], mid.geometry.coordinates[0]] as [number, number]}
                  icon={labelIcon}
                  interactive={false}
                />
              );
            })}

            {!isUbOverlay && layer.poles.map((pos, idx) => {
              if (suppressedPoles.has(`${layer.id}-${idx}`)) return null;

              const isLastP = idx === layer.poles.length - 1;
              const isEndpointP = layer.poles.length === 1 || idx === 0 || isLastP;
              const gardu = layer.gardus[idx];
              const sisipCfg = layer.sisipPoles?.[idx];
              if (
                isEndpointP &&
                !gardu &&
                !sisipCfg &&
                standaloneBoxApps.some(
                  (app) =>
                    turf.distance(turf.point([pos[1], pos[0]]), turf.point([app.lng, app.lat]), {
                      units: "meters",
                    }) <= 2.5
                )
              ) {
                return null;
              }

              const isJunctionHost = a3HostPoles.has(`${layer.id}-${idx}`);
              const isJtmJunctionHost = layerHostIdxs.has(idx);
              const isTerminasi = isKT && (idx === 0 || isLastP);
              // Deteksi dini: SUTM host yang tersambung ke SKTM → tampil sebagai terminasi
              const overrideToTerminasi = isJunctionHost && !isKT && resolvedJunctions.some(j => {
                if (j.hostLayerId !== layer.id || j.hostPoleIdx !== idx) return false;
                const bLayer = allLayersForJunctions.find(l => l.id === j.branchLayerId) as NetworkLayer | undefined;
                const bj = bLayer?.jenisJaringan;
                return bj === "SKTM" || bj === "SKTR";
              });
              const isLayerExisting = isStatusExisting(layer.statusJaringan);
              const isEffectiveExisting = (isLayerExisting || gardu?.status === "Existing") && !sisipCfg;
              const effectiveMaterial = sisipCfg?.material ?? layer.materialTiang;
              const poleStyle = getPoleStyle({
                material: effectiveMaterial,
                status: sisipCfg ? "Perluasan" : layer.statusJaringan,
                isExisting: isEffectiveExisting,
                isLast: isLastP && !isEffectiveExisting,
                size: 17,
              });
              const sz = poleStyle.size;
              const bg = poleStyle.bg;
              const bd = poleStyle.border;

              const schoor = layer.schoors[idx];
              const schoorHtml = schoor
                ? (() => {
                    const bisector = computeBisectorAngle(layer.poles, idx, layer.offsetSide);
                    const rot = schoor.rotation !== undefined ? schoor.rotation : bisector;
                    return buildSchoorSvg(schoor, sz, rot, false);
                  })()
                : "";

              // ── Sudut dan span — dihitung lebih awal agar bisa dipakai SKUTM dan poleBodyHtml ──
              const ptCurrent = turf.point([pos[1], pos[0]]);
              let maxSpan = 0; let angle = 0;
              let poleBearing = 0;
              if (layer.poles.length > 1) {
                if (idx === 0) poleBearing = turf.bearing(ptCurrent, turf.point([layer.poles[1][1], layer.poles[1][0]]));
                else poleBearing = turf.bearing(turf.point([layer.poles[idx - 1][1], layer.poles[idx - 1][0]]), ptCurrent);
              }
              if (idx < layer.poles.length - 1) maxSpan = Math.max(maxSpan, turf.distance(ptCurrent, turf.point([layer.poles[idx + 1][1], layer.poles[idx + 1][0]]), { units: "meters" }));
              if (idx > 0) maxSpan = Math.max(maxSpan, turf.distance(ptCurrent, turf.point([layer.poles[idx - 1][1], layer.poles[idx - 1][0]]), { units: "meters" }));
              if (idx > 0 && idx < layer.poles.length - 1) {
                const b1 = turf.bearing(turf.point([layer.poles[idx - 1][1], layer.poles[idx - 1][0]]), ptCurrent);
                const b2 = turf.bearing(ptCurrent, turf.point([layer.poles[idx + 1][1], layer.poles[idx + 1][0]]));
                let diff = Math.abs(b2 - b1); if (diff > 180) diff = 360 - diff; angle = diff;
              }

              const terminasiDiamondSvg = (fill: string, stroke: string, label = "T") =>
                `<svg width="${sz*2}" height="${sz*2}" viewBox="-${sz} -${sz} ${sz*2} ${sz*2}" style="overflow:visible;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:10;"><polygon points="0,-${sz*0.85} ${sz*0.85},0 0,${sz*0.85} -${sz*0.85},0" fill="${fill}" stroke="${stroke}" stroke-width="${poleStyle.borderWidth}"/><text x="0" y="1" text-anchor="middle" dominant-baseline="middle" font-size="${sz*0.5}" font-weight="900" fill="${poleStyle.isExisting ? "#ffffff" : stroke}" font-family="monospace">${label}</text></svg>`;

              // Hitung SKUTM construction type (angle sudah tersedia di atas)
              let skutmType = "";
              if (isSkutm) {
                if (idx === 0 || isLastP) { skutmType = "Trm"; }
                else {
                  const cumDist = skutmCumDists[idx] ?? 0;
                  const mod1000 = cumDist % 1000; const mod500 = cumDist % 500;
                  if (mod1000 < 25 || mod1000 > 975) skutmType = "2xTrm";
                  else if (mod500 < 25 || mod500 > 475) skutmType = "Trm";
                  else if (angle > 75) skutmType = "2xTrm";
                  else if (angle > 5) skutmType = "LA";
                  else skutmType = "S";
                }
              }
              const allowJtmOnPole = poleSupportsJtm(layer.jenisJaringan, sisipCfg);
              if (!allowJtmOnPole && isSkutm) {
                skutmType = "";
              }
              const isSkutmTerminasi = isSkutm && allowJtmOnPole && (skutmType === "Trm" || skutmType === "2xTrm");

              const poleBodyHtml = overrideToTerminasi
                ? terminasiDiamondSvg(bg, bd)
                : isSkutmTerminasi
                ? terminasiDiamondSvg(bg, bd, skutmType === "2xTrm" ? "2T" : "T")
                : isKT
                ? (() => {
                    if (isTerminasi) return terminasiDiamondSvg(bg, bd);
                    const r = sz * 0.85;
                    const pts = Array.from({ length: 8 }, (_, i) => { const a = (i * 45 - 22.5) * Math.PI / 180; return `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`; }).join(" ");
                    return `<svg width="${sz*2}" height="${sz*2}" viewBox="-${sz} -${sz} ${sz*2} ${sz*2}" style="overflow:visible;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:10;"><polygon points="${pts}" fill="${bg}" stroke="${bd}" stroke-width="${poleStyle.borderWidth}"/><text x="0" y="1" text-anchor="middle" dominant-baseline="middle" font-size="${sz*0.55}" font-weight="900" fill="${poleStyle.isExisting ? "#ffffff" : bd}" font-family="monospace">J</text></svg>`;
                  })()
                : `<div style="width:${sz}px;height:${sz}px;background:${bg};border:${poleStyle.borderWidth}px solid ${bd};border-radius:50%;${poleStyle.isLast ? `box-shadow:0 0 0 2.5px #ff5722, 0 2px 6px rgba(0,0,0,0.5);` : `box-shadow:0 2px 4px rgba(0,0,0,0.4);`}position:relative;z-index:10;"></div>`;

              const isConnectTarget = connectMode;
              const isConnectFirstPole = connectFirst !== null && connectFirst.layerId === layer.id && connectFirst.poleIdx === idx;
              const isDragSrc = !!dragSource && dragSource.layerId === layer.id && dragSource.poleIdx === idx && !dragSource.isFromActiveLayer;
              const isDragTgt = !!dragSnapTarget && dragSnapTarget.layerId === layer.id && dragSnapTarget.poleIdx === idx && !dragSnapTarget.isFromActiveLayer;

              // ── Konstruksi Jaringan Label (A1/A2, dll) ──
              const hasJtrOnPole =
                !isSr && (
                  layer.jenisJaringan.includes("SKUTR") ||
                  layer.jenisJaringan.includes("Underbuild") ||
                  Boolean(sisipCfg && !allowJtmOnPole && (layer.jenisJaringan.includes("SUTM") || isSkutm))
                );
              let jtrType = "";
              if (hasJtrOnPole) {
                jtrType = "S";
                if (idx === 0) jtrType = "FDE";
                else if (isLastP) jtrType = "BDL+DE";
                else if (angle > 15) jtrType = "LA";
              }
              let jtmType = "";
              if (layer.jenisJaringan.includes("SUTM") && allowJtmOnPole) {
                if (layer.poles.length < 2) jtmType = "A1";
                else if (maxSpan >= 70) jtmType = "B3";
                else if (isJtmJunctionHost) jtmType = "A3 Branch";
                else if (idx === 0 || isLastP) jtmType = "A3 Pole";
                else if ((idx + 1) % 10 === 0) jtmType = "A3";
                else if (angle > 30) jtmType = "2xA3";
                else if (angle >= 10) jtmType = "A2";
                else jtmType = "A1";
              }

              // Terapkan override konstruksi jika ada (dukung dual SUTM + SKUTR dan single layer)
              const konstruksiOverride = (layer.konstruksiOverrides ?? {})[idx];
              const parsedOv = parseDualKonstruksiOverride(layer.jenisJaringan, konstruksiOverride);
              if (parsedOv.jtmOverride && layer.jenisJaringan.includes("SUTM") && allowJtmOnPole) {
                jtmType = parsedOv.jtmOverride;
              }
              if (parsedOv.jtrOverride && hasJtrOnPole) {
                jtrType = parsedOv.jtrOverride;
              }
              if (konstruksiOverride && layer.jenisJaringan === "SKUTM" && allowJtmOnPole) {
                skutmType = konstruksiOverride;
              }
              
              // Sambungan tipe & status sama yang bukan cabang → satu konstruksi saja
              const sameTypeMerge = isJunctionHost
                ? resolveSameTypeJunctionMerge(layer, idx, allLayersForJunctions, resolvedJunctions)
                : null;
              if (sameTypeMerge?.mergedCode && !konstruksiOverride) {
                if (jtmType && !sameTypeMerge.hasRealBranch) jtmType = sameTypeMerge.mergedCode;
                else if (!jtmType && jtrType) jtrType = sameTypeMerge.mergedCode;
                else if (!jtmType && skutmType) skutmType = sameTypeMerge.mergedCode;
              }

              // Hitung konstruksi gabungan untuk junction host (semua jenis jaringan)
              let combinedSuffix = "";
              if (isJunctionHost && !overrideToTerminasi) {
                const hostJunctions = resolvedJunctions.filter(
                  j =>
                    j.hostLayerId === layer.id &&
                    j.hostPoleIdx === idx &&
                    !sameTypeMerge?.mergedKeys.has(`${j.branchLayerId}-${j.branchPoleIdx}`)
                );
                const branchParts = hostJunctions.map(j => {
                  const bLayer = allLayersForJunctions.find(l => l.id === j.branchLayerId) as
                    | { poles: [number, number][]; jenisJaringan: string; konstruksiOverrides?: Record<number, string> }
                    | undefined;
                  const bIdx = j.branchPoleIdx;
                  if (!bLayer || bLayer.poles.length < 1 || bIdx < 0 || bIdx >= bLayer.poles.length) return "";
                  const bPoles = bLayer.poles;
                  const bIsEnd = bIdx === 0 || bIdx === bPoles.length - 1;

                  // Hormati override konstruksi pada branch layer
                  const rawBOverride = (bLayer.konstruksiOverrides ?? {})[bIdx];
                  if (rawBOverride) {
                    const parsedBOv = parseDualKonstruksiOverride(bLayer.jenisJaringan, rawBOverride);
                    return isDualSutmSkutr(bLayer.jenisJaringan)
                      ? [parsedBOv.jtmOverride, parsedBOv.jtrOverride].filter(Boolean).join("/") || rawBOverride
                      : rawBOverride;
                  }

                  const bPt = turf.point([bPoles[bIdx][1], bPoles[bIdx][0]]);
                  let bAngle = 0;
                  if (bIdx > 0 && bIdx < bPoles.length - 1) {
                    const bb1 = turf.bearing(turf.point([bPoles[bIdx - 1][1], bPoles[bIdx - 1][0]]), bPt);
                    const bb2 = turf.bearing(bPt, turf.point([bPoles[bIdx + 1][1], bPoles[bIdx + 1][0]]));
                    let bdiff = Math.abs(bb2 - bb1); if (bdiff > 180) bdiff = 360 - bdiff;
                    bAngle = bdiff;
                  }

                  let bJtm = "";
                  if (bLayer.jenisJaringan.includes("SUTM")) {
                    let bMaxSpan = 0;
                    if (bIdx < bPoles.length - 1) bMaxSpan = Math.max(bMaxSpan, turf.distance(bPt, turf.point([bPoles[bIdx + 1][1], bPoles[bIdx + 1][0]]), { units: "meters" }));
                    if (bIdx > 0) bMaxSpan = Math.max(bMaxSpan, turf.distance(bPt, turf.point([bPoles[bIdx - 1][1], bPoles[bIdx - 1][0]]), { units: "meters" }));
                    if (bMaxSpan >= 70) bJtm = "B3";
                    else if (bIsEnd || (bIdx + 1) % 10 === 0) bJtm = "A3";
                    else if (bAngle > 30) bJtm = "2xA3";
                    else if (bAngle >= 10) bJtm = "A2";
                    else bJtm = "A1";
                  }

                  let bJtr = "";
                  if (bLayer.jenisJaringan.includes("SKUTR") || bLayer.jenisJaringan.includes("Underbuild")) {
                    if (bIdx === 0) bJtr = "FDE";
                    else if (bIsEnd) bJtr = "BDL+DE";
                    else if (bAngle > 15) bJtr = "LA";
                    else bJtr = "S";
                  }

                  let bSkutm = "";
                  if (bLayer.jenisJaringan === "SKUTM") {
                    if (bIsEnd) bSkutm = "Trm";
                    else if (bAngle > 75) bSkutm = "2xTrm";
                    else if (bAngle > 5) bSkutm = "LA";
                    else bSkutm = "S";
                  }

                  let bKabel = "";
                  if (bLayer.jenisJaringan === "SKTM" || bLayer.jenisJaringan === "SKTR") {
                    bKabel = bIsEnd ? "TRM" : "JNT";
                  }

                  return [bJtm, bJtr, bSkutm, bKabel].filter(Boolean).join("+");
                }).filter(Boolean);
                if (branchParts.length > 0) combinedSuffix = "+" + branchParts.join("+");
              }

              const baseConstruct = jtmType || jtrType || skutmType || (isKT ? (isTerminasi ? "T" : "J") : "");
              const baseParts = resolveHostJunctionDisplayParts(
                layer,
                idx,
                baseConstruct,
                allLayersForJunctions,
                resolvedJunctions
              );
              let mapLabelHtml = "";
              if (overrideToTerminasi) {
                mapLabelHtml = "T";
              } else if (isEffectiveExisting && baseParts.existingPart && baseParts.newPart) {
                mapLabelHtml = `<span style="color:#0f172a;">${baseParts.existingPart}+</span><span style="color:#dc2626;">${baseParts.newPart}</span>`;
                if (jtmType && jtrType) mapLabelHtml += `<br/>${jtrType}`;
              } else if (combinedSuffix) {
                mapLabelHtml = baseConstruct + combinedSuffix;
                if (jtmType && jtrType) mapLabelHtml += `<br/>${jtrType}`;
              } else if (isKT) {
                mapLabelHtml = isTerminasi ? "T" : "J";
              } else if (jtmType && jtrType) {
                mapLabelHtml = `${jtmType}<br/>${jtrType}`;
              } else {
                mapLabelHtml = baseConstruct;
              }

              if (gardu) {
                const isGrdExist = gardu.status === "Existing";
                const isGrdUp = Boolean(gardu.uprating?.enabled);
                const travesLbl = getPortalTravesLabel(gardu);
                const t2Tag = travesLbl ? ` | ${travesLbl}` : "";
                if (isGrdUp && gardu.uprating) {
                  const upText = formatGarduUpratingText(
                    gardu.namaGardu,
                    gardu.uprating.trafoLama || gardu.trafo,
                    gardu.uprating.trafoBaru || gardu.trafo
                  );
                  mapLabelHtml += `<br/><span style="color:#0284c7;font-size:10px;font-weight:800;">${upText}<br/>Gardu ${gardu.jenis}${t2Tag}</span>`;
                } else {
                  const gColor = isGrdExist ? "#334155" : "#7e22ce";
                  const gName = gardu.namaGardu ? `<b>${gardu.namaGardu}</b> · ` : "";
                  const gStatusTag = isGrdExist ? "Eksisting" : "";
                  mapLabelHtml += `<br/><span style="color:${gColor};font-size:10px;">${gName}Gardu ${gardu.jenis}${gStatusTag ? ` (${gStatusTag})` : ""}<br/>${gardu.trafo}${t2Tag}</span>`;
                }
              }
              const boxApp = layer.boxApps?.[idx];
              if (boxApp) {
                const isPd = boxApp.status === "Perubahan Daya";
                const isExApp = boxApp.status === "Existing";
                const defaultLbl = isPd
                  ? `PD ${boxApp.oldKva || "23"} -> ${boxApp.kva || "41.5"} kVA`
                  : `APP ${boxApp.kva || "41.5"} kVA`;
                const appLbl = boxApp.label || defaultLbl;
                const appClr = isExApp ? "#334155" : isPd ? "#0369a1" : "#1d4ed8";
                mapLabelHtml += `<br/><span style="color:${appClr};font-size:9.5px;font-weight:800;">📦 ${appLbl}</span>`;
              }
              const upTiang = findTiangUpratingAt(layer, idx);
              if (upTiang) {
                const upTag = `<span style="display:inline-block;margin-top:1px;background:#fff7ed;color:#c2410c;border:1px solid #fdba74;border-radius:3px;padding:0 3px;font-size:8px;font-weight:800;">⬆ ${describeUpratingTiang(upTiang).replace("Uprating ", "")}</span>`;
                mapLabelHtml = mapLabelHtml ? `${mapLabelHtml}<br/>${upTag}` : upTag;
              }
              // Label SISIP hanya untuk tiang baru yang disisipkan ke jalur EXISTING
              if (sisipCfg && isLayerExisting) {
                const sisipTag = `<span style="display:inline-block;margin-top:1px;background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;border-radius:3px;padding:0 3px;font-size:8px;font-weight:800;">SISIP ${sisipCfg.tinggi}m</span>`;
                mapLabelHtml = mapLabelHtml ? `${mapLabelHtml}<br/>${sisipTag}` : sisipTag;
              }

              const ubOverlaysAtPole = underbuildAtHostPole.get(`${layer.id}-${idx}`) || [];
              if (ubOverlaysAtPole.length > 0) {
                ubOverlaysAtPole.forEach((ub) => {
                  const ubClr = ub.isExisting ? "#0f172a" : "#dc2626";
                  const ubSpan = `<span style="color:${ubClr};font-size:10px;">${ub.code}</span>`;
                  mapLabelHtml = mapLabelHtml ? `${mapLabelHtml}<br/>${ubSpan}` : ubSpan;
                });
              }

              const defaultLabelColor = isEffectiveExisting
                ? baseParts.newPart
                  ? "#dc2626"
                  : "#0f172a"
                : "#c2410c";
              const labelDiv = mapLabelHtml
                ? `<div style="position:absolute;top:${sz+3}px;left:50%;transform:translateX(-50%);font-size:11px;font-weight:900;color:${defaultLabelColor};text-shadow:-1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff, 1px 1px 0 #fff;white-space:nowrap;pointer-events:none;z-index:20;text-align:center;line-height:1.1;">${mapLabelHtml}</div>`
                : "";
                
              const garduHtml = gardu ? buildGarduSvg(gardu, sz, bd, poleStyle.isLast, isEffectiveExisting) : "";
              const boxAppHtml = boxApp ? buildBoxAppSvg(boxApp, sz) : "";
              const isArresterLayer = allowJtmOnPole;
              const hasNewUbGrounding = ubOverlaysAtPole.some((u) => !u.isExisting && u.isGrounded);
              const hasNewUbArrester = ubOverlaysAtPole.some((u) => !u.isExisting && u.isGrounded && u.isArrester);
              const isPoleGrounded = !isEffectiveExisting && !isKT && (isSkutmTerminasi || groundedSet.has(idx));
              const outwardAngleGrounding = poleBearing + (layer.offsetSide > 0 ? 90 : -90);
              const groundingOffset = sz / 2 + 9;
              const groundingHtml = isSkutmTerminasi
                ? `<div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(${outwardAngleGrounding}deg) translateY(-${groundingOffset}px); color: black; pointer-events: none; z-index: 5;"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${lc}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(1px 1px 0px white);"><path d="M12 24v-6"/><path d="M8 18h8"/><path d="M8 14h8"/><path d="M12 14v-4"/><path d="M4 10h16"/><path d="M7 6h10"/><path d="M10 2h4"/></svg></div>`
                : (isPoleGrounded || hasNewUbGrounding)
                ? `<div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(${outwardAngleGrounding}deg) translateY(-${groundingOffset}px); color: black; pointer-events: none; z-index: 5;">${
                    (isArresterLayer && isPoleGrounded) || hasNewUbArrester
                      ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(1px 1px 0px white);"><path d="M12 24v-6"/><path d="M8 18h8"/><path d="M8 14h8"/><path d="M12 14v-4"/><path d="M4 10h16"/><path d="M7 6h10"/><path d="M10 2h4"/></svg>`
                      : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(1px 1px 0px white);"><path d="M12 24v-10"/><path d="M4 14h16"/><path d="M7 10h10"/><path d="M10 6h4"/></svg>`
                  }</div>`
                : "";

              const finalIcon = isDragSrc
                ? L.divIcon({
                    className: "",
                    html: `<div style="position:relative;width:${sz}px;height:${sz}px;">
                             <div style="position:absolute;top:-6px;left:-6px;width:${sz+12}px;height:${sz+12}px;border:2.5px solid #f97316;border-radius:50%;opacity:0.6;"></div>
                             <div style="width:${sz}px;height:${sz}px;background:#f97316;border:2px solid white;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.5);"></div>
                             ${labelDiv}
                           </div>`,
                    iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
                  })
                : isDragTgt
                ? L.divIcon({
                    className: "",
                    html: `<div style="position:relative;width:${sz}px;height:${sz}px;">
                             <div style="position:absolute;top:-8px;left:-8px;width:${sz+16}px;height:${sz+16}px;border:3px solid #22c55e;border-radius:50%;opacity:0.7;"></div>
                             <div style="width:${sz}px;height:${sz}px;background:#22c55e;border:2px solid white;border-radius:50%;box-shadow:0 2px 8px rgba(0,0,0,0.5);"></div>
                             ${labelDiv}
                           </div>`,
                    iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
                  })
                : isConnectFirstPole
                ? L.divIcon({
                    className: "",
                    html: `<div style="position:relative;width:${sz}px;height:${sz}px;cursor:pointer;">
                             <div style="position:absolute;top:-4px;left:-4px;width:${sz+8}px;height:${sz+8}px;background:#f97316;border:3px solid white;border-radius:50%;box-shadow:0 0 0 3px #f97316,0 2px 8px rgba(0,0,0,0.4);"></div>
                             ${labelDiv}
                           </div>`,
                    iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
                  })
                : isConnectTarget
                ? L.divIcon({
                    className: "",
                    html: `<div style="position:relative;width:${sz}px;height:${sz}px;cursor:pointer;">
                             <div style="position:absolute;top:-2px;left:-2px;width:${sz+4}px;height:${sz+4}px;background:#f97316;border:2px solid white;border-radius:50%;box-shadow:0 0 0 2px #fb923c,0 2px 6px rgba(0,0,0,0.4);"></div>
                             ${labelDiv}
                           </div>`,
                    iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
                  })
                : L.divIcon({
                    className: "",
                    html: (() => {
                      const isHighlighted = highlightedLayerIds.has(layer.id);
                      const isUbSelected = underbuildStartPole?.layerId === layer.id && underbuildStartPole?.poleIdx === idx;
                      const isUbOtherTarget = editMode === "underbuild" && underbuildStartPole && underbuildStartPole.layerId === layer.id && !isUbSelected;
                      const highlightRing = isUbSelected
                        ? `<div style="position:absolute;top:-7px;left:-7px;width:${sz+14}px;height:${sz+14}px;border:3px solid #0d9488;border-radius:50%;box-shadow:0 0 0 3px rgba(13,148,136,0.28);pointer-events:none;z-index:16;"></div>`
                        : isUbOtherTarget
                        ? `<div style="position:absolute;top:-5px;left:-5px;width:${sz+10}px;height:${sz+10}px;border:2px dashed #10b981;border-radius:50%;pointer-events:none;z-index:14;"></div>`
                        : isHighlighted
                        ? `<div style="position:absolute;top:-5px;left:-5px;width:${sz+10}px;height:${sz+10}px;border:2.5px solid #6366f1;border-radius:50%;opacity:0.8;pointer-events:none;z-index:14;"></div>`
                        : "";
                      return `<div style="position:relative;width:${sz}px;height:${sz}px;cursor:${isDraggablePole ? "grab" : "pointer"}">
                                ${isJunctionHost ? `<div style="position:absolute;top:-5px;left:-5px;width:${sz+10}px;height:${sz+10}px;border:2.5px solid #7c3aed;border-radius:50%;opacity:0.9;pointer-events:none;z-index:15;"></div>` : ""}
                                ${highlightRing}${schoorHtml}${garduHtml}${boxAppHtml}${groundingHtml}${poleBodyHtml}${labelDiv}
                              </div>`;
                    })(),
                    iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2],
                  });

              return (
                <Marker
                  key={`sl-${layer.id}-${idx}-${isEffectiveExisting ? "ex" : "new"}-${poleStyle.isLast ? "end" : "mid"}`}
                  position={pos}
                  icon={finalIcon}
                  // ── Draggable saat tidak dalam mode connect / drag-to-connect ────
                  draggable={isDraggablePole}
                  eventHandlers={{
                    mousedown: (e) => {
                      const target = e.originalEvent.target as HTMLElement;
                      if (target.closest('.gardu-rot-handle')) {
                        L.DomEvent.preventDefault(e.originalEvent);
                        L.DomEvent.stopPropagation(e.originalEvent);
                        startGarduRotation(layer.id, idx, pos);
                        return;
                      }
                      if (target.closest('.gardu-drag-handle')) {
                        L.DomEvent.preventDefault(e.originalEvent);
                        L.DomEvent.stopPropagation(e.originalEvent);
                        const curG = layer.gardus?.[idx];
                        startGarduOffset(layer.id, idx, e.originalEvent.clientX, e.originalEvent.clientY, curG?.offsetX || 0, curG?.offsetY || 0);
                        return;
                      }
                      if (target.closest('.schoor-handle') && editMode !== "delete" && e.originalEvent.button === 0) {
                        L.DomEvent.preventDefault(e.originalEvent);
                        L.DomEvent.stopPropagation(e.originalEvent);
                        startRotation(layer.id, idx, pos, e.originalEvent.clientX, e.originalEvent.clientY);
                        return;
                      }
                    },
                    // Drag selesai → update posisi pole
                    dragend: (e) => {
                      cancelPendingDragConn();
                      const latlng = e.target.getLatLng();
                      let newLatLng: [number, number] = [latlng.lat, latlng.lng];

                      if (onPoleDragEndWithSnap) {
                        onPoleDragEndWithSnap(
                          layer.id,
                          idx,
                          pos,
                          newLatLng,
                          () => e.target.setLatLng(L.latLng(pos[0], pos[1]))
                        );
                        return;
                      }

                      // ── Auto-snap & connect jika digeser dekat tiang layer lain ──
                      let snapTarget: { layerId: number; poleIdx: number; coord: [number, number] } | null = null;
                      const ptCurrent = turf.point([latlng.lng, latlng.lat]);
                      
                      for (const l of savedLayers) {
                        if (l.id === layer.id) continue; // Abaikan tiang di layer yang sama
                        for (let i = 0; i < l.poles.length; i++) {
                          const p = l.poles[i];
                          const ptTarget = turf.point([p[1], p[0]]);
                          const dist = turf.distance(ptCurrent, ptTarget, { units: "meters" });
                          
                          if (dist < 5) {
                            // Cek apakah kedua tiang ini SUDAH berstatus junction
                            const isAlreadyConnected = junctions.some(j => 
                              (j.hostLayerId === l.id && j.hostPoleIdx === i && j.branchLayerId === layer.id && j.branchPoleIdx === idx) ||
                              (j.hostLayerId === layer.id && j.hostPoleIdx === idx && j.branchLayerId === l.id && j.branchPoleIdx === i)
                            );
                            
                            if (!isAlreadyConnected) {
                              snapTarget = { layerId: l.id, poleIdx: i, coord: p };
                              break;
                            }
                          }
                        }
                        if (snapTarget) break;
                      }

                      if (snapTarget) {
                        // Notifikasi prompt sesuai request user
                        if (window.confirm("Apakah Anda ingin sambung jaringan ini?")) {
                          newLatLng = snapTarget.coord; // Snap koordinat
                          onCreateJunction(snapTarget.layerId, snapTarget.poleIdx, layer.id, idx);
                        }
                      }

                      onUpdateSavedPole(layer.id, idx, newLatLng);
                    },
                    // Klik: mode sambung jaringan atau eksekusi tool edit (Group Edit Mode)
                    click: (e: L.LeafletMouseEvent) => {
                      if (didDragRef.current) { didDragRef.current = false; return; }
                      if (drawMode === "start" || drawMode === "end") {
                        // Klik tepat di tiang ke-2 Gardu Portal → titik pengambilan di Tiang 2
                        const clickedEl = e?.originalEvent?.target as HTMLElement | null;
                        const onPole2 = Boolean(clickedEl?.closest?.(".gardu-pole2"));
                        if (onSnapEndpointClick) onSnapEndpointClick(pos[0], pos[1], onPole2 ? { garduTiang2: true } : undefined);
                        return;
                      }
                      if (connectMode) {
                        if (!connectFirst) {
                          setConnectFirst({ layerId: layer.id, poleIdx: idx, coord: pos });
                        } else if (connectFirst.layerId !== layer.id || connectFirst.poleIdx !== idx) {
                          onCreateJunction(layer.id, idx, connectFirst.layerId, connectFirst.poleIdx);
                          setConnectFirst(null);
                          setConnectMode(false);
                          if (onConnected) onConnected();
                        }
                      } else if (editMode === "underbuild" && onSelectUnderbuildPole) {
                        onSelectUnderbuildPole(layer.id, idx);
                      } else if (editMode === "uprating" && onSelectUpratingPole) {
                        onSelectUpratingPole(layer.id, idx);
                      } else if (editMode === "note" && onAddNoteAt) {
                        onAddNoteAt(pos[0], pos[1], gardu?.namaGardu || "");
                      } else if ((editMode === "outlet-baru" || editMode === "rehab-inlet" || editMode === "rehab-phbtr") && onAddSpecialWorkAt) {
                        onAddSpecialWorkAt(editMode, pos[0], pos[1], gardu?.namaGardu || "");
                      } else if (editMode === "box-app" && onOpenBoxAppForPole) {
                        onOpenBoxAppForPole(layer.id, idx);
                      } else if (editMode === "konstruksi" && onPoleEdit) {
                        onPoleEdit(layer.id, idx, "konstruksi");
                      } else if (editMode === "gardu" && gardu && onEditSavedGardu && !highlightedLayerIds.has(layer.id)) {
                        onEditSavedGardu(layer.id, idx);
                      } else if (editMode && highlightedLayerIds.has(layer.id) && onPoleEdit) {
                        onPoleEdit(layer.id, idx, editMode);
                      }
                    },
                  }}
                >
                  {!drawMode && !connectMode && editMode !== "note" && editMode !== "underbuild" && editMode !== "box-app" && editMode !== "outlet-baru" && editMode !== "rehab-inlet" && editMode !== "rehab-phbtr" && (
                    <Popup>
                      <div className="text-xs w-52">
                        {/* Header */}
                        <div className="text-center mb-2">
                          <b className="text-blue-700 text-sm block">{layer.label}</b>
                          <span className="text-gray-500 text-[11px]">
                            {isKT
                              ? (isTerminasi ? "◆ Terminasi" : "⬡ Jointing")
                              : (isLastP && !isEffectiveExisting ? "🏁 Tiang Akhir" : `📍 Tiang #${idx + 1}`)}
                            {sisipCfg && (
                              <span className="ml-1 inline-block rounded bg-indigo-100 px-1.5 py-0.5 text-[9px] font-bold text-indigo-700">
                                🆕 SISIP
                              </span>
                            )}
                          </span>
                        </div>

                        {/* Atribut Jaringan */}
                        <div className="bg-gray-50 border border-gray-200 rounded px-2 py-1.5 mb-1.5 flex flex-col gap-0.5">
                          <div className="flex justify-between">
                            <span className="text-gray-500">Jenis</span>
                            <span className="font-semibold text-blue-700">{layer.jenisJaringan}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-500">Status</span>
                            <span className={`font-semibold ${isStatusExisting(layer.statusJaringan) ? "text-gray-700" : "text-green-700"}`}>
                              {layer.statusJaringan}
                            </span>
                          </div>
                          {!isKT && (
                            <>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Material</span>
                                <span className="font-semibold">
                                  Tiang {sisipCfg ? `${sisipCfg.material} (Sisip)` : layer.materialTiang}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Tinggi</span>
                                <span className="font-semibold">
                                  {sisipCfg ? sisipCfg.tinggi : layer.tinggiTiang} m
                                  {sisipCfg ? ` • ${sisipCfg.kekuatan} daN` : ""}
                                </span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-gray-500">Jarak gawang</span>
                                <span className="font-semibold">{layer.jarakGawang} m</span>
                              </div>
                            </>
                          )}
                          {/* Total panjang jaringan */}
                          <div className="flex justify-between border-t border-gray-200 mt-0.5 pt-0.5">
                            <span className="text-gray-500">Panjang total</span>
                            <span className="font-bold text-indigo-700">
                              {(() => {
                                const pts = layer.poles;
                                if (pts.length < 2) return "—";
                                let total = 0;
                                for (let i = 1; i < pts.length; i++) {
                                  const a = turf.point([pts[i-1][1], pts[i-1][0]]);
                                  const b = turf.point([pts[i][1], pts[i][0]]);
                                  total += turf.distance(a, b, { units: "meters" });
                                }
                                return total >= 1000
                                  ? `${(total / 1000).toFixed(2)} km`
                                  : `${total.toFixed(0)} m`;
                              })()}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-500">Jumlah titik</span>
                            <span className="font-semibold">{layer.poles.length} {isKT ? "titik" : "tiang"}</span>
                          </div>
                          {/* Konstruksi tiang */}
                          {(jtmType || jtrType || skutmType || isKT || ubOverlaysAtPole.length > 0) && (() => {
                            const ktDisplay = konstruksiOverride && isKT ? konstruksiOverride : (isTerminasi ? "TRM" : "JNT");
                            const parts: string[] = [];
                            if (jtmType && jtrType) {
                              parts.push(`TM: ${jtmType}`, `TR: ${jtrType}`);
                            } else if (jtmType || jtrType || skutmType || isKT) {
                              parts.push(jtmType || jtrType || skutmType || ktDisplay);
                            }
                            if (ubOverlaysAtPole.length > 0) {
                              parts.push(`UB: ${ubOverlaysAtPole.map(u => u.code).join(", ")}`);
                            }
                            const display = parts.join(" • ");
                            return (
                              <div className="flex justify-between items-center border-t border-gray-200 mt-0.5 pt-0.5">
                                <span className="text-gray-500">Konstruksi</span>
                                <span className="font-bold text-orange-700 flex items-center gap-1 text-right">
                                  {display}
                                  {konstruksiOverride && (
                                    <span className="bg-orange-100 text-orange-700 text-[8px] px-1 rounded-full border border-orange-300">✏️</span>
                                  )}
                                </span>
                              </div>
                            );
                          })()}
                        </div>

                        {/* Schoor info */}
                        {schoor && (
                          <div className="bg-emerald-50 border border-emerald-200 rounded px-2 py-1 text-[10px] text-emerald-700 font-semibold mb-1.5">
                            ⚓ {schoor.jenis}
                            {schoor.rotation !== undefined ? ` — ${schoor.rotation}° (manual)` : " — Auto arah"}
                            <br />
                            <span className="text-emerald-500 font-normal">Drag ujung simbol schoor untuk putar</span>
                          </div>
                        )}
                        {isPoleGrounded && (
                          <div className="bg-slate-100 border border-slate-300 rounded px-2 py-1 text-[10px] text-slate-800 font-semibold mb-1.5">
                            ⚡ {isArresterLayer || isSkutmTerminasi ? "Arrester 24 kV (Auto)" : "Grounding / Arde (Auto)"}
                          </div>
                        )}

                        {/* Info Gardu & Box APP pada tiang */}
                        {gardu && (
                          <div className={`border rounded px-2 py-1 text-[10px] font-semibold mb-1.5 ${
                            gardu.uprating?.enabled
                              ? "bg-sky-50 border-sky-200 text-sky-900"
                              : gardu.status === "Existing"
                              ? "bg-slate-100 border-slate-300 text-slate-800"
                              : "bg-purple-50 border-purple-200 text-purple-800"
                          }`}>
                            {gardu.uprating?.enabled
                              ? formatGarduUpratingText(
                                  gardu.namaGardu,
                                  gardu.uprating.trafoLama || gardu.trafo,
                                  gardu.uprating.trafoBaru || gardu.trafo
                                )
                              : `${gardu.namaGardu ? `${gardu.namaGardu} · ` : ""}⚡ Gardu ${gardu.jenis} (${gardu.status === "Existing" ? "Eksisting" : "Baru"}) · ${gardu.trafo}`}
                            {getPortalTravesLabel(gardu) ? ` · ${getPortalTravesLabel(gardu)}` : ""}
                          </div>
                        )}
                        {boxApp && (
                          <div className="bg-blue-50 border border-blue-200 rounded px-2 py-1 text-[10px] text-blue-900 font-semibold mb-1.5">
                            📦 {boxApp.label || `Box APP ${boxApp.kva || "41.5"} kVA`} (
                            {boxApp.status === "Existing"
                              ? "Eksisting"
                              : boxApp.status === "Perubahan Daya"
                              ? `Perubahan Daya ${boxApp.oldKva || "23"} -> ${boxApp.kva || "41.5"} kVA`
                              : "Baru"}{" "}
                            · {boxApp.dudukan || "Tiang"})
                          </div>
                        )}

                        {/* Actions */}
                        <div className="bg-blue-50 border border-blue-100 rounded px-2 py-1 text-[10px] text-blue-600 mb-1.5">
                          🖱️ Drag tiang untuk geser posisi
                        </div>
                        {/* Daftar uprating konduktor/tiang pada jaringan existing ini */}
                        {(layer.upratingSpans || []).length > 0 && (
                          <div className="mb-1.5 rounded border border-orange-200 bg-orange-50 px-2 py-1 text-[10.5px] space-y-0.5">
                            {(layer.upratingSpans || []).map((sp) => (
                              <div key={sp.id} className="flex items-center justify-between gap-1.5">
                                <span className="font-semibold text-orange-900 truncate">
                                  ⬆ T{Math.min(sp.startPoleIdx, sp.endPoleIdx) + 1}–T{Math.max(sp.startPoleIdx, sp.endPoleIdx) + 1}
                                  {sp.konduktor ? ` · Konduktor ${sp.konduktor.kondukturUkuran} mm²` : ""}
                                  {sp.tiang ? ` · Tiang ${sp.tiang.tinggi}m` : ""}
                                </span>
                                {onEditUprating && (
                                  <button
                                    onClick={() => { map.closePopup(); onEditUprating(layer.id, sp.id); }}
                                    className="text-[10px] font-bold text-orange-700 hover:underline cursor-pointer flex-shrink-0"
                                  >
                                    Edit
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5 justify-center">
                          <button
                            onClick={() => onLoadLayerForEdit(layer)}
                            className="text-[11px] bg-blue-600 text-white px-3 py-1 rounded-full font-bold hover:bg-blue-700 cursor-pointer"
                          >
                            ✏️ Edit Layer
                          </button>
                          {onStartUprating && isStatusExisting(layer.statusJaringan) && !layer.underbuildHost && (
                            <button
                              onClick={() => { map.closePopup(); onStartUprating(layer.id, idx); }}
                              className="text-[11px] bg-orange-500 text-white px-2.5 py-1 rounded-full font-bold hover:bg-orange-600 cursor-pointer"
                              title="Uprating konduktor / tiang mulai dari tiang ini"
                            >
                              ⬆ Uprating
                            </button>
                          )}
                          {onEditSavedGardu && (
                            <button
                              onClick={() => {
                                map.closePopup();
                                onEditSavedGardu(layer.id, idx);
                              }}
                              className="text-[11px] bg-purple-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-purple-700 cursor-pointer"
                            >
                              {gardu ? "🏭 Edit Gardu" : "⚡ +Gardu"}
                            </button>
                          )}
                          {onOpenBoxAppForPole && (
                            <button
                              onClick={() => {
                                map.closePopup();
                                onOpenBoxAppForPole(layer.id, idx);
                              }}
                              className="text-[11px] bg-sky-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-sky-700 cursor-pointer"
                            >
                              {boxApp ? "📦 Edit APP" : "📦 +Box APP"}
                            </button>
                          )}
                          {onAddSpecialWorkAt && (
                            <>
                              <button
                                onClick={() => {
                                  map.closePopup();
                                  onAddSpecialWorkAt("outlet-baru", pos[0], pos[1], gardu?.namaGardu || "");
                                }}
                                className="text-[11px] bg-emerald-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-emerald-700 cursor-pointer"
                              >
                                ⚡ +Outlet
                              </button>
                              <button
                                onClick={() => {
                                  map.closePopup();
                                  onAddSpecialWorkAt("rehab-inlet", pos[0], pos[1], gardu?.namaGardu || "");
                                }}
                                className="text-[11px] bg-cyan-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-cyan-700 cursor-pointer"
                              >
                                🔧 +Inlet
                              </button>
                              <button
                                onClick={() => {
                                  map.closePopup();
                                  onAddSpecialWorkAt("rehab-phbtr", pos[0], pos[1], gardu?.namaGardu || "");
                                }}
                                className="text-[11px] bg-rose-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-rose-700 cursor-pointer"
                              >
                                🔩 +PHBTR
                              </button>
                            </>
                          )}
                          {onEditSisipPole && sisipCfg && (
                            <button
                              onClick={() => {
                                map.closePopup();
                                onEditSisipPole(layer.id, idx);
                              }}
                              className="text-[11px] bg-indigo-600 text-white px-3 py-1 rounded-full font-bold hover:bg-indigo-700 cursor-pointer"
                            >
                              ✏️ Edit Sisip
                            </button>
                          )}
                          {onEditKonstruksi && (jtmType || jtrType || skutmType || isKT || Boolean(gardu)) && (
                            <button
                              onClick={() => {
                                map.closePopup();
                                onEditKonstruksi(layer.id, idx);
                              }}
                              className="text-[11px] bg-orange-500 text-white px-3 py-1 rounded-full font-bold hover:bg-orange-600 cursor-pointer"
                            >
                              ✏️ Konstruksi
                            </button>
                          )}
                          {onAddNoteAt && (
                            <button
                              onClick={() => {
                                map.closePopup();
                                onAddNoteAt(pos[0], pos[1], gardu?.namaGardu || "");
                              }}
                              className="text-[11px] bg-amber-500 text-white px-3 py-1 rounded-full font-bold hover:bg-amber-600 cursor-pointer"
                            >
                              📝 Catatan
                            </button>
                          )}
                          {onDeleteSavedPole && layer.poles.length > 2 && (
                            <button
                              onClick={() => {
                                map.closePopup();
                                onDeleteSavedPole(layer.id, idx);
                              }}
                              className="text-[11px] bg-red-500 text-white px-3 py-1 rounded-full font-bold hover:bg-red-600 cursor-pointer"
                            >
                              {sisipCfg ? "🗑️ Hapus Sisip" : "🗑️ Hapus"}
                            </button>
                          )}
                        </div>
                      </div>
                    </Popup>
                  )}

                </Marker>
              );
            })}
          </Fragment>
        );
      })}

      {/* ─── Garis koneksi antar layer ─────────────────────────────────────── */}
      {connections.map(conn => (
        <Fragment key={`conn-${conn.id}`}>
          <Polyline
            positions={[conn.from, conn.to]}
            pathOptions={{ color: "#f97316", weight: 3, dashArray: "8,5", opacity: 0.9 }}
          />
        </Fragment>
      ))}

      {/* ─── Marker titik awal ─────────────────────────────────────────────── */}
      {startPos && poles.length === 0 && (() => {
        const isSnapped = !!snapStart;
        const isMidLine = snapStart?.isMidLine;
        const markerHtml = isMidLine
          ? `<div style="position:relative;width:22px;height:22px;">
               <svg width="26" height="26" viewBox="-13 -13 26 26" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);overflow:visible;">
                 <polygon points="0,-11 11,0 0,11 -11,0" fill="#0d9488" stroke="white" stroke-width="2.5"/>
                 <text x="0" y="1" text-anchor="middle" dominant-baseline="middle" font-size="9" font-weight="900" fill="white" font-family="system-ui,sans-serif">S</text>
               </svg>
               <div style="position:absolute;top:-5px;left:-5px;width:32px;height:32px;border:2.5px solid #0d9488;border-radius:50%;opacity:0.5;"></div>
             </div>`
          : `<div style="position:relative;width:22px;height:22px;"><div style="width:22px;height:22px;background:${isSnapped ? "#16a34a" : "#059669"};border:3px solid white;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;color:white;font-weight:900;font-size:10px;font-family:system-ui,sans-serif;">S</div>${isSnapped ? `<div style="position:absolute;top:-4px;left:-4px;width:30px;height:30px;border:2.5px solid #22c55e;border-radius:50%;opacity:0.6;"></div>` : ""}</div>`;
        const icon = L.divIcon({ className: "", html: markerHtml, iconSize: [22, 22], iconAnchor: [11, 11] });
        return (
          <Marker position={startPos} icon={icon}>
            <Popup>
              <b>📍 Titik Awal (Start)</b>
              <br />
              <span style={{ color: "#047857", fontWeight: "bold", fontSize: "11px" }}>Label Skematik: Titik Pengambilan</span>
              {isSnapped && <><br /><span style={{ color: isMidLine ? "#0f766e" : "#16a34a", fontWeight: "bold" }}>{isMidLine ? "⑂ Cabang dari" : "⚡ Tersambung ke"}: {snapStart!.label}</span></>}
            </Popup>
          </Marker>
        );
      })()}

      {/* ─── Marker titik akhir ────────────────────────────────────────────── */}
      {endPos && poles.length === 0 && (() => {
        const isSnapped = !!snapEnd;
        const isMidLine = snapEnd?.isMidLine;
        const markerHtml = isMidLine
          ? `<div style="position:relative;width:20px;height:20px;">
               <svg width="24" height="24" viewBox="-12 -12 24 24" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);overflow:visible;">
                 <polygon points="0,-10 10,0 0,10 -10,0" fill="#0d9488" stroke="white" stroke-width="2.5"/>
               </svg>
             </div>`
          : `<div style="position:relative;width:20px;height:20px;"><div style="width:20px;height:20px;background:${isSnapped ? "#22c55e" : "#ef4444"};border:3px solid white;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.4);"></div>${isSnapped ? `<div style="position:absolute;top:-4px;left:-4px;width:28px;height:28px;border:2.5px solid #22c55e;border-radius:50%;opacity:0.6;"></div>` : ""}</div>`;
        const icon = L.divIcon({ className: "", html: markerHtml, iconSize: [20, 20], iconAnchor: [10, 10] });
        return (
          <Marker position={endPos} icon={icon}>
            <Popup>
              <b>Titik Akhir</b>
              {isSnapped && <><br /><span style={{ color: isMidLine ? "#0f766e" : "#16a34a", fontWeight: "bold" }}>{isMidLine ? "⑂ Cabang dari" : "⚡ Tersambung ke"}: {snapEnd!.label}</span></>}
            </Popup>
          </Marker>
        );
      })()}
    </>
  );
}
