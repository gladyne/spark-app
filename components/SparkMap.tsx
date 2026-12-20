"use client";

import { useState, useRef, Fragment, useEffect, useCallback, useMemo } from "react";
import { useSession } from "next-auth/react";
import { MapContainer, TileLayer, Marker, Popup, Polyline, LayersControl } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import * as turf from "@turf/turf";

import { useSearch } from "../hooks/useSearch";
import type {
  BoxAppConfig,
  ConnectFirstState,
  Connection,
  DragSource,
  DragTarget,
  GarduConfig,
  JunctionInfo,
  MapAnnotation,
  MapAnnotationKind,
  MapNote,
  MapNoteColor,
  MapNoteWorkType,
  NetworkLayer,
  OutletBaruRabConfig,
  RehabInletRabConfig,
  RehabPhbtrRabConfig,
  SpecialWorkType,
  UpratingSpan,
  SchoorConfig,
  SisipPoleConfig,
  SnapInfo,
  StandaloneBoxApp,
} from "../types/spark";
import { haversineMeters } from "../lib/geo";
import { DEFAULT_NOTE_OFFSET, getMapNoteWorkMeta } from "../lib/mapNoteStyles";
import { countPoleTypes, computePoleTypes, computeGroundedIndices, filterJtmJunctionSets, isDualSutmSkutr, isStatusExisting, layerHasJtm, poleSupportsJtm, parseDualKonstruksiOverride, formatDualKonstruksiOverride, buildAffiliatedKonstruksiEntries, buildUpdatedOverridesPerLayer, extractGarduPole2UpdatesPerLayer } from "../lib/computePoleData";
import { buildBranchTapSpecsForLayer, buildUnifiedSavedLayerStats, getLayerJunctionSets, resolveJunctionSets, sanitizeJunctions } from "../lib/networkGrouping";
import { buildBoxAppSvg, buildGarduSvg, buildSchoorSvg } from "../lib/svgUtils";
import { formatGarduUpratingText, getValidTiangCombo, getPoleStyle, handleTiangMaterialChange, SPARK_ASSET_COLORS } from "../lib/assetStyles";

import MapClickHandler from "./map/MapClickHandler";
import MapFlyTo from "./map/MapFlyTo";
import MapCenterTracker from "./map/MapCenterTracker";
import SavedLayersRenderer from "./map/SavedLayersRenderer";
import MapNotesRenderer from "./map/MapNotesRenderer";
import MapAnnotationsLayer from "./map/MapAnnotationsLayer";
import UpratingModal from "./modals/UpratingModal";
import { findBranchesAtGardu, getPortalTravesLabel } from "../lib/garduPortal";
import { findUpratingPath } from "../lib/uprating";
import { newAnnotationId, ANNOTATION_STROKE_COLORS } from "../lib/schematic/annotations";

import GarduModal from "./modals/GarduModal";
import BoxAppModal from "./modals/BoxAppModal";
import SchoorModal from "./modals/SchoorModal";
import KonstruksiModal from "./modals/KonstruksiModal";
import NoteModal, { type NoteDraftState } from "./modals/NoteModal";
import SisipModal, { type NearbyBranchCandidate } from "./modals/SisipModal";
import {
  createDefaultOutletBaruConfig,
  createDefaultRehabInletConfig,
  createDefaultRehabPhbtrConfig,
  inferBoxAppJenisFromKva,
  sanitizeNoteTargetLabel,
} from "../lib/rab/specialWorkRab";

import SearchBar from "./sidebar/SearchBar";
import ComponentPalette from "./sidebar/ComponentPalette";
import AutoSchoorCard from "./sidebar/AutoSchoorCard";
import NoteSidebarCard from "./sidebar/NoteSidebarCard";
import NetworkSettings from "./sidebar/NetworkSettings";
import TentikanTitikCard from "./sidebar/TentikanTitikCard";
import LayerManager from "./sidebar/LayerManager";
import ExecCard from "./sidebar/ExecCard";
import RekapModal, { type LayerStat } from "./modals/RekapModal";
import RabExportModal from "./modals/RabExportModal";
import GisExportModal from "./modals/GisExportModal";
import RabSummaryPanel, { formatRupiah } from "./sidebar/RabSummaryPanel";
import { calculateRabVolumes } from "../lib/rab/rabMapper";
import { exportToPdf, type LayerDrawData } from "../lib/exportPdf";
import type { GisExportInput } from "../lib/exportGis";
import {
  buildUnderbuildLayer,
  resolveHostJenisJaringan,
  sliceHostSpanGeometry,
  SUTM_DOUBLE_CIRCUIT,
} from "../lib/underbuildUtils";
import UnderbuildModal, { type UnderbuildModalSubmit } from "./modals/UnderbuildModal";
import {
  buildCombinedMapRoads,
  fetchOsmRoadsForLayers,
  type GeoRoadSegment,
} from "../lib/geoRoads";

const DefaultIcon = L.icon({
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
  iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34],
});
L.Marker.prototype.options.icon = DefaultIcon;

// Konstanta untuk drag-to-connect
const ACTIVE_LAYER_ID = -1;
const ACTIVE_LAYER_LABEL = "Layer Aktif (Draft)";

function shiftRecordAfterDelete<T>(rec: Record<number, T> | undefined, deletedIdx: number): Record<number, T> {
  const out: Record<number, T> = {};
  if (!rec) return out;
  for (const [k, v] of Object.entries(rec)) {
    const ki = Number(k);
    if (ki === deletedIdx) continue;
    out[ki > deletedIdx ? ki - 1 : ki] = v;
  }
  return out;
}

function shiftRecordAfterInsert<T>(rec: Record<number, T> | undefined, insertIdx: number): Record<number, T> {
  const out: Record<number, T> = {};
  if (!rec) return out;
  for (const [k, v] of Object.entries(rec)) {
    const ki = Number(k);
    out[ki >= insertIdx ? ki + 1 : ki] = v;
  }
  return out;
}

/**
 * Sesuaikan index & keterhubungan junctions secara atomik setelah sebuah tiang dihapus.
 * Jika tiang yang dihapus merupakan host bagi >= 2 cabang, cabang-cabang tersebut dipromosikan agar tetap tersambung
 * dan minimal satu tiang tetap tampil di peta.
 */
function adjustJunctionsAfterPoleDelete(
  prevJ: JunctionInfo[],
  targetLayerId: number,
  deletedIdx: number
): JunctionInfo[] {
  const parentOfDeleted = prevJ.find(
    j => j.branchLayerId === targetLayerId && j.branchPoleIdx === deletedIdx
  );
  const orphans = prevJ.filter(
    j =>
      j.hostLayerId === targetLayerId &&
      j.hostPoleIdx === deletedIdx &&
      !(j.branchLayerId === targetLayerId && j.branchPoleIdx === deletedIdx)
  );

  const shiftIdx = (lid: number, pidx: number) =>
    lid === targetLayerId && pidx > deletedIdx ? pidx - 1 : pidx;

  const base = prevJ
    .filter(
      j =>
        !(j.hostLayerId === targetLayerId && j.hostPoleIdx === deletedIdx) &&
        !(j.branchLayerId === targetLayerId && j.branchPoleIdx === deletedIdx)
    )
    .map(j => ({
      ...j,
      hostPoleIdx: shiftIdx(j.hostLayerId, j.hostPoleIdx),
      branchPoleIdx: shiftIdx(j.branchLayerId, j.branchPoleIdx),
    }));

  if (orphans.length > 0 && parentOfDeleted) {
    const pHostIdx = shiftIdx(parentOfDeleted.hostLayerId, parentOfDeleted.hostPoleIdx);
    for (const o of orphans) {
      const bIdx = shiftIdx(o.branchLayerId, o.branchPoleIdx);
      if (o.branchLayerId === parentOfDeleted.hostLayerId && bIdx === pHostIdx) continue;
      base.push({
        ...o,
        hostLayerId: parentOfDeleted.hostLayerId,
        hostPoleIdx: pHostIdx,
        branchPoleIdx: bIdx,
        hostCoord: parentOfDeleted.hostCoord,
      });
    }
  } else if (orphans.length >= 2) {
    const root = orphans[0];
    const rBranchIdx = shiftIdx(root.branchLayerId, root.branchPoleIdx);
    for (let i = 1; i < orphans.length; i++) {
      const o = orphans[i];
      const oBranchIdx = shiftIdx(o.branchLayerId, o.branchPoleIdx);
      if (o.branchLayerId === root.branchLayerId && oBranchIdx === rBranchIdx) continue;
      base.push({
        ...o,
        hostLayerId: root.branchLayerId,
        hostPoleIdx: rBranchIdx,
        branchPoleIdx: oBranchIdx,
      });
    }
  }

  return base;
}

function adjustJunctionsAfterPoleInsert(
  prevJ: JunctionInfo[],
  targetLayerId: number,
  insertIdx: number
): JunctionInfo[] {
  return prevJ.map(j => ({
    ...j,
    hostPoleIdx: j.hostLayerId === targetLayerId && j.hostPoleIdx >= insertIdx ? j.hostPoleIdx + 1 : j.hostPoleIdx,
    branchPoleIdx: j.branchLayerId === targetLayerId && j.branchPoleIdx >= insertIdx ? j.branchPoleIdx + 1 : j.branchPoleIdx,
  }));
}

function cleanLineCoordsLngLat(rawCoords: number[][]): [number, number][] {
  const out: [number, number][] = [];
  for (const pt of rawCoords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      if (haversineMeters(prev[1], prev[0], lat, lng) < 0.5) continue;
    }
    out.push([lng, lat]);
  }
  return out;
}

function safeOffsetLineString(lineFeature: any, offsetMeters: number) {
  const cleanedCoords = cleanLineCoordsLngLat(lineFeature?.geometry?.coordinates || []);
  if (cleanedCoords.length < 2) return lineFeature;
  const cleaned = turf.lineString(cleanedCoords);
  if (!offsetMeters) return cleaned;
  try {
    const offsetRes = turf.lineOffset(cleaned, offsetMeters, { units: "meters" });
    const offCoords = cleanLineCoordsLngLat(offsetRes?.geometry?.coordinates || []);
    const offLen = offCoords.length >= 2 ? turf.length(turf.lineString(offCoords), { units: "kilometers" }) : 0;
    if (offCoords.length >= 2 && Number.isFinite(offLen) && offLen > 0) {
      return turf.lineString(offCoords);
    }
  } catch (err) {
    console.warn("TurfJS offset fallback ke garis asli:", err);
  }
  return cleaned;
}

// Helper universal untuk hitung konstruksi JTM
function getJtmConstruction(poles: [number, number][], idx: number): string {
  if (poles.length < 2) return "A1";
  const isLast = idx === poles.length - 1;
  let maxSpan = 0;
  if (idx < poles.length - 1) maxSpan = Math.max(maxSpan, haversineMeters(poles[idx][0], poles[idx][1], poles[idx + 1][0], poles[idx + 1][1]));
  if (idx > 0)               maxSpan = Math.max(maxSpan, haversineMeters(poles[idx][0], poles[idx][1], poles[idx - 1][0], poles[idx - 1][1]));
  if (maxSpan >= 70) return "B3";
  if (idx === 0 || isLast || (idx + 1) % 10 === 0) return "A3";
  if (idx > 0 && idx < poles.length - 1) {
    const b1 = turf.bearing(turf.point([poles[idx - 1][1], poles[idx - 1][0]]), turf.point([poles[idx][1], poles[idx][0]]));
    const b2 = turf.bearing(turf.point([poles[idx][1], poles[idx][0]]), turf.point([poles[idx + 1][1], poles[idx + 1][0]]));
    let diff = Math.abs(b2 - b1); if (diff > 180) diff = 360 - diff;
    if (diff > 30) return "2xA3";
    if (diff >= 10) return "A2";
  }
  return "A1";
}

// Hitung konstruksi JTM untuk tiang tertentu di layer tersimpan.
function computeJtmTypeForIndex(layer: NetworkLayer, idx: number): string {
  if (!layer.jenisJaringan.includes("SUTM")) return "";
  return getJtmConstruction(layer.poles, idx);
}

type HistorySnapshot = {
  description: string;
  poles: [number,number][]; line: [number,number][];
  gardus: Record<number,GarduConfig>;
  boxApps: Record<number,BoxAppConfig>;
  schoors: Record<number,SchoorConfig>;
  konstruksiOverrides: Record<number,string>;
  sisipPoles: Record<number,SisipPoleConfig>;
  savedLayers: NetworkLayer[]; junctions: JunctionInfo[];
  mapNotes: MapNote[];
  mapAnnotations: MapAnnotation[];
  standaloneBoxApps: StandaloneBoxApp[];
};

interface SisipModalRequest {
  mode: "drag-to-span" | "click-insert" | "snap-point" | "edit-sisip";
  hostLayerId: number;
  hostLabel: string;
  hostJenisJaringan: string;
  hostStatusJaringan?: string;
  coord: [number, number];
  insertIdx: number;
  lineInsertIdx: number;
  initialConfig: SisipPoleConfig;
  branchLayerId?: number;
  branchPoleIdx?: number;
  branchLabel?: string;
  branchJenisJaringan?: string;
  originalCoord?: [number, number];
  droppedCoord?: [number, number];
  revertMarker?: () => void;
  nearbyBranchCandidate?: NearbyBranchCandidate | null;
  snapWhich?: "start" | "end";
  snapRawLatLng?: [number, number];
  editPoleIdx?: number;
}

interface UnderbuildModalRequest {
  mode: "create" | "edit";
  editLayerId?: number;
  hostLayerId: number;
  hostLabel: string;
  hostJenisJaringan: string;
  hostStatusJaringan: string;
  hostTinggiTiang?: number;
  hostKekuatanTiang?: number;
  hostSisipPoles?: Record<number, SisipPoleConfig>;
  hostPoles: [number, number][];
  hostLine: [number, number][];
  initialStartIdx: number;
  initialEndIdx: number;
  initialJenisJaringan?: string;
  initialStatus?: "Perluasan" | "Existing";
  initialKonduktorJenis?: "AAAC" | "AAAC/S";
  initialUkuran?: number;
  initialKabelTipe?: string;
  initialCircuits?: 1 | 2 | 3;
  initialOffsetSide?: number;
  initialLabel?: string;
}

function getDefaultSisipConfig(
  hostJenisJaringan: string,
  branchJenisJaringan?: string
): SisipPoleConfig {
  const branchNeedsJtm =
    Boolean(branchJenisJaringan) &&
    (branchJenisJaringan!.includes("SUTM") ||
      branchJenisJaringan === "SKUTM" ||
      branchJenisJaringan === "SKTM");
  const hostHasJtr =
    hostJenisJaringan.includes("SKUTR") || hostJenisJaringan.includes("Underbuild");
  const hostHasJtm =
    hostJenisJaringan.includes("SUTM") ||
    hostJenisJaringan === "SKUTM" ||
    hostJenisJaringan.includes("Underbuild");
  const needsJtm = branchNeedsJtm || (hostHasJtm && !hostHasJtr);
  const combo = getValidTiangCombo("Beton", needsJtm ? 12 : 9, 200);
  return {
    material: combo.material,
    tinggi: combo.tinggi,
    kekuatan: combo.kekuatan,
    isJtmSupport: hostHasJtm ? needsJtm : undefined,
  };
}

function computeInsertIndicesForCoords(
  polesArr: [number, number][],
  lineArr: [number, number][],
  coord: [number, number]
): { insertIdx: number; lineInsertIdx: number } {
  const pt = turf.point([coord[1], coord[0]]);
  const poleNearest = turf.nearestPointOnLine(
    turf.lineString(polesArr.map(p => [p[1], p[0]])),
    pt,
    { units: "meters" }
  );
  const insertIdx = Math.min(polesArr.length, (poleNearest.properties.index ?? 0) + 1);
  const baseLine = lineArr.length >= 2 ? lineArr : polesArr;
  const lineNearest = turf.nearestPointOnLine(
    turf.lineString(baseLine.map(p => [p[1], p[0]])),
    pt,
    { units: "meters" }
  );
  const lineInsertIdx = Math.min(baseLine.length, (lineNearest.properties.index ?? 0) + 1);
  return { insertIdx, lineInsertIdx };
}

function insertPoleIntoNetworkLayer(
  layer: NetworkLayer,
  coord: [number, number],
  insertIdx: number,
  lineInsertIdx: number,
  sisipConfig?: SisipPoleConfig
): NetworkLayer {
  const newPoles = [...layer.poles];
  newPoles.splice(insertIdx, 0, [coord[0], coord[1]]);
  const baseLine = layer.line.length >= 2 ? layer.line : layer.poles;
  const newLine = [...baseLine];
  newLine.splice(lineInsertIdx, 0, [coord[0], coord[1]]);
  const nextSisip = shiftRecordAfterInsert(layer.sisipPoles, insertIdx);
  if (sisipConfig) {
    nextSisip[insertIdx] = sisipConfig;
  } else if (layer.statusJaringan === "Existing") {
    nextSisip[insertIdx] = getDefaultSisipConfig(layer.jenisJaringan);
  }
  return {
    ...layer,
    poles: newPoles,
    line: newLine,
    gardus: shiftRecordAfterInsert(layer.gardus, insertIdx),
    boxApps: shiftRecordAfterInsert(layer.boxApps, insertIdx),
    schoors: shiftRecordAfterInsert(layer.schoors, insertIdx),
    konstruksiOverrides: shiftRecordAfterInsert(layer.konstruksiOverrides, insertIdx),
    sisipPoles: nextSisip,
  };
}

// Helper: sisip tiang baru ke host layer pada titik mid-line snap secara pure
function applyMidLineJunction(
  layersArr: NetworkLayer[],
  junctionsArr: JunctionInfo[],
  snap: SnapInfo,
  branchLayerId: number,
  branchPoleIdx: number,
  snapCoord: [number, number],
  junctionId: number
): { nextLayers: NetworkLayer[]; nextJunctions: JunctionInfo[] } {
  const hostLayer = layersArr.find(l => l.id === snap.layerId);
  if (!hostLayer || hostLayer.poles.length < 2) {
    return { nextLayers: layersArr, nextJunctions: junctionsArr };
  }

  const baseLine = hostLayer.line.length >= 2 ? hostLayer.line : hostLayer.poles;
  const { insertIdx, lineInsertIdx } = computeInsertIndicesForCoords(
    hostLayer.poles,
    baseLine,
    snapCoord
  );

  const nextLayers = layersArr.map(l =>
    l.id !== snap.layerId
      ? l
      : insertPoleIntoNetworkLayer(l, snapCoord, insertIdx, lineInsertIdx, snap.sisipConfig)
  );

  const shiftedJunctions = junctionsArr
    .filter(j => !(j.branchLayerId === branchLayerId && j.branchPoleIdx === branchPoleIdx))
    .map(j => ({
      ...j,
      hostPoleIdx:
        j.hostLayerId === snap.layerId && j.hostPoleIdx >= insertIdx
          ? j.hostPoleIdx + 1
          : j.hostPoleIdx,
      branchPoleIdx:
        j.branchLayerId === snap.layerId && j.branchPoleIdx >= insertIdx
          ? j.branchPoleIdx + 1
          : j.branchPoleIdx,
    }));

  const nextJunctions: JunctionInfo[] = [
    ...shiftedJunctions,
    {
      id: junctionId,
      hostLayerId: snap.layerId,
      hostPoleIdx: insertIdx,
      branchLayerId,
      branchPoleIdx,
      hostCoord: [snapCoord[0], snapCoord[1]],
    },
  ];

  return { nextLayers, nextJunctions };
}

interface SparkMapProps {
  projectId?: string;
}

export default function SparkMap({ projectId }: SparkMapProps = {}) {
  // ─── Core state ───────────────────────────────────────────────────────────
  const mapRef = useRef<L.Map | null>(null);
  const [startPos, setStartPos] = useState<[number, number] | null>(null);

  // ─── User Geolocation & Project Tracking States ──────────────────────────
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);
  const userLocationRef = useRef<[number, number] | null>(null);
  userLocationRef.current = userLocation;
  const hasExistingAssetsRef = useRef(false);
  const hasLoadedProjectDataRef = useRef(!projectId);
  const schematicStateRef = useRef<{
    kop?: Partial<import("../types/schematic").SchematicKop>;
    surveyData?: import("../types/schematic").SurveyFormData;
    updatedAt?: number;
  } | null>(null);

  // ─── Database & Auth Integration States ──────────────────────────────────
  const { data: session } = useSession();
  const [projectName, setProjectName] = useState("Memuat Project...");
  const [projectDesc, setProjectDesc] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Load project
  useEffect(() => {
    if (!projectId) {
      setProjectName("Draft Baru");
      hasExistingAssetsRef.current = false;
      hasLoadedProjectDataRef.current = true;
      return;
    }
    const loadProject = async () => {
      try {
        setIsLoading(true);
        hasLoadedProjectDataRef.current = false;
        hasExistingAssetsRef.current = false;
        const res = await fetch(`/api/projects/${projectId}`);
        if (!res.ok) {
          alert("Gagal memuat project.");
          return;
        }
        const proj = await res.json();
        setProjectName(proj.name);
        setProjectDesc(proj.description);
        
        const data = proj.data;
        schematicStateRef.current = data.schematicState ?? null;
        const loadedLayers: NetworkLayer[] = Array.isArray(data.savedLayers) ? data.savedLayers : [];
        if (data.savedLayers) setSavedLayers(loadedLayers);
        if (data.junctions) {
          setJunctions(sanitizeJunctions(loadedLayers, data.junctions as JunctionInfo[]));
        }
        if (data.connections) setConnections(data.connections);
        if (data.groupNames) setGroupNames(data.groupNames);
        const loadedNotes: MapNote[] = Array.isArray(data.mapNotes) ? data.mapNotes : [];
        setMapNotes(loadedNotes);
        setMapAnnotations(Array.isArray(data.mapAnnotations) ? (data.mapAnnotations as MapAnnotation[]) : []);
        const loadedStandaloneApps: StandaloneBoxApp[] = Array.isArray(data.standaloneBoxApps) ? data.standaloneBoxApps : [];
        setStandaloneBoxApps(loadedStandaloneApps);
        
        // Cek apakah project memiliki data aset tersimpan
        const allPoles: [number, number][] = [];
        if (Array.isArray(data.savedLayers)) {
          data.savedLayers.forEach((l: any) => {
            if (Array.isArray(l.poles)) {
              l.poles.forEach((p: [number, number]) => {
                if (Array.isArray(p) && p.length === 2 && !isNaN(p[0]) && !isNaN(p[1])) {
                  allPoles.push(p);
                }
              });
            }
          });
        }

        const hasSavedAssets = allPoles.length > 0 || 
          Boolean(data.connections && data.connections.length > 0) || 
          Boolean(data.junctions && data.junctions.length > 0) ||
          loadedNotes.length > 0 ||
          loadedStandaloneApps.length > 0;

        // API project baru memberi mapCenter default Kalimantan [-0.7893, 113.9213].
        // Jangan anggap koordinat default itu sebagai posisi kustom yang memblokir GPS lokasi user.
        const isDefaultIndoCenter =
          Array.isArray(proj.mapCenter) &&
          proj.mapCenter.length >= 2 &&
          Math.abs(Number(proj.mapCenter[0]) - (-0.7893)) < 0.02 &&
          Math.abs(Number(proj.mapCenter[1]) - 113.9213) < 0.02;
        const hasCustomMapCenter = Boolean(proj.mapCenter && !isDefaultIndoCenter);

        if (hasSavedAssets || hasCustomMapCenter) {
          hasExistingAssetsRef.current = true;
          hasLoadedProjectDataRef.current = true;

          // Jika ada tiang dan mapRef siap, auto-fit ke bounds data aset
          if (allPoles.length > 0 && mapRef.current) {
            mapRef.current.fitBounds(L.latLngBounds(allPoles), { padding: [50, 50], maxZoom: 18 });
          } else if (loadedNotes.length > 0 && mapRef.current) {
            const noteCoords = loadedNotes.map(n => [n.lat, n.lng] as [number, number]);
            mapRef.current.fitBounds(L.latLngBounds(noteCoords), { padding: [50, 50], maxZoom: 18 });
          } else if (hasCustomMapCenter) {
            if (proj.mapZoom) setFlyZoom(proj.mapZoom);
            setFlyTarget(proj.mapCenter);
          }
        } else {
          // Project kosong/baru: arahkan ke lokasi GPS user saat ini
          hasExistingAssetsRef.current = false;
          hasLoadedProjectDataRef.current = true;

          if (userLocationRef.current) {
            const p = userLocationRef.current;
            mapCenterRef.current = p;
            setFlyZoom(16);
            setFlyTarget(p);
            if (mapRef.current) {
              mapRef.current.flyTo(p, 16, { duration: 1.5 });
            }
          }
        }
      } catch (e) {
        console.error(e);
        alert("Gagal memuat project.");
      } finally {
        setIsLoading(false);
      }
    };
    loadProject();
  }, [projectId]);

  // Project save function (delegasi ke ref setelah state layer terdefinisi)
  const saveProjectHandlerRef = useRef<(() => Promise<void>) | null>(null);
  const handleSaveProject = () => saveProjectHandlerRef.current?.();
  const [endPos, setEndPos] = useState<[number, number] | null>(null);
  const [mode, setMode] = useState<"start" | "end" | null>(null);
  const [poles, setPoles] = useState<[number, number][]>([]);
  const polesRef = useRef(poles);
  polesRef.current = poles;
  const [line, setLine] = useState<[number, number][]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [rawRoute, setRawRoute] = useState<any>(null);
  const [isEdited, setIsEdited] = useState(false);

  // ─── Edit modes ───────────────────────────────────────────────────────────
  const [editMode, setEditMode] = useState<"insert" | "delete" | "gardu" | "schoor" | "konstruksi" | "note" | "underbuild" | "uprating" | "box-app" | "outlet-baru" | "rehab-inlet" | "rehab-phbtr" | null>(null);
  const [isUnderbuildMode, setIsUnderbuildMode] = useState(false);
  const [underbuildStartPole, setUnderbuildStartPole] = useState<{ layerId: number; poleIdx: number; label: string } | null>(null);
  // ─── Uprating Konduktor / Tiang pada jaringan existing ───
  const [upratingStartPole, setUpratingStartPole] = useState<{ layerId: number; poleIdx: number; label: string } | null>(null);
  const [upratingModalReq, setUpratingModalReq] = useState<{
    segments: { hostLayerId: number; startIdx: number; endIdx: number; sharedIdx?: number }[];
    /** Uprating yang diedit (span pertama kelompok) */
    spanId?: string;
    groupId?: string;
  } | null>(null);
  const [underbuildModalReq, setUnderbuildModalReq] = useState<UnderbuildModalRequest | null>(null);
  const [underbuildNotif, setUnderbuildNotif] = useState<string | null>(null);
  const underbuildNotifTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ─── Map notes (box catatan & pekerjaan outlet/inlet) ────────────────────
  const [mapNotes, setMapNotes] = useState<MapNote[]>([]);
  const mapNotesRef = useRef<MapNote[]>([]);
  mapNotesRef.current = mapNotes;
  const [showMapNotes, setShowMapNotes] = useState(true);
  const [noteModalDraft, setNoteModalDraft] = useState<NoteDraftState | null>(null);

  // ─── Simbol pendukung gaya Draw.io di peta (garis, panah, kotak, elips, pagar) ───
  const [mapAnnotations, setMapAnnotations] = useState<MapAnnotation[]>([]);
  const [showMapAnnotations, setShowMapAnnotations] = useState(true);
  const [annotTool, setAnnotTool] = useState<MapAnnotationKind | null>(null);
  const [annotDraft, setAnnotDraft] = useState<[number, number][]>([]);
  const [selectedAnnotId, setSelectedAnnotId] = useState<string | null>(null);
  const [showDrawPalette, setShowDrawPalette] = useState(false);

  // ─── Gardu state ──────────────────────────────────────────────────────────
  const [gardus, setGardus] = useState<Record<number, GarduConfig>>({});
  const [selectedGarduIdx, setSelectedGarduIdx] = useState<number | null>(null);
  const [savedGarduTarget, setSavedGarduTarget] = useState<{ layerId: number; poleIdx: number } | null>(null);
  const [tempGardu, setTempGardu] = useState<GarduConfig>({ jenis: "Cantol", status: "Baru", orientasi: "Horizontal", trafo: "100 kVA" });

  // ─── Box APP state ────────────────────────────────────────────────────────
  const [boxApps, setBoxApps] = useState<Record<number, BoxAppConfig>>({});
  const [standaloneBoxApps, setStandaloneBoxApps] = useState<StandaloneBoxApp[]>([]);
  const [boxAppModalReq, setBoxAppModalReq] = useState<{
    kind: "draft-pole" | "saved-pole" | "standalone";
    layerId?: number;
    poleIdx?: number;
    standaloneId?: string;
    lat?: number;
    lng?: number;
    targetLabel?: string;
    poleMaterial?: string;
    poleTinggi?: number;
    poleKekuatan?: number;
    hasExisting?: boolean;
  } | null>(null);
  const [tempBoxApp, setTempBoxApp] = useState<BoxAppConfig>({
    jenisPengukuran: "Langsung MCCB 41.5 kVA",
    kva: "41.5",
    dudukan: "Tiang",
    status: "Baru",
  });

  // ─── Schoor state ─────────────────────────────────────────────────────────
  const [schoors, setSchoors] = useState<Record<number, SchoorConfig>>({});
  const [schoorDisabled, setSchoorDisabled] = useState<Set<number>>(new Set());
  const [selectedSchoorIdx, setSelectedSchoorIdx] = useState<number | null>(null);
  const [tempSchoor, setTempSchoor] = useState<SchoorConfig>({ jenis: "Treck" });

  // ─── Konstruksi override state ────────────────────────────────────────────
  const [konstruksiOverrides, setKonstruksiOverrides] = useState<Record<number, string>>({});
  const [sisipPoles, setSisipPoles] = useState<Record<number, SisipPoleConfig>>({});
  const [sisipModalReq, setSisipModalReq] = useState<SisipModalRequest | null>(null);
  const [selectedKonstruksiIdx, setSelectedKonstruksiIdx] = useState<number | null>(null);
  const [selectedKonstruksiSaved, setSelectedKonstruksiSaved] = useState<{ layerId: number; poleIdx: number } | null>(null);

  // ─── Auto schoor ──────────────────────────────────────────────────────────
  const [autoSchoor, setAutoSchoor] = useState(false);
  const [routingMode, setRoutingMode] = useState<"jalan" | "lurus">("jalan");
  const [autoSchoorThreshold, setAutoSchoorThreshold] = useState(15);
  const [rekapOpen, setRekapOpen] = useState(false);
  const [isPdfLoading, setIsPdfLoading] = useState(false);
  const [fetchedOsmRoads, setFetchedOsmRoads] = useState<GeoRoadSegment[]>([]);


  // ─── ETAP-style palette ───────────────────────────────────────────────────
  const [paletteSchoorJenis, setPaletteSchoorJenis] = useState<SchoorConfig["jenis"]>("Treck");
  const [paletteGarduJenis, setPaletteGarduJenis] = useState<GarduConfig["jenis"]>("Cantol");
  const [paletteGarduTrafo, setPaletteGarduTrafo] = useState("100 kVA");
  const [paletteGarduStatus, setPaletteGarduStatus] = useState<"Baru" | "Existing">("Baru");
  const [paletteGarduNama, setPaletteGarduNama] = useState("");
  const [paletteGarduOrientasi, setPaletteGarduOrientasi] = useState<GarduConfig["orientasi"]>("Horizontal");

  // ─── Multi-layer state ────────────────────────────────────────────────────
  const [savedLayers, setSavedLayers] = useState<NetworkLayer[]>([]);
  const savedLayersRef = useRef(savedLayers);
  savedLayersRef.current = savedLayers;
  const [layerCounter, setLayerCounter] = useState(1);
  const [activeEditLayerId, setActiveEditLayerId] = useState<number | null>(null);
  const [snapStart, setSnapStart] = useState<SnapInfo | null>(null);
  const [snapEnd, setSnapEnd] = useState<SnapInfo | null>(null);
  // Nama custom saat simpan layer (kosong = pakai nama default)
  const [saveName, setSaveName] = useState("");

  // ─── Connect networks ─────────────────────────────────────────────────────
  const [connections, setConnections] = useState<Connection[]>([]);
  const [connectMode, setConnectMode] = useState(false);
  const [connectFirst, setConnectFirst] = useState<ConnectFirstState>(null);
  const [connectNotif, setConnectNotif] = useState<string | null>(null);

  // ─── Junction topologis ────────────────────────────────────────────────────
  const [junctions, setJunctions] = useState<JunctionInfo[]>([]);

  // ─── Group name overrides ─────────────────────────────────────────────────
  // Key = sorted layerIds joined by "-", value = nama grup kustom
  const [groupNames, setGroupNames] = useState<Record<string, string>>({});
  // Layer IDs yang di-highlight saat mode group-edit aktif
  const [highlightedLayerIds, setHighlightedLayerIds] = useState<Set<number>>(new Set());

  // ─── History ──────────────────────────────────────────────────────────────
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  // ─── Drag-to-connect state ────────────────────────────────────────────────
  const [dragSource, setDragSource] = useState<DragSource | null>(null);
  const [dragMousePos, setDragMousePos] = useState<[number, number] | null>(null);
  const [dragSnapTarget, setDragSnapTarget] = useState<DragTarget | null>(null);
  const didDragRef = useRef<boolean>(false);
  // ─── Pending drag-to-connect (delay resolves conflict with Leaflet native drag) ─
  const pendingDragConnRef = useRef<{ layerId: number; label: string; pos: [number,number]; poleIdx: number; isFromActiveLayer?: boolean } | null>(null);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startDragConn = useCallback((layerId: number, label: string, pos: [number, number], poleIdx: number, isFromActiveLayer?: boolean) => {
    setDragSource({ layerId, label, pos, poleIdx, isFromActiveLayer });
  }, []);

  /** Jadwalkan drag-to-connect setelah 200 ms.
   *  Jika Leaflet native `dragstart` terjadi lebih dulu, timer dibatalkan
   *  dan drag pole biasa (geser posisi) diizinkan berjalan. */
  const scheduleDragConn = useCallback((layerId: number, label: string, pos: [number,number], poleIdx: number, isFromActiveLayer?: boolean) => {
    if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
    pendingDragConnRef.current = { layerId, label, pos, poleIdx, isFromActiveLayer };
    pendingTimerRef.current = setTimeout(() => {
      const p = pendingDragConnRef.current;
      if (p) {
        setDragSource({ layerId: p.layerId, label: p.label, pos: p.pos, poleIdx: p.poleIdx, isFromActiveLayer: p.isFromActiveLayer });
        pendingDragConnRef.current = null;
      }
    }, 200);
  }, []);

  const cancelPendingDragConn = useCallback(() => {
    if (pendingTimerRef.current) { clearTimeout(pendingTimerRef.current); pendingTimerRef.current = null; }
    pendingDragConnRef.current = null;
  }, []);

  const captureSnapshot = (description: string): HistorySnapshot => ({
    description,
    poles: [...poles], line: [...line],
    gardus: { ...gardus },
    boxApps: { ...boxApps },
    schoors: { ...schoors },
    konstruksiOverrides: { ...konstruksiOverrides },
    sisipPoles: { ...sisipPoles },
    savedLayers: savedLayers.map(l => ({ ...l, poles: [...l.poles], line: [...l.line], gardus: { ...l.gardus }, boxApps: l.boxApps ? { ...l.boxApps } : undefined, schoors: { ...l.schoors }, konstruksiOverrides: { ...(l.konstruksiOverrides ?? {}) }, sisipPoles: { ...(l.sisipPoles ?? {}) } })),
    junctions: [...junctions],
    mapNotes: mapNotes.map(n => ({ ...n })),
    mapAnnotations: mapAnnotations.map(a => ({ ...a, points: a.points.map(p => [p[0], p[1]] as [number, number]) })),
    standaloneBoxApps: standaloneBoxApps.map(b => ({ ...b, config: { ...b.config } })),
  });
  const commitHistory = (desc: string) => {
    setHistory(prev => [...prev, captureSnapshot(desc)].slice(-30));
    setRedoStack([]);
  };
  const restoreSnapshot = (snap: HistorySnapshot) => {
    setPoles(snap.poles); setLine(snap.line);
    setGardus(snap.gardus);
    setBoxApps(snap.boxApps || {});
    setSchoors(snap.schoors);
    setKonstruksiOverrides(snap.konstruksiOverrides);
    setSisipPoles(snap.sisipPoles || {});
    setSavedLayers(snap.savedLayers); setJunctions(snap.junctions);
    setMapNotes(snap.mapNotes || []);
    setMapAnnotations(snap.mapAnnotations || []);
    setStandaloneBoxApps(snap.standaloneBoxApps || []);
  };
  const handleUndo = () => {
    if (history.length === 0) return;
    const last = history[history.length - 1];
    setRedoStack(prev => [...prev, captureSnapshot(last.description)].slice(-30));
    setHistory(prev => prev.slice(0, -1));
    restoreSnapshot(last);
  };
  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setHistory(prev => [...prev, captureSnapshot(next.description)].slice(-30));
    setRedoStack(prev => prev.slice(0, -1));
    restoreSnapshot(next);
  };

  // ─── Callback: dua jaringan berhasil disambung ────────────────────────────
  // Dipanggil SavedLayersRenderer; menampilkan toast 2.5 detik lalu hilang
  const handleConnected = useCallback(() => {
    setConnectNotif("✅ Jaringan Berhasil Tersambung!");
    setTimeout(() => setConnectNotif(null), 2500);
  }, []);

  // ─── Callback: update rotasi schoor pada layer tersimpan ─────────────────
  const handleUpdateSchoorRotation = useCallback((layerId: number, poleIdx: number, rotation: number) => {
    setSavedLayers(prev => prev.map(layer =>
      layer.id !== layerId ? layer : {
        ...layer,
        schoors: { ...layer.schoors, [poleIdx]: { ...layer.schoors[poleIdx], rotation } },
      }
    ));
  }, []);

  // ─── Network settings ─────────────────────────────────────────────────────
  const [jenisJaringan, setJenisJaringan] = useState("SUTM");
  const [statusJaringan, setStatusJaringan] = useState("Perluasan");
  const [offsetSide, setOffsetSide] = useState(4);
  const [jarakGawang, setJarakGawang] = useState(50);
  const [tinggiTiang, setTinggiTiang] = useState(12);
  const [materialTiang, setMaterialTiang] = useState("Beton");
  const [kekuatanTiang, setKekuatanTiang] = useState<number>(350);
  const [posisiTiang, setPosisiTiang] = useState<"Tumpu" | "Topang-Sudut" | "Ujung">("Tumpu");
  const [konduktorJenis, setKonduktorJenis] = useState<"AAAC" | "AAAC/S">("AAAC/S");
  const [rabCategory, setRabCategory] = useState<"JTM" | "GARDU" | "JTR" | "AUTO">("AUTO");
  const [rabModalOpen, setRabModalOpen] = useState(false);
  const [gisModalOpen, setGisModalOpen] = useState(false);
  const [kondukturUkuran, setKondukturUkuran] = useState(70);
  // Ukuran kabel sisi TR (SKUTR) pada jaringan ganda SUTM + SKUTR / SUTM + TR Underbuild
  const [kondukturUkuranTr, setKondukturUkuranTr] = useState(70);
  const [kabelTipe, setKabelTipe] = useState<string | undefined>(undefined);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<"draw" | "edit" | "rab">("draw");
  const [saveDraftModalOpen, setSaveDraftModalOpen] = useState(false);
  const [draftSaveName, setDraftSaveName] = useState("");
  const [draftSaveCategory, setDraftSaveCategory] = useState<"" | "PBPD" | "KEHANDALAN" | "SUSUT_DROP">("");
  const [draftSaveDesc, setDraftSaveDesc] = useState("");
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const sidebarToggleMountedRef = useRef(false);

  useEffect(() => {
    if (!sidebarToggleMountedRef.current) {
      sidebarToggleMountedRef.current = true;
      return;
    }
    // Sinkronkan ukuran kanvas Leaflet selama & sesudah animasi lebar sidebar (300ms)
    const tMid = setTimeout(() => mapRef.current?.invalidateSize(), 160);
    const tEnd = setTimeout(() => mapRef.current?.invalidateSize(), 330);
    return () => {
      clearTimeout(tMid);
      clearTimeout(tEnd);
    };
  }, [sidebarOpen]);

  const trafoOptions = ["25 kVA", "50 kVA", "100 kVA", "160 kVA", "200 kVA", "250 kVA", "315 kVA", "400 kVA", "630 kVA", "1000 kVA"];
  const isKabelTanah = jenisJaringan === "SKTM" || jenisJaringan === "SKTR";
  const [rotatingSchoor, setRotatingSchoor] = useState<{ poleIdx: number; cx: number; cy: number; startX: number; startY: number; } | null>(null);
  const schoorRotMovedRef = useRef(false);
  const [rotatingGardu, setRotatingGardu] = useState<{ poleIdx: number; cx: number; cy: number; } | null>(null);
  const [offsettingGardu, setOffsettingGardu] = useState<{ poleIdx: number; startX: number; startY: number; initOffX: number; initOffY: number; } | null>(null);

  const handleUpdateGarduConfig = useCallback((layerId: number, poleIdx: number, updates: Partial<GarduConfig>) => {
    setSavedLayers(prev => prev.map(l => {
      if (l.id !== layerId) return l;
      const cur = l.gardus[poleIdx];
      if (!cur) return l;
      return {
        ...l,
        gardus: {
          ...l.gardus,
          [poleIdx]: { ...cur, ...updates },
        },
      };
    }));
  }, []);

  // ─── Callback: buat junction topologis ────────────────────────────────────
  // hostPole = tiang yang mempertahankan koordinat (menampilkan A3 indicator)
  // branchPole = tiang yang koordinatnya di-override ke host, disuppress dari render
  const handleCreateJunction = useCallback((
    hostLayerId: number, hostPoleIdx: number,
    branchLayerId: number, branchPoleIdx: number,
  ): void => {
    if (hostLayerId === branchLayerId && hostPoleIdx === branchPoleIdx) return;

    let hostCoord: [number, number] | undefined;
    let hostIsA2 = false;
    
    if (hostLayerId === ACTIVE_LAYER_ID) {
      hostCoord = poles[hostPoleIdx];
      if (jenisJaringan.includes("SUTM") && getJtmConstruction(poles, hostPoleIdx) === "A2") {
        hostIsA2 = true;
      }
    } else {
      const layer = savedLayers.find(l => l.id === hostLayerId);
      if (layer) {
        hostCoord = layer.poles[hostPoleIdx];
        if (computeJtmTypeForIndex(layer, hostPoleIdx) === "A2") hostIsA2 = true;
      }
    }

    if (!hostCoord) return;

    if (hostIsA2) {
      alert("Konstruksi A2 tidak disarankan menjadi sambungan. Pilih tiang A1 atau ujung A3."); //
      return;
    }

    // Override koordinat branch ke koordinat host yang sama persis
    if (branchLayerId === ACTIVE_LAYER_ID) {
      commitHistory("Sambung junction"); setIsEdited(true);
      const np = [...poles]; np[branchPoleIdx] = [hostCoord[0], hostCoord[1]];
      setPoles(np); setLine(np);
    } else {
      setSavedLayers(prev => prev.map(l => {
        if (l.id !== branchLayerId) return l;
        const newPoles = [...l.poles];
        newPoles[branchPoleIdx] = [hostCoord![0], hostCoord![1]];
        return { ...l, poles: newPoles, line: newPoles };
      }));
    }
    // Hapus junction lama untuk branch pole yang sama + cegah cycle jika host merupakan turunan branch
    setJunctions(prev => {
      const byBranch = new Map<string, JunctionInfo>();
      for (const j of prev) {
        if (j.branchLayerId === branchLayerId && j.branchPoleIdx === branchPoleIdx) continue;
        byBranch.set(`${j.branchLayerId}-${j.branchPoleIdx}`, j);
      }
      const newBranchKey = `${branchLayerId}-${branchPoleIdx}`;
      let curKey = `${hostLayerId}-${hostPoleIdx}`;
      const seen = new Set<string>();
      while (byBranch.has(curKey) && !seen.has(curKey)) {
        seen.add(curKey);
        const pj = byBranch.get(curKey)!;
        const parentKey = `${pj.hostLayerId}-${pj.hostPoleIdx}`;
        if (parentKey === newBranchKey) {
          byBranch.delete(curKey);
          break;
        }
        curKey = parentKey;
      }
      return [
        ...Array.from(byBranch.values()),
        { id: Date.now(), hostLayerId, hostPoleIdx, branchLayerId, branchPoleIdx, hostCoord: [hostCoord![0], hostCoord![1]] },
      ];
    });
  }, [savedLayers, poles, jenisJaringan]);

  // ─── Search hook ──────────────────────────────────────────────────────────
  const mapCenterRef = useRef<[number, number]>([-0.7893, 113.9213]);
  const { searchInput, setSearchInput, searchResults, isSearching, searchError, searchFocused, setSearchFocused,
    activeResultIdx, setActiveResultIdx, flyTarget, setFlyTarget, flyZoom, setFlyZoom,
    handleSelectLocation, handleSearchKeyDown, searchPin, clearSearchPin } = useSearch(mapCenterRef);

  // Marker Pin gaya Google Maps untuk hasil pencarian
  const searchPinIcon = useMemo(() => {
    if (typeof window === "undefined") return null;
    return L.divIcon({
      className: "search-pin-leaflet-icon bg-transparent border-0",
      html: `
        <div style="position: relative; width: 34px; height: 44px; filter: drop-shadow(0 4px 6px rgba(0,0,0,0.35)); cursor: pointer; animation: searchPinDrop 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275);">
          <svg width="34" height="44" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg">
            <ellipse cx="17" cy="42" rx="6" ry="2" fill="rgba(0,0,0,0.25)" />
            <path d="M17 1C8.163 1 1 8.163 1 17c0 10.8 14.5 24.2 15.15 24.8a1.2 1.2 0 0 0 1.7 0C18.5 41.2 33 27.8 33 17 33 8.163 25.837 1 17 1z" fill="#EA4335" stroke="#B31412" stroke-width="1.2"/>
            <circle cx="17" cy="16" r="6" fill="#FFFFFF"/>
            <circle cx="17" cy="16" r="3" fill="#C5221F"/>
          </svg>
        </div>
      `,
      iconSize: [34, 44],
      iconAnchor: [17, 44],
      popupAnchor: [0, -44],
    });
  }, []);

  // Icon marker GPS posisi user saat ini (pulsing blue dot)
  const userGpsIcon = useMemo(() => {
    if (typeof window === "undefined") return null;
    return L.divIcon({
      html: `
        <div class="gps-pulse-marker" title="Lokasi Anda Saat Ini">
          <div class="gps-pulse-ring"></div>
        </div>
      `,
      className: "custom-gps-icon",
      iconSize: [30, 30],
      iconAnchor: [15, 15],
    });
  }, []);

  // ─── Effects ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (isKabelTanah) {
      setOffsetSide(0);
      // Hanya set default 500 jika nilai saat ini masih di range mode tiang (< 100)
      // Jika user sudah set ke nilai valid kabel tanah (>= 100), pertahankan
      setJarakGawang(prev => prev < 100 ? 500 : prev);
      return;
    }
    if (isUnderbuildMode) {
      setOffsetSide(prev => (prev === 0 ? 4 : prev));
      return;
    }
    setTinggiTiang(prev => {
      if (jenisJaringan === "SKUTR" || jenisJaringan === "SR") return 9;
      if (jenisJaringan === "SUTM Underbuild (3 Jaringan)") return prev < 13 ? 13 : prev;
      return prev === 9 ? 12 : prev;
    });
    // Saat switch dari kabel tanah (prev >= 100) ke mode tiang, reset ke default tiang
    setJarakGawang(prev => {
      const isShort = jenisJaringan === "SKUTR" || jenisJaringan === "SKUTM" || jenisJaringan === "SR";
      if (prev >= 100) return isShort ? 40 : 50;
      return isShort ? 40 : (prev === 40 ? 50 : prev);
    });
  }, [jenisJaringan]);

  // Validasi kombinasi [materialTiang, tinggiTiang, kekuatanTiang] agar selalu sinkron dengan katalog KHS
  useEffect(() => {
    const valid = getValidTiangCombo(materialTiang, tinggiTiang, kekuatanTiang);
    if (valid.tinggi !== tinggiTiang) setTinggiTiang(valid.tinggi);
    if (valid.kekuatan !== kekuatanTiang) setKekuatanTiang(valid.kekuatan);
  }, [materialTiang, tinggiTiang]);

  useEffect(() => {
    if (!rawRoute || isEdited) return;
    try {
      const cleanedRawCoords = cleanLineCoordsLngLat(rawRoute?.geometry?.coordinates || []);
      if (cleanedRawCoords.length < 2) return;
      const cleanedRaw = turf.lineString(cleanedRawCoords);
      let finalRoute = offsetSide !== 0 ? safeOffsetLineString(cleanedRaw, offsetSide) : cleanedRaw;
      let distanceKm = turf.length(finalRoute, { units: "kilometers" });
      if (!Number.isFinite(distanceKm) || distanceKm <= 0.0001) {
        finalRoute = cleanedRaw;
        distanceKm = turf.length(finalRoute, { units: "kilometers" });
      }
      if (!Number.isFinite(distanceKm) || distanceKm <= 0) return;

      const generatedPoles: [number, number][] = [];
      const poleDistance = Math.max(1, jarakGawang) / 1000;
      const minDistance = (Math.max(1, jarakGawang) * 0.4) / 1000;
      let lastPoleDistance = 0;
      for (let i = 0; i <= distanceKm; i += poleDistance) {
        const seg = turf.along(finalRoute, i, { units: "kilometers" });
        const lng = Number(seg.geometry.coordinates[0]);
        const lat = Number(seg.geometry.coordinates[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          generatedPoles.push([lat, lng]);
          lastPoleDistance = i;
        }
      }
      const sisaJarak = distanceKm - lastPoleDistance;
      if (sisaJarak > 0.001) {
        if (sisaJarak < minDistance && generatedPoles.length > 1) generatedPoles.pop();
        const endSeg = turf.along(finalRoute, distanceKm, { units: "kilometers" });
        const endLng = Number(endSeg.geometry.coordinates[0]);
        const endLat = Number(endSeg.geometry.coordinates[1]);
        if (Number.isFinite(endLat) && Number.isFinite(endLng)) {
          generatedPoles.push([endLat, endLng]);
        }
      }
      if (generatedPoles.length < 2 && cleanedRawCoords.length >= 2) {
        const first = cleanedRawCoords[0];
        const last = cleanedRawCoords[cleanedRawCoords.length - 1];
        generatedPoles.splice(0, generatedPoles.length, [first[1], first[0]], [last[1], last[0]]);
      }
      if (generatedPoles.length >= 2) {
        setPoles(generatedPoles);
        setLine(generatedPoles);
      }
    } catch (e) { console.error("Gagal memperbarui rute reaktif", e); }
  }, [rawRoute, offsetSide, jarakGawang, isEdited]);

  useEffect(() => {
    if (!rotatingSchoor) return;

    if (mapRef.current) {
      mapRef.current.dragging.disable();
    }

    const onMouseMove = (e: MouseEvent) => {
      if (!schoorRotMovedRef.current) {
        if (Math.hypot(e.clientX - rotatingSchoor.startX, e.clientY - rotatingSchoor.startY) < 4) return;
        schoorRotMovedRef.current = true;
        didDragRef.current = true;
        commitHistory("Rotasi schoor");
        if (mapRef.current) mapRef.current.getContainer().style.cursor = "crosshair";
      }
      const dx = e.clientX - rotatingSchoor.cx;
      const dy = e.clientY - rotatingSchoor.cy;
      let rawAngle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
      const snapped = Math.round(((rawAngle % 360) + 360) % 360 / 5) * 5 % 360;
      
      setSchoors(prev => {
        const cur = prev[rotatingSchoor.poleIdx];
        if (!cur) return prev;
        return { ...prev, [rotatingSchoor.poleIdx]: { ...cur, rotation: snapped } };
      });
    };

    const onMouseUp = () => {
      if (schoorRotMovedRef.current) {
        setTimeout(() => { didDragRef.current = false; }, 80);
      }
      schoorRotMovedRef.current = false;
      if (mapRef.current) mapRef.current.getContainer().style.cursor = "";
      setRotatingSchoor(null);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      if (mapRef.current) {
        mapRef.current.dragging.enable();
        mapRef.current.getContainer().style.cursor = "";
      }
    };
  }, [rotatingSchoor]);

  useEffect(() => {
    if (!rotatingGardu) return;
    if (mapRef.current) mapRef.current.dragging.disable();

    const onMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - rotatingGardu.cx;
      const dy = e.clientY - rotatingGardu.cy;
      let rawAngle = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
      const snapped = Math.round(((rawAngle % 360) + 360) % 360 / 5) * 5 % 360;
      const isVert = (snapped >= 45 && snapped < 135) || (snapped >= 225 && snapped < 315);

      setGardus(prev => {
        const cur = prev[rotatingGardu.poleIdx];
        if (!cur) return prev;
        return {
          ...prev,
          [rotatingGardu.poleIdx]: {
            ...cur,
            rotationDeg: snapped,
            orientasi: isVert ? "Vertikal" : "Horizontal",
          },
        };
      });
    };

    const onMouseUp = () => setRotatingGardu(null);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      if (mapRef.current) mapRef.current.dragging.enable();
    };
  }, [rotatingGardu]);

  useEffect(() => {
    if (!offsettingGardu) return;
    if (mapRef.current) mapRef.current.dragging.disable();

    const onMouseMove = (e: MouseEvent) => {
      const dx = e.clientX - offsettingGardu.startX;
      const dy = e.clientY - offsettingGardu.startY;
      const newOffX = Math.round(offsettingGardu.initOffX + dx);
      const newOffY = Math.round(offsettingGardu.initOffY + dy);

      setGardus(prev => {
        const cur = prev[offsettingGardu.poleIdx];
        if (!cur) return prev;
        return {
          ...prev,
          [offsettingGardu.poleIdx]: {
            ...cur,
            offsetX: newOffX,
            offsetY: newOffY,
          },
        };
      });
    };

    const onMouseUp = () => setOffsettingGardu(null);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      if (mapRef.current) mapRef.current.dragging.enable();
    };
  }, [offsettingGardu]);

  // Konstruksi TM Tiang 1 Gardu Portal (traves) yang sedang diedit di Form Gardu ("" = otomatis)
  const [garduPole1Ktm, setGarduPole1Ktm] = useState<string>("");
  const garduPole1KtmInitialRef = useRef<string>("");
  useEffect(() => {
    let raw: string | undefined;
    let jenis = "";
    if (selectedGarduIdx !== null) {
      raw = konstruksiOverrides[selectedGarduIdx];
      jenis = resolveHostJenisJaringan(jenisJaringan);
    } else if (savedGarduTarget !== null) {
      const sl = savedLayers.find(l => l.id === savedGarduTarget.layerId);
      raw = sl?.konstruksiOverrides?.[savedGarduTarget.poleIdx];
      jenis = sl?.jenisJaringan || "";
    } else {
      return;
    }
    const tm = jenis.includes("SUTM") ? parseDualKonstruksiOverride(jenis, raw).jtmOverride || "" : "";
    setGarduPole1Ktm(tm);
    garduPole1KtmInitialRef.current = tm;
    // Hanya saat Form Gardu dibuka (target berubah)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGarduIdx, savedGarduTarget]);

  useEffect(() => {
    if (selectedGarduIdx !== null) {
      setTempGardu(
        gardus[selectedGarduIdx] || {
          jenis: paletteGarduJenis,
          status: paletteGarduStatus,
          namaGardu: paletteGarduNama || undefined,
          orientasi: paletteGarduOrientasi,
          trafo: paletteGarduTrafo,
        }
      );
    } else if (savedGarduTarget !== null) {
      const sl = savedLayers.find(l => l.id === savedGarduTarget.layerId);
      const existingGrd = sl?.gardus?.[savedGarduTarget.poleIdx];
      setTempGardu(
        existingGrd || {
          jenis: paletteGarduJenis,
          status: paletteGarduStatus,
          namaGardu: paletteGarduNama || undefined,
          orientasi: paletteGarduOrientasi,
          trafo: paletteGarduTrafo,
        }
      );
    }
  }, [selectedGarduIdx, savedGarduTarget, gardus, savedLayers]);

  useEffect(() => {
    if (selectedSchoorIdx !== null) setTempSchoor(schoors[selectedSchoorIdx] || effectiveSchoors[selectedSchoorIdx] || { jenis: "Treck" });
  }, [selectedSchoorIdx, schoors]);

  const [isLocatingUser, setIsLocatingUser] = useState(false);

  const locateCurrentUser = useCallback((forceFly: boolean) => {
    if (typeof window === "undefined" || !("geolocation" in navigator)) {
      if (forceFly) alert("Browser Anda tidak mendukung fitur geolokasi/GPS.");
      return;
    }

    if (forceFly) setIsLocatingUser(true);

    const handleSuccess = (pos: GeolocationPosition) => {
      const coords: [number, number] = [pos.coords.latitude, pos.coords.longitude];
      setUserLocation(coords);
      if (forceFly) setIsLocatingUser(false);

      const hasAssets = hasExistingAssetsRef.current ||
        savedLayersRef.current.length > 0 ||
        polesRef.current.length > 0;

      if (forceFly || (!hasAssets && hasLoadedProjectDataRef.current)) {
        mapCenterRef.current = coords;
        const targetZoom = forceFly ? 17 : 16;
        setFlyZoom(targetZoom);
        setFlyTarget(coords);
        if (mapRef.current) {
          mapRef.current.flyTo(coords, targetZoom, { duration: 1.2 });
        }
      }
    };

    const handleFinalError = (err: GeolocationPositionError) => {
      if (forceFly) {
        setIsLocatingUser(false);
        const msg = err.code === err.PERMISSION_DENIED
          ? "Izin lokasi/GPS ditolak oleh browser. Aktifkan izin lokasi di ikon gembok/alamat browser."
          : "Gagal mendapatkan lokasi GPS saat ini. Pastikan layanan lokasi aktif.";
        alert(msg);
      } else {
        console.warn("GPS Geolocation notice:", err.message);
      }
    };

    navigator.geolocation.getCurrentPosition(
      handleSuccess,
      (err) => {
        if (err.code === err.TIMEOUT || err.code === err.POSITION_UNAVAILABLE) {
          navigator.geolocation.getCurrentPosition(
            handleSuccess,
            handleFinalError,
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
          );
        } else {
          handleFinalError(err);
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
    );
  }, []);

  // ─── Auto-locate GPS saat mount (hanya untuk project baru/kosong) ──────────
  useEffect(() => {
    locateCurrentUser(false);
  }, [locateCurrentUser]);

  // ─── Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z ─────────────────
  const undoRef = useRef(handleUndo);
  const redoRef = useRef(handleRedo);
  undoRef.current = handleUndo;
  redoRef.current = handleRedo;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.ctrlKey && !e.shiftKey && e.key === "z") { e.preventDefault(); undoRef.current(); }
      if (e.ctrlKey && (e.key === "y" || (e.shiftKey && e.key === "z"))) { e.preventDefault(); redoRef.current(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // ─── Spatial snap: dua fase ───────────────────────────────────────────────
  // Fase 1 — vertex (semua tiang, radius 15m, Haversine eksplisit)
  //   Mengembalikan koordinat PASTI dari poles[] bukan hasil interpolasi,
  //   sehingga titik baru benar-benar melebur ke satu koordinat yang sama persis.
  // Fase 2 — mid-line tee-off (radius 20m, hanya jika Fase 1 tidak menemukan)
  //   Snap ke proyeksi tegak-lurus pada segmen garis — berguna untuk cabang baru.
  // Fase 3 — fallback: kembalikan koordinat klik asli tanpa snap.
  const SNAP_NODE_M = 15;
  const SNAP_MIDLINE_M = 20;

  // findNearestNode: loop semua vertex (bukan hanya ujung) dengan Haversine eksplisit.
  // Memakai haversineMeters() — tidak melalui turf agar tidak ada konversi CRS/rounding.
  const findNearestNode = (
    clickLat: number, clickLng: number
  ): { pos: [number, number]; layerId: number; label: string; poleIdx: number; standaloneBoxAppId?: string } | undefined => {
    type NodeHit = { pos: [number, number]; layerId: number; label: string; poleIdx: number; standaloneBoxAppId?: string };
    let minDist = Infinity;
    let best: NodeHit | undefined;
    for (const layer of savedLayers) {
      for (let pi = 0; pi < layer.poles.length; pi++) {
        const pole = layer.poles[pi];
        const d = haversineMeters(clickLat, clickLng, pole[0], pole[1]);
        if (d <= SNAP_NODE_M && d < minDist) {
          minDist = d;
          best = { pos: [pole[0], pole[1]], layerId: layer.id, label: layer.label, poleIdx: pi };
        }
      }
    }
    for (const app of standaloneBoxApps) {
      const d = haversineMeters(clickLat, clickLng, app.lat, app.lng);
      if (d <= SNAP_NODE_M && d < minDist) {
        minDist = d;
        best = {
          pos: [app.lat, app.lng],
          layerId: -2,
          label: app.config?.label || `Box APP ${app.config?.kva || "41.5"} kVA`,
          poleIdx: -1,
          standaloneBoxAppId: app.id,
        };
      }
    }
    return best;
  };

  const snapToNearestPoint = (clickLat: number, clickLng: number): { pos: [number, number]; info: SnapInfo | null } => {
    // Fase 1: vertex snap — koordinat pasti dari stored poles atau Box APP Tembok
    const node = findNearestNode(clickLat, clickLng);
    if (node) {
      return {
        pos: node.pos,
        info: {
          layerId: node.layerId,
          label: node.label,
          poleIdx: node.poleIdx,
          ...(node.standaloneBoxAppId ? { standaloneBoxAppId: node.standaloneBoxAppId } : {}),
        },
      };
    }

    // Fase 2: mid-line snap — proyeksi ke segmen (cabang tee-off)
    const clickPt = turf.point([clickLng, clickLat]);
    let minMlDist = Infinity;
    type MlHit = { pos: [number, number]; layerId: number; label: string };
    let nearestMl: MlHit | undefined;
    for (const layer of savedLayers) {
      if (layer.line.length < 2) continue;
      try {
        const lineGeo = turf.lineString(layer.line.map(p => [p[1], p[0]]));
        const nearest = turf.nearestPointOnLine(lineGeo, clickPt, { units: "meters" });
        const d = nearest.properties.dist ?? Infinity;
        if (d <= SNAP_MIDLINE_M && d < minMlDist) {
          minMlDist = d;
          nearestMl = {
            pos: [nearest.geometry.coordinates[1], nearest.geometry.coordinates[0]],
            layerId: layer.id, label: layer.label,
          };
        }
      } catch { /* abaikan error geometri */ }
    }
    if (nearestMl) return { pos: nearestMl.pos, info: { layerId: nearestMl.layerId, label: nearestMl.label, isMidLine: true } };

    // Fase 3: tidak ada snap — gunakan koordinat klik asli
    return { pos: [clickLat, clickLng], info: null };
  };

  const findMidSpanTarget = (
    latlng: [number, number],
    excludeLayerId: number | null,
    maxDistM = 15
  ): {
    layerId: number;
    label: string;
    jenisJaringan: string;
    statusJaringan: string;
    coord: [number, number];
    insertIdx: number;
    lineInsertIdx: number;
    distM: number;
  } | null => {
    const pt = turf.point([latlng[1], latlng[0]]);
    const candidateLayers: Array<{
      id: number;
      label: string;
      jenisJaringan: string;
      statusJaringan: string;
      poles: [number, number][];
      line: [number, number][];
    }> = [
      ...savedLayers,
      ...(poles.length >= 2
        ? [
            {
              id: activeEditLayerId ?? ACTIVE_LAYER_ID,
              label: saveName.trim() || ACTIVE_LAYER_LABEL,
              jenisJaringan,
              statusJaringan,
              poles,
              line: line.length >= 2 ? line : poles,
            },
          ]
        : []),
    ];

    let best: {
      layerId: number;
      label: string;
      jenisJaringan: string;
      statusJaringan: string;
      coord: [number, number];
      insertIdx: number;
      lineInsertIdx: number;
      distM: number;
    } | null = null;

    for (const l of candidateLayers) {
      if (l.id === excludeLayerId || l.poles.length < 2) continue;
      let nearPole = false;
      for (const p of l.poles) {
        if (turf.distance(pt, turf.point([p[1], p[0]]), { units: "meters" }) < 5) {
          nearPole = true;
          break;
        }
      }
      if (nearPole) continue;

      const baseLine = l.line.length >= 2 ? l.line : l.poles;
      try {
        const lineGeo = turf.lineString(baseLine.map(p => [p[1], p[0]]));
        const nearest = turf.nearestPointOnLine(lineGeo, pt, { units: "meters" });
        const d = nearest.properties.dist ?? Infinity;
        if (d <= maxDistM && (!best || d < best.distM)) {
          const snapCoord: [number, number] = [
            nearest.geometry.coordinates[1],
            nearest.geometry.coordinates[0],
          ];
          const snapPt = turf.point([snapCoord[1], snapCoord[0]]);
          const tooCloseToVertex = l.poles.some(
            p => turf.distance(snapPt, turf.point([p[1], p[0]]), { units: "meters" }) < 5
          );
          if (tooCloseToVertex) continue;
          const indices = computeInsertIndicesForCoords(l.poles, baseLine, snapCoord);
          best = {
            layerId: l.id,
            label: l.label,
            jenisJaringan: l.jenisJaringan,
            statusJaringan: l.statusJaringan,
            coord: snapCoord,
            insertIdx: indices.insertIdx,
            lineInsertIdx: indices.lineInsertIdx,
            distM: d,
          };
        }
      } catch {
        /* abaikan geometri invalid */
      }
    }
    return best;
  };

  const findNearbyBranchCandidate = (
    coord: [number, number],
    hostLayerId: number,
    maxDistM = 15
  ): NearbyBranchCandidate | null => {
    const pt = turf.point([coord[1], coord[0]]);
    const sources: Array<{
      id: number;
      label: string;
      jenisJaringan: string;
      statusJaringan: string;
      poles: [number, number][];
    }> = [
      ...savedLayers,
      ...(poles.length >= 1
        ? [
            {
              id: activeEditLayerId ?? ACTIVE_LAYER_ID,
              label: saveName.trim() || ACTIVE_LAYER_LABEL,
              jenisJaringan,
              statusJaringan,
              poles,
            },
          ]
        : []),
    ];

    let best: NearbyBranchCandidate | null = null;
    for (const s of sources) {
      if (s.id === hostLayerId || s.statusJaringan === "Existing" || s.poles.length === 0) continue;
      const endpointIdxs = s.poles.length === 1 ? [0] : [0, s.poles.length - 1];
      for (const eIdx of endpointIdxs) {
        const alreadyJoined = junctions.some(
          j =>
            (j.branchLayerId === s.id && j.branchPoleIdx === eIdx) ||
            (j.hostLayerId === s.id && j.hostPoleIdx === eIdx)
        );
        if (alreadyJoined) continue;
        const ep = s.poles[eIdx];
        const d = turf.distance(pt, turf.point([ep[1], ep[0]]), { units: "meters" });
        if (d <= maxDistM && (!best || d < best.distM)) {
          best = {
            layerId: s.id,
            label: s.label,
            poleIdx: eIdx,
            jenisJaringan: s.jenisJaringan,
            distM: d,
          };
        }
      }
    }
    return best;
  };

  const handleSnapClick = (
    lat: number,
    lng: number,
    which: "start" | "end",
    opts?: { garduTiang2?: boolean }
  ) => {
    if (which === "end" && !startPos) {
      alert("Wajib tentukan Titik Awal (Start) terlebih dahulu!");
      setMode("start");
      return;
    }
    const { pos, info } = snapToNearestPoint(lat, lng);
    if (info !== null) {
      if (info.isMidLine) {
        const hostLayer = savedLayers.find(l => l.id === info.layerId);
        if (hostLayer && hostLayer.poles.length >= 2) {
          const baseLine = hostLayer.line.length >= 2 ? hostLayer.line : hostLayer.poles;
          const indices = computeInsertIndicesForCoords(hostLayer.poles, baseLine, pos);
          setSisipModalReq({
            mode: "snap-point",
            hostLayerId: hostLayer.id,
            hostLabel: hostLayer.label,
            hostJenisJaringan: hostLayer.jenisJaringan,
            hostStatusJaringan: hostLayer.statusJaringan,
            coord: pos,
            insertIdx: indices.insertIdx,
            lineInsertIdx: indices.lineInsertIdx,
            initialConfig: getDefaultSisipConfig(hostLayer.jenisJaringan, jenisJaringan),
            branchJenisJaringan: jenisJaringan,
            snapWhich: which,
            snapRawLatLng: [lat, lng],
          });
          return;
        }
      }
      // Klik di tiang ke-2 Gardu Portal → titik pengambilan di Tiang 2 (koordinat tetap tiang induk)
      const snapInfo: SnapInfo = opts?.garduTiang2 && !info.standaloneBoxAppId ? { ...info, garduTiang2: true } : info;
      // Ada tiang ujung terdekat / Box APP terdekat — minta konfirmasi sebelum snap
      const confirmMsg = info.standaloneBoxAppId
        ? `Sambungkan langsung ke Box APP "${info.label}"?`
        : snapInfo.garduTiang2
        ? `Sambungkan ke Tiang 2 Gardu Portal pada "${info.label}"?`
        : `Sambungkan ke ujung jaringan "${info.label}"?`;
      const confirmed = window.confirm(confirmMsg);
      if (confirmed) {
        if (which === "start") { setStartPos(pos); setSnapStart(snapInfo); }
        else { setEndPos(pos); setSnapEnd(snapInfo); }
      } else {
        // User tolak — pakai koordinat klik asli tanpa snap
        if (which === "start") { setStartPos([lat, lng]); setSnapStart(null); }
        else { setEndPos([lat, lng]); setSnapEnd(null); }
      }
    } else {
      if (which === "start") { setStartPos(pos); setSnapStart(null); }
      else { setEndPos(pos); setSnapEnd(null); }
    }
  };

  const alignPoleToStandaloneBoxApp = (targetLayerId: number, targetPoleIdx: number, app: StandaloneBoxApp) => {
    const coord: [number, number] = [app.lat, app.lng];
    const lbl = app.config?.label || `Box APP ${app.config?.kva || "41.5"} kVA`;
    const isActiveLayerTarget =
      targetLayerId === ACTIVE_LAYER_ID || (activeEditLayerId !== null && targetLayerId === activeEditLayerId);

    commitHistory(`Sambungkan ke ${lbl}`);
    if (isActiveLayerTarget) {
      setIsEdited(true);
      const np = [...poles];
      if (np[targetPoleIdx]) np[targetPoleIdx] = coord;
      const nl = line.length >= 2 ? [...line] : [...np];
      if (targetPoleIdx === 0 && nl.length > 0) nl[0] = coord;
      else if (targetPoleIdx === np.length - 1 && nl.length > 0) nl[nl.length - 1] = coord;
      setPoles(np);
      setLine(nl);
    } else {
      setSavedLayers(prev =>
        prev.map(l => {
          if (l.id !== targetLayerId) return l;
          const np = [...l.poles];
          if (np[targetPoleIdx]) np[targetPoleIdx] = coord;
          const nl = l.line.length >= 2 ? [...l.line] : [...np];
          if (targetPoleIdx === 0 && nl.length > 0) nl[0] = coord;
          else if (targetPoleIdx === np.length - 1 && nl.length > 0) nl[nl.length - 1] = coord;
          return { ...l, poles: np, line: nl };
        })
      );
    }
    setConnectNotif(`✅ Tiang #${targetPoleIdx + 1} tersambung langsung ke Box APP "${lbl}"!`);
    setTimeout(() => setConnectNotif(null), 2600);
  };

  const handleDirectSnapEndpoint = (
    lat: number,
    lng: number,
    app?: StandaloneBoxApp,
    opts?: { garduTiang2?: boolean }
  ) => {
    if (mode !== "start" && mode !== "end") return;
    const which = mode;
    if (which === "end" && !startPos) {
      alert("Wajib tentukan Titik Awal (Start) terlebih dahulu!");
      setMode("start");
      return;
    }
    if (app) {
      const pos: [number, number] = [app.lat, app.lng];
      const info: SnapInfo = {
        layerId: -2,
        label: app.config?.label || `Box APP ${app.config?.kva || "41.5"} kVA`,
        poleIdx: -1,
        standaloneBoxAppId: app.id,
      };
      if (which === "start") { setStartPos(pos); setSnapStart(info); }
      else { setEndPos(pos); setSnapEnd(info); }
    } else {
      handleSnapClick(lat, lng, which, opts);
    }
    setMode(null);
  };

  // ─── Drag-to-connect map effect ───────────────────────────────────────────
  useEffect(() => {
    if (!dragSource) return;
    const map = mapRef.current;
    if (map) map.dragging.disable();

    const handleMouseMove = (e: MouseEvent) => {
      didDragRef.current = true; // Tandai bahwa user benar-benar melakukan drag
      if (!map) return;
      const rect = map.getContainer().getBoundingClientRect();
      const pt = L.point(e.clientX - rect.left, e.clientY - rect.top);
      const latlng = map.containerPointToLatLng(pt);
      setDragMousePos([latlng.lat, latlng.lng]);

      const snap = snapToNearestPoint(latlng.lat, latlng.lng);
      if (snap.info && snap.info.layerId !== undefined && snap.info.poleIdx !== undefined) {
        if (snap.info.layerId === dragSource.layerId && snap.info.poleIdx === dragSource.poleIdx) {
          setDragSnapTarget(null);
        } else {
          setDragSnapTarget({
            layerId: snap.info.layerId,
                label: snap.info.label,
            poleIdx: snap.info.poleIdx,
            pos: snap.pos,
            isFromActiveLayer: snap.info.layerId === ACTIVE_LAYER_ID
          });
        }
      } else {
        setDragSnapTarget(null);
      }
    };

    const handleMouseUp = () => {
      setDragSource(prevSrc => {
        setDragSnapTarget(prevTgt => {
          if (prevSrc && prevTgt) {
            if (prevTgt.layerId === -2) {
              const appMatch = standaloneBoxApps.find(
                (b) => haversineMeters(b.lat, b.lng, prevTgt.pos[0], prevTgt.pos[1]) <= 2.5
              );
              if (appMatch) alignPoleToStandaloneBoxApp(prevSrc.layerId, prevSrc.poleIdx, appMatch);
            } else {
              handleCreateJunction(prevTgt.layerId, prevTgt.poleIdx, prevSrc.layerId, prevSrc.poleIdx);
            }
          }
          return null;
        });
        return null;
      });
      setDragMousePos(null);
      if (map) map.dragging.enable();
      
      if (didDragRef.current) {
        setTimeout(() => { didDragRef.current = false; }, 50);
      }
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      if (map) map.dragging.enable();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragSource]);

  // ─── Pole editing ─────────────────────────────────────────────────────────
  const handlePoleDrag = (idx: number, newLatLng: [number, number], revertMarker?: () => void) => {
    const ptDragged = turf.point([newLatLng[1], newLatLng[0]]);
    let snapTarget: { layerId: number; label: string; poleIdx: number; coord: [number, number] } | null = null;

    for (const l of savedLayers) {
      for (let i = 0; i < l.poles.length; i++) {
        const p = l.poles[i];
        const dist = turf.distance(ptDragged, turf.point([p[1], p[0]]), { units: "meters" });
        if (dist < 5) {
          const alreadyConnected = junctions.some(j =>
            (j.hostLayerId === l.id && j.hostPoleIdx === i && j.branchLayerId === ACTIVE_LAYER_ID && j.branchPoleIdx === idx) ||
            (j.hostLayerId === ACTIVE_LAYER_ID && j.hostPoleIdx === idx && j.branchLayerId === l.id && j.branchPoleIdx === i)
          );
          if (!alreadyConnected) { snapTarget = { layerId: l.id, label: l.label, poleIdx: i, coord: p }; break; }
        }
      }
      if (snapTarget) break;
    }

    if (snapTarget && window.confirm(`Sambungkan ke ujung jaringan "${snapTarget.label}"?`)) {
      handleCreateJunction(snapTarget.layerId, snapTarget.poleIdx, ACTIVE_LAYER_ID, idx);
      return;
    }

    const boxSnap = !snapTarget && (idx === 0 || idx === poles.length - 1)
      ? standaloneBoxApps.find((app) => haversineMeters(newLatLng[0], newLatLng[1], app.lat, app.lng) <= 8)
      : undefined;
    if (
      boxSnap &&
      window.confirm(`Sambungkan ujung jaringan langsung ke Box APP "${boxSnap.config?.label || `${boxSnap.config?.kva || "41.5"} kVA`}"?`)
    ) {
      alignPoleToStandaloneBoxApp(ACTIVE_LAYER_ID, idx, boxSnap);
      return;
    }

    const activeId = activeEditLayerId ?? ACTIVE_LAYER_ID;
    const midSpan = findMidSpanTarget(newLatLng, activeId, 15);
    if (midSpan) {
      const alreadyConnected = junctions.some(
        j =>
          (j.hostLayerId === midSpan.layerId && j.branchLayerId === activeId && j.branchPoleIdx === idx) ||
          (j.branchLayerId === midSpan.layerId && j.hostLayerId === activeId && j.hostPoleIdx === idx)
      );
      if (!alreadyConnected) {
        setSisipModalReq({
          mode: "drag-to-span",
          hostLayerId: midSpan.layerId,
          hostLabel: midSpan.label,
          hostJenisJaringan: midSpan.jenisJaringan,
          hostStatusJaringan: midSpan.statusJaringan,
          coord: midSpan.coord,
          insertIdx: midSpan.insertIdx,
          lineInsertIdx: midSpan.lineInsertIdx,
          initialConfig: getDefaultSisipConfig(midSpan.jenisJaringan, jenisJaringan),
          branchLayerId: activeId,
          branchPoleIdx: idx,
          branchLabel: saveName.trim() || ACTIVE_LAYER_LABEL,
          branchJenisJaringan: jenisJaringan,
          originalCoord: poles[idx],
          droppedCoord: newLatLng,
          revertMarker,
        });
        return;
      }
    }

    commitHistory("Geser tiang"); setIsEdited(true);
    const np = [...poles]; np[idx] = newLatLng; setPoles(np); setLine(np);
  };

  const handleSavedPoleDragEnd = (
    layerId: number,
    poleIdx: number,
    originalCoord: [number, number],
    droppedCoord: [number, number],
    revertMarker: () => void
  ) => {
    let snapTarget: { layerId: number; poleIdx: number; coord: [number, number] } | null = null;
    const ptCurrent = turf.point([droppedCoord[1], droppedCoord[0]]);

    for (const l of savedLayers) {
      if (l.id === layerId) continue;
      for (let i = 0; i < l.poles.length; i++) {
        const p = l.poles[i];
        const dist = turf.distance(ptCurrent, turf.point([p[1], p[0]]), { units: "meters" });
        if (dist < 5) {
          const isAlreadyConnected = junctions.some(
            j =>
              (j.hostLayerId === l.id && j.hostPoleIdx === i && j.branchLayerId === layerId && j.branchPoleIdx === poleIdx) ||
              (j.hostLayerId === layerId && j.hostPoleIdx === poleIdx && j.branchLayerId === l.id && j.branchPoleIdx === i)
          );
          if (!isAlreadyConnected) {
            snapTarget = { layerId: l.id, poleIdx: i, coord: p };
            break;
          }
        }
      }
      if (snapTarget) break;
    }

    if (snapTarget && window.confirm("Apakah Anda ingin sambung jaringan ini?")) {
      handleCreateJunction(snapTarget.layerId, snapTarget.poleIdx, layerId, poleIdx);
      handleUpdateSavedPole(layerId, poleIdx, snapTarget.coord);
      return;
    }

    const draggedLayer = savedLayers.find(l => l.id === layerId);
    const boxSnap =
      draggedLayer && (poleIdx === 0 || poleIdx === draggedLayer.poles.length - 1)
        ? standaloneBoxApps.find((app) => haversineMeters(droppedCoord[0], droppedCoord[1], app.lat, app.lng) <= 8)
        : undefined;
    if (
      boxSnap &&
      window.confirm(`Sambungkan ujung jaringan langsung ke Box APP "${boxSnap.config?.label || `${boxSnap.config?.kva || "41.5"} kVA`}"?`)
    ) {
      alignPoleToStandaloneBoxApp(layerId, poleIdx, boxSnap);
      return;
    }
    const midSpan = findMidSpanTarget(droppedCoord, layerId, 15);
    if (midSpan && draggedLayer) {
      const alreadyConnected = junctions.some(
        j =>
          (j.hostLayerId === midSpan.layerId && j.branchLayerId === layerId && j.branchPoleIdx === poleIdx) ||
          (j.branchLayerId === midSpan.layerId && j.hostLayerId === layerId && j.hostPoleIdx === poleIdx)
      );
      if (!alreadyConnected) {
        setSisipModalReq({
          mode: "drag-to-span",
          hostLayerId: midSpan.layerId,
          hostLabel: midSpan.label,
          hostJenisJaringan: midSpan.jenisJaringan,
          hostStatusJaringan: midSpan.statusJaringan,
          coord: midSpan.coord,
          insertIdx: midSpan.insertIdx,
          lineInsertIdx: midSpan.lineInsertIdx,
          initialConfig: getDefaultSisipConfig(midSpan.jenisJaringan, draggedLayer.jenisJaringan),
          branchLayerId: layerId,
          branchPoleIdx: poleIdx,
          branchLabel: draggedLayer.label,
          branchJenisJaringan: draggedLayer.jenisJaringan,
          originalCoord,
          droppedCoord,
          revertMarker,
        });
        return;
      }
    }

    handleUpdateSavedPole(layerId, poleIdx, droppedCoord);
  };

  const handleDeletePole = (idx: number) => {
    if (activeEditLayerId !== null && poles.length <= 2) {
      alert("Minimal 2 tiang dalam satu jaringan!");
      return;
    }
    commitHistory(`Hapus tiang #${idx + 1}`); setIsEdited(true);
    const np = [...poles]; np.splice(idx, 1); setPoles(np); setLine(np);
    setGardus(prev => shiftRecordAfterDelete(prev, idx));
    setBoxApps(prev => shiftRecordAfterDelete(prev, idx));
    setSchoors(prev => shiftRecordAfterDelete(prev, idx));
    setKonstruksiOverrides(prev => shiftRecordAfterDelete(prev, idx));
    setSisipPoles(prev => shiftRecordAfterDelete(prev, idx));
    const activeTargetId = activeEditLayerId ?? ACTIVE_LAYER_ID;
    setJunctions(prevJ => adjustJunctionsAfterPoleDelete(prevJ, activeTargetId, idx));
  };

  const handleDeleteSavedPole = (layerId: number, poleIdx: number) => {
    const targetLayer = savedLayers.find(l => l.id === layerId);
    if (!targetLayer) return;
    if (targetLayer.poles.length <= 2) {
      alert("Minimal 2 tiang dalam satu jaringan!");
      return;
    }
    commitHistory(`Hapus tiang #${poleIdx + 1} pada "${targetLayer.label}"`);
    setSavedLayers(prev =>
      prev.map(l => {
        if (l.id !== layerId) return l;
        const np = [...l.poles];
        np.splice(poleIdx, 1);
        return {
          ...l,
          poles: np,
          line: np,
          gardus: shiftRecordAfterDelete(l.gardus, poleIdx),
          boxApps: shiftRecordAfterDelete(l.boxApps, poleIdx),
          schoors: shiftRecordAfterDelete(l.schoors, poleIdx),
          konstruksiOverrides: shiftRecordAfterDelete(l.konstruksiOverrides, poleIdx),
          sisipPoles: shiftRecordAfterDelete(l.sisipPoles, poleIdx),
        };
      })
    );
    setJunctions(prevJ => adjustJunctionsAfterPoleDelete(prevJ, layerId, poleIdx));
  };

  const handleEditSisipPole = (layerId: number, poleIdx: number) => {
    const targetLayer = savedLayers.find(l => l.id === layerId);
    if (!targetLayer) return;
    const cfg = targetLayer.sisipPoles?.[poleIdx] ?? getDefaultSisipConfig(targetLayer.jenisJaringan);
    const pos = targetLayer.poles[poleIdx];
    if (!pos) return;
    setSisipModalReq({
      mode: "edit-sisip",
      hostLayerId: targetLayer.id,
      hostLabel: targetLayer.label,
      hostJenisJaringan: targetLayer.jenisJaringan,
      hostStatusJaringan: targetLayer.statusJaringan,
      coord: pos,
      insertIdx: poleIdx,
      lineInsertIdx: poleIdx,
      initialConfig: cfg,
      editPoleIdx: poleIdx,
    });
  };
  const handleSavedPoleEdit = (layerId: number, poleIdx: number, mode: string) => {
    if (mode === "konstruksi") {
      setSelectedKonstruksiSaved({ layerId, poleIdx });
      return;
    }
    if (!highlightedLayerIds.has(layerId)) return;
    const targetLayer = savedLayers.find(l => l.id === layerId);
    if (!targetLayer) return;
    if (mode === "delete" && targetLayer.poles.length <= 2) {
      alert("Minimal 2 tiang dalam satu jaringan!");
      return;
    }
    const modeLabel: Record<string, string> = { delete: "Hapus tiang tersimpan", gardu: "Edit gardu tersimpan", schoor: "Edit schoor tersimpan" };
    commitHistory(modeLabel[mode] ?? "Edit tiang tersimpan");
    setSavedLayers(prev => prev.map(l => {
      if (l.id !== layerId) return l;
      let newL = { ...l };
      if (mode === "delete") {
        if (l.poles.length <= 2) return l;
        const np = [...l.poles]; np.splice(poleIdx, 1);
        newL = {
          ...l,
          poles: np,
          line: np,
          gardus: shiftRecordAfterDelete(l.gardus, poleIdx),
          boxApps: shiftRecordAfterDelete(l.boxApps, poleIdx),
          schoors: shiftRecordAfterDelete(l.schoors, poleIdx),
          konstruksiOverrides: shiftRecordAfterDelete(l.konstruksiOverrides, poleIdx),
          sisipPoles: shiftRecordAfterDelete(l.sisipPoles, poleIdx),
        };
      } else if (mode === "gardu") {
        const current = l.gardus[poleIdx];
        if (current && current.jenis === paletteGarduJenis && current.trafo === paletteGarduTrafo && (current.status || "Baru") === paletteGarduStatus) {
          const ng = { ...l.gardus }; delete ng[poleIdx]; newL.gardus = ng;
        } else {
          newL.gardus = {
            ...l.gardus,
            [poleIdx]: {
              jenis: paletteGarduJenis,
              status: paletteGarduStatus,
              ...(paletteGarduNama.trim() ? { namaGardu: paletteGarduNama.trim() } : {}),
              trafo: paletteGarduTrafo,
              orientasi: paletteGarduOrientasi || "Horizontal",
            },
          };
        }
      } else if (mode === "schoor") {
        const current = l.schoors[poleIdx];
        if (current && current.jenis === paletteSchoorJenis) {
          const ns = { ...l.schoors }; delete ns[poleIdx]; newL.schoors = ns;
        } else {
          newL.schoors = { ...l.schoors, [poleIdx]: { jenis: paletteSchoorJenis, rotation: undefined } };
        }
      }
      return newL;
    }));
    if (mode === "delete") {
      setJunctions(prevJ => adjustJunctionsAfterPoleDelete(prevJ, layerId, poleIdx));
    }
  };

  const handleMapClickForInsert = (latlng: { lat: number; lng: number }) => {
    const midSpan = findMidSpanTarget([latlng.lat, latlng.lng], null, 20);
    if (!midSpan) return;

    const nearbyBranchCandidate = findNearbyBranchCandidate(midSpan.coord, midSpan.layerId, 15);
    setSisipModalReq({
      mode: "click-insert",
      hostLayerId: midSpan.layerId,
      hostLabel: midSpan.label,
      hostJenisJaringan: midSpan.jenisJaringan,
      hostStatusJaringan: midSpan.statusJaringan,
      coord: midSpan.coord,
      insertIdx: midSpan.insertIdx,
      lineInsertIdx: midSpan.lineInsertIdx,
      initialConfig: getDefaultSisipConfig(
        midSpan.jenisJaringan,
        nearbyBranchCandidate?.jenisJaringan
      ),
      nearbyBranchCandidate,
    });
  };

  const handleConfirmSisip = (config: SisipPoleConfig, connectNearbyBranch?: boolean) => {
    if (!sisipModalReq) return;
    const req = sisipModalReq;

    if (req.mode === "snap-point" && req.snapWhich) {
      const snapVal: SnapInfo = {
        layerId: req.hostLayerId,
        label: req.hostLabel,
        isMidLine: true,
        sisipConfig: config,
      };
      if (req.snapWhich === "start") {
        setStartPos(req.coord);
        setSnapStart(snapVal);
      } else {
        setEndPos(req.coord);
        setSnapEnd(snapVal);
      }
      setSisipModalReq(null);
      return;
    }

    const activeId = activeEditLayerId ?? ACTIVE_LAYER_ID;

    if (req.mode === "edit-sisip" && req.editPoleIdx !== undefined) {
      commitHistory(`Edit spesifikasi tiang sisipan #${req.editPoleIdx + 1}`);
      if (req.hostLayerId === activeId) {
        setSisipPoles(prev => ({ ...prev, [req.editPoleIdx!]: config }));
      } else {
        setSavedLayers(prev =>
          prev.map(l =>
            l.id !== req.hostLayerId
              ? l
              : { ...l, sisipPoles: { ...(l.sisipPoles ?? {}), [req.editPoleIdx!]: config } }
          )
        );
      }
      setSisipModalReq(null);
      return;
    }

    commitHistory(
      req.mode === "drag-to-span"
        ? `Sisip tiang di "${req.hostLabel}" & sambungkan cabang`
        : `Sisip tiang di "${req.hostLabel}"`
    );

    const attachBranch =
      req.mode === "drag-to-span" &&
      req.branchLayerId !== undefined &&
      req.branchPoleIdx !== undefined
        ? { layerId: req.branchLayerId, poleIdx: req.branchPoleIdx }
        : req.mode === "click-insert" && connectNearbyBranch && req.nearbyBranchCandidate
        ? {
            layerId: req.nearbyBranchCandidate.layerId,
            poleIdx: req.nearbyBranchCandidate.poleIdx,
          }
        : null;

    const extraMoveByLayer = new Map<number, number[]>();
    if (attachBranch) {
      extraMoveByLayer.set(attachBranch.layerId, [attachBranch.poleIdx]);
      const queue = [{ layerId: attachBranch.layerId, poleIdx: attachBranch.poleIdx }];
      const visited = new Set<string>([`${attachBranch.layerId}-${attachBranch.poleIdx}`]);
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const j of junctions) {
          if (j.hostLayerId === cur.layerId && j.hostPoleIdx === cur.poleIdx) {
            const bk = `${j.branchLayerId}-${j.branchPoleIdx}`;
            if (!visited.has(bk)) {
              visited.add(bk);
              const arr = extraMoveByLayer.get(j.branchLayerId) ?? [];
              arr.push(j.branchPoleIdx);
              extraMoveByLayer.set(j.branchLayerId, arr);
              queue.push({ layerId: j.branchLayerId, poleIdx: j.branchPoleIdx });
            }
          }
        }
      }
    }

    if (req.hostLayerId === activeId && poles.length >= 2) {
      setIsEdited(true);
      const np = [...poles];
      np.splice(req.insertIdx, 0, [req.coord[0], req.coord[1]]);
      const baseLine = line.length >= 2 ? line : poles;
      const nl = [...baseLine];
      nl.splice(req.lineInsertIdx, 0, [req.coord[0], req.coord[1]]);
      setPoles(np);
      setLine(nl);
      setGardus(prev => shiftRecordAfterInsert(prev, req.insertIdx));
      setSchoors(prev => shiftRecordAfterInsert(prev, req.insertIdx));
      setKonstruksiOverrides(prev => shiftRecordAfterInsert(prev, req.insertIdx));
      setSisipPoles(prev => ({
        ...shiftRecordAfterInsert(prev, req.insertIdx),
        [req.insertIdx]: config,
      }));
    } else {
      setSavedLayers(prev =>
        prev.map(l => {
          let updated =
            l.id === req.hostLayerId
              ? insertPoleIntoNetworkLayer(l, req.coord, req.insertIdx, req.lineInsertIdx, config)
              : l;
          const moveIdxs = extraMoveByLayer.get(updated.id);
          if (moveIdxs && moveIdxs.length > 0) {
            const np = [...updated.poles];
            for (const mIdx of moveIdxs) {
              if (mIdx >= 0 && mIdx < np.length) np[mIdx] = [req.coord[0], req.coord[1]];
            }
            updated = { ...updated, poles: np, line: np };
          }
          return updated;
        })
      );
    }

    const activeMoveIdxs = extraMoveByLayer.get(activeId);
    if (activeMoveIdxs && activeMoveIdxs.length > 0 && poles.length > 0) {
      setIsEdited(true);
      const np = [...poles];
      for (const mIdx of activeMoveIdxs) {
        if (mIdx >= 0 && mIdx < np.length) np[mIdx] = [req.coord[0], req.coord[1]];
      }
      setPoles(np);
      setLine(np);
    }

    setJunctions(prevJ => {
      let next = adjustJunctionsAfterPoleInsert(prevJ, req.hostLayerId, req.insertIdx);
      if (attachBranch) {
        const effBranchLayerId =
          attachBranch.layerId === activeId ? ACTIVE_LAYER_ID : attachBranch.layerId;
        const effHostLayerId = req.hostLayerId === activeId ? ACTIVE_LAYER_ID : req.hostLayerId;
        next = next.filter(
          j => !(j.branchLayerId === effBranchLayerId && j.branchPoleIdx === attachBranch.poleIdx)
        );
        next.push({
          id: Date.now(),
          hostLayerId: effHostLayerId,
          hostPoleIdx: req.insertIdx,
          branchLayerId: effBranchLayerId,
          branchPoleIdx: attachBranch.poleIdx,
          hostCoord: [req.coord[0], req.coord[1]],
        });
      }
      return next;
    });

    if (attachBranch) {
      setConnectNotif("✅ Tiang Disisipkan & Jaringan Tersambung!");
      setTimeout(() => setConnectNotif(null), 2500);
    } else {
      setConnectNotif("✅ Tiang Sisipan Ditambahkan!");
      setTimeout(() => setConnectNotif(null), 2500);
    }

    setSisipModalReq(null);
  };

  const handleMoveOnlyFromSisip = () => {
    if (!sisipModalReq) return;
    const req = sisipModalReq;
    if (req.mode === "snap-point" && req.snapWhich && req.snapRawLatLng) {
      if (req.snapWhich === "start") {
        setStartPos(req.snapRawLatLng);
        setSnapStart(null);
      } else {
        setEndPos(req.snapRawLatLng);
        setSnapEnd(null);
      }
      setSisipModalReq(null);
      return;
    }

    if (
      req.mode === "drag-to-span" &&
      req.droppedCoord &&
      req.branchLayerId !== undefined &&
      req.branchPoleIdx !== undefined
    ) {
      const activeId = activeEditLayerId ?? ACTIVE_LAYER_ID;
      if (req.branchLayerId === activeId) {
        commitHistory("Geser tiang");
        setIsEdited(true);
        const np = [...poles];
        np[req.branchPoleIdx] = req.droppedCoord;
        setPoles(np);
        setLine(np);
      } else {
        commitHistory("Geser tiang tersimpan");
        handleUpdateSavedPole(req.branchLayerId, req.branchPoleIdx, req.droppedCoord);
      }
    }
    setSisipModalReq(null);
  };

  const handleCancelSisip = () => {
    sisipModalReq?.revertMarker?.();
    setSisipModalReq(null);
  };

  // ─── Generate & clear ─────────────────────────────────────────────────────
  const handleGenerate = async () => {
    if (!startPos) {
      alert("Wajib tentukan Titik Awal (Start) terlebih dahulu di peta!\nTitik awal akan ditandai sebagai 'Titik Pengambilan' di skematik.");
      setMode("start");
      return;
    }
    if (!endPos) {
      alert("Pilih Titik Akhir terlebih dahulu di peta!");
      setMode("end");
      return;
    }
    if (haversineMeters(startPos[0], startPos[1], endPos[0], endPos[1]) < 1) {
      alert("Titik awal dan titik akhir terlalu dekat (< 1 meter). Geser salah satu titik terlebih dahulu.");
      return;
    }
    setIsLoading(true); setEditMode(null); setIsEdited(false); setGardus({}); setSchoors({});
    try {
      if (routingMode === "lurus") {
        setRawRoute(turf.lineString([[startPos[1], startPos[0]], [endPos[1], endPos[0]]]));
        setFlyTarget(startPos);
      } else {
        const res = await fetch(`/api/route?start=${startPos[1]},${startPos[0]}&end=${endPos[1]},${endPos[0]}`);
        const data = res.ok ? await res.json() : null;
        const rawCoords = cleanLineCoordsLngLat(data?.features?.[0]?.geometry?.coordinates || []);
        if (rawCoords.length >= 2) {
          setRawRoute(turf.lineString(rawCoords));
          if (data?.fallbackDirect) {
            setConnectNotif("⚠️ Rute jalan tidak ditemukan di titik ini — dibuat garis lurus (bisa disesuaikan).");
            setTimeout(() => setConnectNotif(null), 4000);
          }
        } else {
          // Fallback aman jika OSRM mengembalikan koordinat kosong
          setRawRoute(turf.lineString([[startPos[1], startPos[0]], [endPos[1], endPos[0]]]));
          setConnectNotif("⚠️ Rute jalan gagal dimuat — dibuat jalur lurus otomatis.");
          setTimeout(() => setConnectNotif(null), 4000);
        }
        setFlyTarget(startPos);
      }
    } catch (e) {
      console.error("ERROR SAAT FETCH RUTE:", e);
      setRawRoute(turf.lineString([[startPos[1], startPos[0]], [endPos[1], endPos[0]]]));
      setConnectNotif("⚠️ Koneksi rute jalan bermasalah — dibuat jalur lurus otomatis.");
      setTimeout(() => setConnectNotif(null), 4000);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClear = () => {
    if (savedLayers.length > 0 && !window.confirm(`Reset semua? ${savedLayers.length} layer jaringan akan dihapus.`)) return;
    setHistory([]); setRedoStack([]); setStartPos(null); setEndPos(null); setPoles([]); setLine([]);
    setRawRoute(null); setIsEdited(false); setGardus({}); setBoxApps({}); setSchoors({});
    setMode(null); setEditMode(null); setAutoSchoor(false); setRoutingMode("jalan");
    setSavedLayers([]); setLayerCounter(1); setActiveEditLayerId(null); setSavedGarduTarget(null);
    setSnapStart(null); setSnapEnd(null);
    setJunctions([]); setConnections([]);
    setSisipPoles({}); setSisipModalReq(null);
    setMapNotes([]); setNoteModalDraft(null);
    setMapAnnotations([]); setAnnotTool(null); setAnnotDraft([]); setSelectedAnnotId(null);
    setStandaloneBoxApps([]); setBoxAppModalReq(null);
  };

  // ─── Hapus layer + bersihkan junction & underbuild terkait ────────────────
  const handleDeleteLayer = (id: number) => {
    const layerLabel = savedLayers.find(l => l.id === id)?.label ?? "layer";
    commitHistory(`Hapus layer "${layerLabel}"`);
    setSavedLayers(prev => prev.filter(l => l.id !== id && l.underbuildHost?.hostLayerId !== id));
    setJunctions(prev => prev.filter(j => j.hostLayerId !== id && j.branchLayerId !== id));
  };

  // Hapus seluruh kesatuan jaringan terhubung junction dalam satu aksi undo
  const handleDeleteGroup = useCallback((groupLayerIds: number[], groupName: string) => {
    const idSet = new Set(groupLayerIds);
    commitHistory(`Hapus kesatuan jaringan "${groupName}"`);
    setSavedLayers(prev => prev.filter(l => !idSet.has(l.id)));
    setJunctions(prev => prev.filter(j => !idSet.has(j.hostLayerId) && !idSet.has(j.branchLayerId)));
  }, []);

  // Hitung group layers + fallback
  // (Helper pure applyMidLineJunction berada di modul atas)

  // ─── Update pole position pada layer tersimpan + propagasi junction ────────
  // Saat host pole digeser → branch poles di layer lain ikut berpindah.
  // Saat branch pole digeser → junction dihapus (user sengaja memisahkan).
  const handleUpdateSavedPole = useCallback((layerId: number, poleIdx: number, newLatLng: [number, number]) => {
    const affectedBranches: { layerId: number; poleIdx: number }[] = [];
    const queue: { layerId: number; poleIdx: number }[] = [{ layerId, poleIdx }];
    const visited = new Set<string>([`${layerId}-${poleIdx}`]);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const j of junctions) {
        if (j.hostLayerId === cur.layerId && j.hostPoleIdx === cur.poleIdx) {
          const bk = `${j.branchLayerId}-${j.branchPoleIdx}`;
          if (!visited.has(bk)) {
            visited.add(bk);
            const node = { layerId: j.branchLayerId, poleIdx: j.branchPoleIdx };
            affectedBranches.push(node);
            queue.push(node);
          }
        }
      }
    }

    const updatesByLayer = new Map<number, number[]>();
    updatesByLayer.set(layerId, [poleIdx]);
    for (const b of affectedBranches) {
      const arr = updatesByLayer.get(b.layerId) ?? [];
      arr.push(b.poleIdx);
      updatesByLayer.set(b.layerId, arr);
    }

    setSavedLayers(prev => prev.map(l => {
      const idxs = updatesByLayer.get(l.id);
      if (idxs && idxs.length > 0) {
        const np = [...l.poles];
        for (const i of idxs) {
          if (i >= 0 && i < np.length) np[i] = [newLatLng[0], newLatLng[1]];
        }
        return { ...l, poles: np, line: np };
      }
      if (l.underbuildHost && l.underbuildHost.hostLayerId === layerId) {
        const { startPoleIdx, endPoleIdx } = l.underbuildHost;
        const step = endPoleIdx >= startPoleIdx ? 1 : -1;
        const lo = Math.min(startPoleIdx, endPoleIdx);
        const hi = Math.max(startPoleIdx, endPoleIdx);
        if (poleIdx >= lo && poleIdx <= hi) {
          const ubIdx = (poleIdx - startPoleIdx) * step;
          if (ubIdx >= 0 && ubIdx < l.poles.length) {
            const np = [...l.poles];
            np[ubIdx] = [newLatLng[0], newLatLng[1]];
            return { ...l, poles: np, line: np };
          }
        }
      }
      return l;
    }));

    setJunctions(prev => prev.map(j => {
      if (visited.has(`${j.hostLayerId}-${j.hostPoleIdx}`)) {
        return { ...j, hostCoord: [newLatLng[0], newLatLng[1]] };
      }
      return j;
    }));
  }, [junctions]);

  // ─── Rename layer tersimpan ───────────────────────────────────────────────
  const handleRenameLayer = useCallback((id: number, newLabel: string) => {
    setSavedLayers(prev => prev.map(l => l.id !== id ? l : { ...l, label: newLabel }));
  }, []);

  // ─── Rename grup jaringan ─────────────────────────────────────────────────
  const handleRenameGroup = useCallback((groupKey: string, newName: string) => {
    setGroupNames(prev => ({ ...prev, [groupKey]: newName }));
  }, []);

  // ─── Ganti material tiang massal (Beton <-> Besi/Baja) tanpa gambar ulang ─
  const handleBulkChangeMaterial = (
    nextMaterial: "Beton" | "Baja",
    options?: { layerIds?: number[]; includeSisip?: boolean }
  ) => {
    const scopeIds = options?.layerIds ? new Set(options.layerIds) : null;
    const includeSisip = options?.includeSisip !== false;
    const isUnderground = (jenis: string) => jenis === "SKTM" || jenis === "SKTR";
    const isExistingStatus = (status: string) => (status || "").toLowerCase().includes("exist");

    const eligibleSavedCount = savedLayers.filter(
      l =>
        (!scopeIds || scopeIds.has(l.id)) &&
        !isUnderground(l.jenisJaringan) &&
        !isExistingStatus(l.statusJaringan)
    ).length;
    const eligibleDraft =
      poles.length > 0 &&
      (!scopeIds || scopeIds.has(activeTargetLayerId)) &&
      !isUnderground(jenisJaringan) &&
      !isExistingStatus(statusJaringan);

    let eligibleSisipCount = 0;
    if (includeSisip) {
      for (const l of savedLayers) {
        if (scopeIds && !scopeIds.has(l.id)) continue;
        eligibleSisipCount += Object.keys(l.sisipPoles ?? {}).length;
      }
      if (!scopeIds || scopeIds.has(activeTargetLayerId)) {
        eligibleSisipCount += Object.keys(sisipPoles).length;
      }
    }

    if (eligibleSavedCount === 0 && !eligibleDraft && eligibleSisipCount === 0) {
      alert("Tidak ada layer tiang non-Existing yang dapat diubah pada cakupan ini.");
      return;
    }

    const matLabel = nextMaterial === "Baja" ? "Tiang Besi / Baja" : "Tiang Beton";
    const confirmed = window.confirm(
      `Ubah material menjadi ${matLabel} untuk ${eligibleSavedCount + (eligibleDraft ? 1 : 0)} layer baru` +
        `${eligibleSisipCount > 0 ? ` dan ${eligibleSisipCount} tiang sisipan` : ""}?\n\n` +
        `Layer Existing tidak ikut berubah, dan aksi ini bisa dibatalkan lewat Undo.`
    );
    if (!confirmed) return;

    commitHistory(`Ubah material massal ke ${matLabel}`);

    if (!scopeIds || scopeIds.has(activeTargetLayerId)) {
      if (eligibleDraft) {
        const combo = handleTiangMaterialChange(nextMaterial, tinggiTiang, kekuatanTiang);
        setMaterialTiang(combo.material);
        setTinggiTiang(combo.tinggi);
        setKekuatanTiang(combo.kekuatan);
      }
      if (includeSisip && Object.keys(sisipPoles).length > 0) {
        const nextDraftSisip: Record<number, SisipPoleConfig> = {};
        for (const [k, cfg] of Object.entries(sisipPoles)) {
          const c = handleTiangMaterialChange(nextMaterial, cfg.tinggi, cfg.kekuatan);
          nextDraftSisip[Number(k)] = {
            ...cfg,
            material: c.material,
            tinggi: c.tinggi,
            kekuatan: c.kekuatan,
          };
        }
        setSisipPoles(nextDraftSisip);
      }
    }

    setSavedLayers(prev =>
      prev.map(l => {
        if (scopeIds && !scopeIds.has(l.id)) return l;
        if (isUnderground(l.jenisJaringan)) return l;

        let nextSisip = l.sisipPoles;
        if (includeSisip && l.sisipPoles && Object.keys(l.sisipPoles).length > 0) {
          nextSisip = {};
          for (const [k, cfg] of Object.entries(l.sisipPoles)) {
            const c = handleTiangMaterialChange(nextMaterial, cfg.tinggi, cfg.kekuatan);
            nextSisip[Number(k)] = {
              ...cfg,
              material: c.material,
              tinggi: c.tinggi,
              kekuatan: c.kekuatan,
            };
          }
        }

        if (isExistingStatus(l.statusJaringan)) {
          return nextSisip !== l.sisipPoles ? { ...l, sisipPoles: nextSisip } : l;
        }

        const curDaN = l.kekuatanTiang ?? 200;
        const combo = handleTiangMaterialChange(nextMaterial, l.tinggiTiang, curDaN);
        return {
          ...l,
          materialTiang: combo.material,
          tinggiTiang: combo.tinggi,
          kekuatanTiang: combo.kekuatan,
          ...(nextSisip ? { sisipPoles: nextSisip } : {}),
        };
      })
    );

    setConnectNotif(`✅ Semua tiang baru diubah ke ${matLabel}!`);
    setTimeout(() => setConnectNotif(null), 3000);
  };

  // ─── Layer management ─────────────────────────────────────────────────────
  const buildCommittedDraftSnapshot = (): {
    nextLayers: NetworkLayer[];
    nextJunctions: JunctionInfo[];
    savedId: number;
    savedLabel: string;
    lastPole: [number, number];
  } => {
    const defaultLabel = `${jenisJaringan} ${statusJaringan} #${layerCounter}`;
    let label = saveName.trim() || defaultLabel;
    const existingLabels = savedLayers.filter(l => l.id !== (activeEditLayerId ?? -9999)).map(l => l.label);
    if (existingLabels.includes(label)) {
      let i = 2;
      while (existingLabels.includes(`${label} (${i})`)) i++;
      label = `${label} (${i})`;
    }
    const id = activeEditLayerId !== null ? activeEditLayerId : Date.now();
    const draftLayer: NetworkLayer = {
      id, label, poles: [...poles], line: line.length >= 2 ? [...line] : [...poles],
      jenisJaringan, statusJaringan, offsetSide, jarakGawang, tinggiTiang, materialTiang,
      kekuatanTiang, posisiTiang, konduktorJenis, kabelTipe,
      rabCategory: (rabCategory === "AUTO" ? undefined : rabCategory) as any,
      kondukturUkuran,
      kondukturUkuranTr: isDualSutmSkutr(jenisJaringan) ? kondukturUkuranTr : undefined,
      gardus: { ...gardus },
      boxApps: Object.keys(boxApps).length > 0 ? { ...boxApps } : undefined,
      schoors: { ...effectiveSchoors },
      konstruksiOverrides: { ...konstruksiOverrides },
      sisipPoles: { ...sisipPoles },
      autoSchoor, autoSchoorThreshold,
    };
    // Titik sambung Tiang 2 Gardu Portal: dari snap saat menggambar, atau pilihan lama saat edit layer
    {
      const prevT2 = savedLayers.find(l => l.id === id)?.garduTiang2;
      const t2Start = snapStart ? Boolean(snapStart.garduTiang2) : Boolean(prevT2?.start);
      const t2End = snapEnd ? Boolean(snapEnd.garduTiang2) : Boolean(prevT2?.end);
      if (t2Start || t2End) draftLayer.garduTiang2 = { start: t2Start || undefined, end: t2End || undefined };
    }

    let nextLayers = [...savedLayers.filter(l => l.id !== id), draftLayer];
    let nextJunctions: JunctionInfo[] = junctions.map(j => {
      if (j.branchLayerId === ACTIVE_LAYER_ID) return { ...j, branchLayerId: id };
      if (j.hostLayerId === ACTIVE_LAYER_ID) return { ...j, hostLayerId: id };
      return j;
    });

    let jSeq = Date.now() + 10;

    const alignEndpoint = (targetId: number, branchPoleIdx: number, coord: [number, number]) => {
      nextLayers = nextLayers.map(l => {
        if (l.id !== targetId) return l;
        const np = [...l.poles];
        np[branchPoleIdx] = [coord[0], coord[1]];
        const nl = l.line.length >= 2 ? [...l.line] : [...np];
        if (branchPoleIdx === 0) nl[0] = [coord[0], coord[1]];
        else if (branchPoleIdx === np.length - 1) nl[nl.length - 1] = [coord[0], coord[1]];
        return { ...l, poles: np, line: nl };
      });
    };

    // Auto-junction: snap titik awal (branch pole idx 0)
    if (snapStart && !snapStart.isMidLine && !snapStart.standaloneBoxAppId && snapStart.poleIdx !== undefined && snapStart.poleIdx >= 0) {
      const hostLayer = nextLayers.find(l => l.id === snapStart.layerId);
      if (hostLayer && hostLayer.poles[snapStart.poleIdx]) {
        const hc = hostLayer.poles[snapStart.poleIdx] as [number, number];
        alignEndpoint(id, 0, hc);
        nextJunctions = [
          ...nextJunctions.filter(j => !(j.branchLayerId === id && j.branchPoleIdx === 0)),
          {
            id: jSeq++, hostLayerId: snapStart.layerId, hostPoleIdx: snapStart.poleIdx,
            branchLayerId: id, branchPoleIdx: 0, hostCoord: [hc[0], hc[1]],
          },
        ];
      }
    } else if (snapStart?.isMidLine && startPos) {
      alignEndpoint(id, 0, startPos);
      const res = applyMidLineJunction(nextLayers, nextJunctions, snapStart, id, 0, startPos, jSeq++);
      nextLayers = res.nextLayers;
      nextJunctions = res.nextJunctions;
    }

    // Auto-junction: snap titik akhir (branch pole idx = last)
    const endIdx = poles.length - 1;
    if (snapEnd && !snapEnd.isMidLine && !snapEnd.standaloneBoxAppId && snapEnd.poleIdx !== undefined && snapEnd.poleIdx >= 0) {
      const hostLayer = nextLayers.find(l => l.id === snapEnd.layerId);
      if (hostLayer && hostLayer.poles[snapEnd.poleIdx]) {
        const hc = hostLayer.poles[snapEnd.poleIdx] as [number, number];
        alignEndpoint(id, endIdx, hc);
        nextJunctions = [
          ...nextJunctions.filter(j => !(j.branchLayerId === id && j.branchPoleIdx === endIdx)),
          {
            id: jSeq++, hostLayerId: snapEnd.layerId, hostPoleIdx: snapEnd.poleIdx,
            branchLayerId: id, branchPoleIdx: endIdx, hostCoord: [hc[0], hc[1]],
          },
        ];
      }
    } else if (snapEnd?.isMidLine && endPos) {
      alignEndpoint(id, endIdx, endPos);
      const res = applyMidLineJunction(nextLayers, nextJunctions, snapEnd, id, endIdx, endPos, jSeq++);
      nextLayers = res.nextLayers;
      nextJunctions = res.nextJunctions;
    }

    // "SUTM 2 Sirkit (TM + TM)": simpan sebagai SUTM + Underbuild SUTM di sepanjang jalur (tiang tidak dobel)
    if (jenisJaringan === SUTM_DOUBLE_CIRCUIT) {
      const hostSaved = nextLayers.find(l => l.id === id);
      if (hostSaved && hostSaved.poles.length >= 2) {
        const hostTm: NetworkLayer = { ...hostSaved, jenisJaringan: "SUTM" };
        nextLayers = nextLayers.map(l => (l.id === id ? hostTm : l));
        const hasTmOverlay = nextLayers.some(
          l => l.underbuildHost?.hostLayerId === id && l.jenisJaringan === "SUTM"
        );
        if (!hasTmOverlay) {
          const ubId = Math.max(id + 1, ...nextLayers.map(l => l.id + 1));
          nextLayers = [
            ...nextLayers,
            buildUnderbuildLayer({
              id: ubId,
              hostLayer: hostTm,
              startPoleIdx: 0,
              endPoleIdx: hostTm.poles.length - 1,
              jenisJaringan: "SUTM",
              statusJaringan: statusJaringan === "Existing" ? "Existing" : "Perluasan",
              kondukturJenis: konduktorJenis,
              kondukturUkuran,
              kabelTipe,
              circuits: 1,
              offsetSide: 4,
              label: `${label} · Sirkit 2 (TM)`,
            }),
          ];
        }
      }
    }

    nextJunctions = sanitizeJunctions(nextLayers, nextJunctions);
    const finalSaved = nextLayers.find(l => l.id === id);
    const lastPole = finalSaved ? finalSaved.poles[finalSaved.poles.length - 1] : poles[poles.length - 1];
    return { nextLayers, nextJunctions, savedId: id, savedLabel: label, lastPole };
  };

  const resetDraftWorkspace = (continueInfo?: { id: number; label: string; lastPole: [number, number] }) => {
    if (continueInfo) {
      setStartPos(continueInfo.lastPole);
      setSnapStart({ layerId: continueInfo.id, label: continueInfo.label, poleIdx: Math.max(0, poles.length - 1) });
      setEndPos(null); setSnapEnd(null); setMode("end");
    } else {
      setStartPos(null); setEndPos(null); setSnapStart(null); setSnapEnd(null); setMode(null);
    }
    setPoles([]); setLine([]); setRawRoute(null); setIsEdited(false);
    setGardus({}); setBoxApps({}); setSchoors({}); setKonstruksiOverrides({}); setSisipPoles({}); setEditMode(null); setActiveEditLayerId(null); setSavedGarduTarget(null);
    setUnderbuildStartPole(null);
    setAutoSchoor(false); setRoutingMode("jalan"); setSaveName("");
  };

  const saveCurrentAsLayer = (continueFromEnd = false) => {
    if (poles.length === 0) { alert("Belum ada jaringan yang di-generate!"); return; }
    commitHistory(activeEditLayerId !== null ? `Update layer "${saveName || jenisJaringan}"` : `Simpan layer baru`);
    const { nextLayers, nextJunctions, savedId, savedLabel, lastPole } = buildCommittedDraftSnapshot();
    setSavedLayers(nextLayers);
    setJunctions(nextJunctions);
    if (activeEditLayerId === null) setLayerCounter(c => c + 1);
    resetDraftWorkspace(continueFromEnd ? { id: savedId, label: savedLabel, lastPole } : undefined);
  };

  saveProjectHandlerRef.current = async () => {
    if (!projectId) return;
    setIsSaving(true);
    try {
      const center = mapRef.current ? [mapRef.current.getCenter().lat, mapRef.current.getCenter().lng] : [-0.7893, 113.9213];
      const zoom = mapRef.current ? mapRef.current.getZoom() : 13;

      let layersToSave = savedLayers;
      let junctionsToSave = junctions;
      if (poles.length > 0) {
        const snap = buildCommittedDraftSnapshot();
        layersToSave = snap.nextLayers;
        junctionsToSave = snap.nextJunctions;
        setSavedLayers(layersToSave);
        setJunctions(junctionsToSave);
        if (activeEditLayerId === null) setLayerCounter(c => c + 1);
        resetDraftWorkspace();
      }

      let latestSchematicState = schematicStateRef.current;
      try {
        const localRaw = localStorage.getItem(`spark_schematic_v1_${projectId}`);
        if (localRaw) {
          const localParsed = JSON.parse(localRaw);
          const localTs = Number(localParsed?.updatedAt || 0);
          const dbTs = Number(latestSchematicState?.updatedAt || 0);
          if (!latestSchematicState || localTs >= dbTs) {
            latestSchematicState = localParsed;
            schematicStateRef.current = localParsed;
          }
        }
      } catch {
        // ignore storage error
      }

      const res = await fetch(`/api/projects/${projectId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: projectName,
          description: projectDesc,
          data: {
            savedLayers: layersToSave,
            junctions: junctionsToSave,
            connections,
            groupNames,
            mapNotes,
            mapAnnotations,
            standaloneBoxApps,
            ...(latestSchematicState ? { schematicState: latestSchematicState } : {}),
          },
          mapCenter: center,
          mapZoom: zoom,
        }),
      });
      if (res.ok) {
        setConnectNotif("💾 Project Berhasil Disimpan!");
        setTimeout(() => setConnectNotif(null), 2500);
      } else {
        alert("Gagal menyimpan project.");
      }
    } catch (e) {
      console.error(e);
      alert("Gagal menyimpan project.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDraftAsProject = async () => {
    const cleanName = draftSaveName.trim();
    if (!cleanName) {
      alert("Nama project wajib diisi.");
      return;
    }
    setIsSavingDraft(true);
    try {
      const center = mapRef.current
        ? [mapRef.current.getCenter().lat, mapRef.current.getCenter().lng]
        : [-0.7893, 113.9213];
      const zoom = mapRef.current ? mapRef.current.getZoom() : 13;

      let layersToSave = savedLayers;
      let junctionsToSave = junctions;
      if (poles.length > 0) {
        const snap = buildCommittedDraftSnapshot();
        layersToSave = snap.nextLayers;
        junctionsToSave = snap.nextJunctions;
      }

      let draftSchematicState: Record<string, unknown> | null = null;
      try {
        const rawDraftSchematic = localStorage.getItem("spark_schematic_v1");
        if (rawDraftSchematic) {
          draftSchematicState = JSON.parse(rawDraftSchematic);
        }
      } catch {
        // ignore storage error
      }

      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          description: draftSaveDesc.trim(),
          category: draftSaveCategory,
          data: {
            savedLayers: layersToSave,
            junctions: junctionsToSave,
            connections,
            groupNames,
            mapNotes,
            mapAnnotations,
            standaloneBoxApps,
            ...(draftSchematicState ? { schematicState: draftSchematicState } : {}),
          },
          mapCenter: center,
          mapZoom: zoom,
        }),
      });
      if (!res.ok) {
        alert("Gagal menyimpan draft menjadi project.");
        return;
      }
      const created = await res.json();
      if (draftSchematicState && created?.id) {
        try {
          localStorage.setItem(`spark_schematic_v1_${created.id}`, JSON.stringify(draftSchematicState));
        } catch {
          // ignore storage quota
        }
      }
      setSaveDraftModalOpen(false);
      window.location.href = `/?project=${created.id}`;
    } catch (e) {
      console.error(e);
      alert("Gagal menyimpan draft menjadi project.");
    } finally {
      setIsSavingDraft(false);
    }
  };

  const buildExportLayersPayload = (
    includeActiveDraft = true
  ): {
    layers: LayerDrawData[];
    effJunctions: JunctionInfo[];
  } => {
    const includeDraft = includeActiveDraft && poles.length > 0;
    const { effSavedLayers, effJunctions } = includeDraft
      ? resolveSnapshotLayersAndJunctions()
      : { effSavedLayers: savedLayers, effJunctions: junctions };

    const allBaseLayers = [
      ...(includeDraft
        ? [
            {
              id: activeTargetLayerId,
              label: saveName.trim() || "Draft Aktif",
              poles,
              line,
              jenisJaringan,
              statusJaringan,
              materialTiang,
              tinggiTiang,
              kondukturUkuran,
              kondukturUkuranTr: isDualSutmSkutr(jenisJaringan) ? kondukturUkuranTr : undefined,
              kabelTipe,
              offsetSide,
              gardus,
              boxApps,
              schoors: effectiveSchoors,
              poleData,
              konstruksiOverrides,
              sisipPoles,
            },
          ]
        : []),
      ...effSavedLayers,
    ];
    const { resolvedJunctions } = resolveJunctionSets(allBaseLayers, effJunctions);

    const layers: LayerDrawData[] = allBaseLayers.map((l) => {
      const { branchIdxs, hostIdxs } = layerHasJtm(l.jenisJaringan)
        ? filterJtmJunctionSets(l.id, resolvedJunctions, allBaseLayers)
        : getLayerJunctionSets(l.id, resolvedJunctions, allBaseLayers);
      return {
        ...l,
        poleTypes: computePoleTypes(
          l.poles,
          l.jenisJaringan,
          l.konstruksiOverrides ?? {},
          branchIdxs,
          hostIdxs
        ),
        branchTapSpecs: buildBranchTapSpecsForLayer(l.id, allBaseLayers, effJunctions),
      };
    });

    return { layers, effJunctions };
  };

  const buildGisExportInput = ({
    includeActiveDraft,
    includeNotesAndAnnotations,
  }: {
    includeActiveDraft: boolean;
    includeNotesAndAnnotations: boolean;
  }): GisExportInput => {
    const { layers, effJunctions } = buildExportLayersPayload(includeActiveDraft);
    return {
      projectTitle: resolvedProjectTitle,
      layers,
      connections,
      junctions: effJunctions,
      mapNotes: includeNotesAndAnnotations ? mapNotes : [],
      mapAnnotations: includeNotesAndAnnotations ? mapAnnotations : [],
      standaloneBoxApps,
      includeNotesAndAnnotations,
    };
  };

  const handleExportMapPdf = async () => {
    if (poles.length === 0 && savedLayers.length === 0) return;
    setIsPdfLoading(true);
    try {
      const projectTitle = resolvedProjectTitle;
      const { layers, effJunctions: pdfJunctions } = buildExportLayersPayload(true);

      await exportToPdf({
        projectTitle, layers,
        poles, poleData, effectiveSchoors, gardus,
        jenisJaringan, statusJaringan, totalLengthM,
        tinggiTiang, materialTiang, jarakGawang, kondukturUkuran,
        activeBranchCount: activeBranchIdxs.size,
        savedLayerStats,
        connections,
        junctions: pdfJunctions,
        projectId,
        schematicState: schematicStateRef.current || undefined,
        roads: fetchedOsmRoads,
        mapNotes: showMapNotes ? mapNotes : [],
        mapAnnotations: showMapAnnotations ? mapAnnotations : [],
        standaloneBoxApps,
        rabSummary,
      });
    } catch (err) {
      console.error("[exportPdf] error:", err);
      alert("Gagal membuat PDF: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsPdfLoading(false);
    }
  };

  const loadLayerForEdit = (layer: NetworkLayer) => {
    if (poles.length > 0) {
      if (!window.confirm("Jaringan draft aktif akan disimpan dulu. Lanjutkan?")) return;
      saveCurrentAsLayer();
    }
    commitHistory(`Edit layer "${layer.label}"`);
    setPoles(layer.poles); setLine(layer.line);
    setJenisJaringan(layer.jenisJaringan); setStatusJaringan(layer.statusJaringan);
    setOffsetSide(layer.offsetSide); setJarakGawang(layer.jarakGawang);
    setTinggiTiang(layer.tinggiTiang); setMaterialTiang(layer.materialTiang);
    if (layer.kekuatanTiang) setKekuatanTiang(layer.kekuatanTiang);
    if (layer.posisiTiang) setPosisiTiang(layer.posisiTiang);
    if (layer.konduktorJenis) setKonduktorJenis(layer.konduktorJenis);
    setKabelTipe(layer.kabelTipe);
    if (layer.rabCategory) setRabCategory(layer.rabCategory as any);
    else setRabCategory("AUTO");
    setKondukturUkuran(layer.kondukturUkuran ?? 70);
    setKondukturUkuranTr(layer.kondukturUkuranTr ?? (isDualSutmSkutr(layer.jenisJaringan) ? layer.kondukturUkuran ?? 70 : 70));
    setGardus(layer.gardus); setBoxApps(layer.boxApps || {}); setSchoors(layer.schoors);
    setKonstruksiOverrides(layer.konstruksiOverrides ?? {});
    setSisipPoles(layer.sisipPoles ?? {});
    setAutoSchoor(layer.autoSchoor); setAutoSchoorThreshold(layer.autoSchoorThreshold);
    setSaveName(layer.label);
    setSnapStart(null); setSnapEnd(null);
    setIsEdited(true); setRawRoute(null);
    setActiveEditLayerId(layer.id);
    setSavedLayers(prev => prev.filter(l => l.id !== layer.id));
    if (layer.poles.length > 0) setFlyTarget(layer.poles[0]);
  };

  // ─── Gabungkan semua layer dalam grup menjadi 1 layer aktif ──────────────
  const handleMergeGroup = useCallback((groupLayerIds: number[], groupName: string) => {
    const groupLayers = groupLayerIds
      .map(id => savedLayers.find(l => l.id === id))
      .filter((l): l is NetworkLayer => !!l);
    if (groupLayers.length < 2) return;
    commitHistory(`Gabung layer "${groupName}"`);

    const groupJunctions = junctions.filter(
      j => groupLayerIds.includes(j.hostLayerId) && groupLayerIds.includes(j.branchLayerId)
    );

    // ── Tentukan urutan layer menggunakan topologi junction ──────────────────
    // Layer yang TIDAK pernah jadi branch = layer pertama (awal rantai)
    const branchIds = new Set(groupJunctions.map(j => j.branchLayerId));
    const startLayer = groupLayers.find(l => !branchIds.has(l.id)) ?? groupLayers[0];

    // Bangun rantai terurut: start → next → next → ...
    const ordered: NetworkLayer[] = [];
    const juncInfo: { hostPoleIdx: number; branchPoleIdx: number }[] = [];
    const visited = new Set<number>();
    let currentId = startLayer.id;

    while (currentId !== undefined && !visited.has(currentId)) {
      visited.add(currentId);
      const layer = groupLayers.find(l => l.id === currentId);
      if (!layer) break;
      ordered.push(layer);
      // Cari junction yang keluar dari current layer (current = host)
      const nextJ = groupJunctions.find(j => j.hostLayerId === currentId);
      if (!nextJ) break;
      juncInfo.push({ hostPoleIdx: nextJ.hostPoleIdx, branchPoleIdx: nextJ.branchPoleIdx });
      currentId = nextJ.branchLayerId;
    }

    // ── Gabungkan poles & accessories ───────────────────────────────────────
    let mergedPoles: [number, number][] = [...ordered[0].poles];
    const mergedGardus: Record<number, GarduConfig> = { ...ordered[0].gardus };
    const mergedBoxApps: Record<number, BoxAppConfig> = { ...(ordered[0].boxApps ?? {}) };
    const mergedSchoors: Record<number, SchoorConfig> = { ...ordered[0].schoors };
    const mergedKonstruksiOverrides: Record<number, string> = { ...(ordered[0].konstruksiOverrides ?? {}) };
    const mergedSisipPoles: Record<number, SisipPoleConfig> = { ...(ordered[0].sisipPoles ?? {}) };
    let offset = ordered[0].poles.length;

    for (let i = 1; i < ordered.length; i++) {
      const layer = ordered[i];
      const conn = juncInfo[i - 1];
      // Skip branch pole yang identik dengan host pole (overlap di junction)
      const skip = conn.branchPoleIdx === 0 ? 1 : 0;
      const polesToAdd = layer.poles.slice(skip);
      const idxOffset = offset - skip;

      for (const [k, v] of Object.entries(layer.gardus)) {
        const ki = Number(k);
        if (ki >= skip) mergedGardus[idxOffset + ki] = v;
      }
      for (const [k, v] of Object.entries(layer.boxApps ?? {})) {
        const ki = Number(k);
        if (ki >= skip) mergedBoxApps[idxOffset + ki] = v;
      }
      for (const [k, v] of Object.entries(layer.schoors)) {
        const ki = Number(k);
        if (ki >= skip) mergedSchoors[idxOffset + ki] = v;
      }
      for (const [k, v] of Object.entries(layer.konstruksiOverrides ?? {})) {
        const ki = Number(k);
        if (ki >= skip) mergedKonstruksiOverrides[idxOffset + ki] = v;
      }
      for (const [k, v] of Object.entries(layer.sisipPoles ?? {})) {
        const ki = Number(k);
        if (ki >= skip) mergedSisipPoles[idxOffset + ki] = v;
      }
      mergedPoles = [...mergedPoles, ...polesToAdd];
      offset += polesToAdd.length;
    }

    const first = ordered[0];
    const merged: NetworkLayer = {
      id: Date.now(), label: groupName,
      poles: mergedPoles, line: mergedPoles,
      jenisJaringan: first.jenisJaringan, statusJaringan: first.statusJaringan,
      offsetSide: first.offsetSide, jarakGawang: first.jarakGawang,
      tinggiTiang: first.tinggiTiang, materialTiang: first.materialTiang,
      gardus: mergedGardus,
      boxApps: Object.keys(mergedBoxApps).length > 0 ? mergedBoxApps : undefined,
      schoors: mergedSchoors,
      konstruksiOverrides: mergedKonstruksiOverrides,
      sisipPoles: mergedSisipPoles,
      autoSchoor: first.autoSchoor, autoSchoorThreshold: first.autoSchoorThreshold,
    };

    // Konfirmasi
    if (!window.confirm(
      `Gabungkan ${groupLayers.length} layer menjadi 1 layer "${merged.label}" dengan ${mergedPoles.length} titik?\n\nSetelah digabungkan, kamu bisa edit semua titik sekaligus lalu simpan.`
    )) return;

    // Hapus child layers + internal junctions
    setSavedLayers(prev => prev.filter(l => !groupLayerIds.includes(l.id)));
    setJunctions(prev => prev.filter(
      j => !(groupLayerIds.includes(j.hostLayerId) && groupLayerIds.includes(j.branchLayerId))
    ));

    // Load merged sebagai layer aktif (edit mode)
    setPoles(merged.poles); setLine(merged.line);
    setJenisJaringan(merged.jenisJaringan); setStatusJaringan(merged.statusJaringan);
    setOffsetSide(merged.offsetSide); setJarakGawang(merged.jarakGawang);
    setTinggiTiang(merged.tinggiTiang); setMaterialTiang(merged.materialTiang);
    setGardus(merged.gardus); setBoxApps(merged.boxApps ?? {}); setSchoors(merged.schoors);
    setKonstruksiOverrides(merged.konstruksiOverrides ?? {});
    setSisipPoles(merged.sisipPoles ?? {});
    setAutoSchoor(merged.autoSchoor); setAutoSchoorThreshold(merged.autoSchoorThreshold);
    setIsEdited(true); setRawRoute(null);
    setActiveEditLayerId(merged.id);
    setSaveName(merged.label);
    if (merged.poles.length > 0) setFlyTarget(merged.poles[0]);
  }, [savedLayers, junctions]);

  // ─── Edit mode toggles ────────────────────────────────────────────────────
  // ─── Simbol pendukung (Draw.io) di peta: gambar, pilih, ubah, hapus ─────────
  const ANNOT_TOOL_LABELS: Record<MapAnnotationKind, string> = {
    line: "Garis",
    arrow: "Panah",
    "double-arrow": "Panah 2 Arah",
    rect: "Kotak",
    ellipse: "Elips",
    fence: "Pagar",
  };

  const activateAnnotTool = (tool: MapAnnotationKind | null) => {
    setEditMode(null);
    setMode(null);
    setConnectMode(false);
    setConnectFirst(null);
    setUnderbuildStartPole(null);
    setAnnotDraft([]);
    setSelectedAnnotId(null);
    setAnnotTool(prev => (prev === tool ? null : tool));
    if (tool) setShowMapAnnotations(true);
  };

  const finishAnnotDraft = (pts: [number, number][] = annotDraft) => {
    if (!annotTool || pts.length < 2) return;
    commitHistory(`Gambar ${ANNOT_TOOL_LABELS[annotTool]}`);
    const now = Date.now();
    const isFence = annotTool === "fence";
    const ann: MapAnnotation = {
      id: newAnnotationId("ann"),
      kind: annotTool,
      points: annotTool === "rect" || annotTool === "ellipse" ? [pts[0], pts[pts.length - 1]] : pts,
      color: isFence ? "#78350f" : "#dc2626",
      weight: isFence ? 4 : 3,
      label: isFence ? "Pagar" : undefined,
      createdAt: now,
      updatedAt: now,
    };
    setMapAnnotations(prev => [...prev, ann]);
    setAnnotDraft([]);
    setAnnotTool(null);
    setSelectedAnnotId(ann.id);
  };

  const handleAddAnnotPoint = (pt: [number, number], shiftKey: boolean) => {
    if (!annotTool) return;
    const next = [...annotDraft, pt];
    const isBoxTool = annotTool === "rect" || annotTool === "ellipse";
    // Kotak/elips: 2 klik sudut. Garis/panah: klik kedua langsung selesai (Shift = tambah titik belok). Pagar: multi-titik.
    if (next.length >= 2 && (isBoxTool || (annotTool !== "fence" && !shiftKey))) {
      finishAnnotDraft(next);
    } else {
      setAnnotDraft(next);
    }
  };

  const updateAnnotation = (id: string, patch: Partial<MapAnnotation>, historyDesc?: string) => {
    if (historyDesc) commitHistory(historyDesc);
    setMapAnnotations(prev => prev.map(a => (a.id === id ? { ...a, ...patch, updatedAt: Date.now() } : a)));
  };

  const deleteAnnotation = (id: string) => {
    commitHistory("Hapus simbol peta");
    setMapAnnotations(prev => prev.filter(a => a.id !== id));
    setSelectedAnnotId(null);
  };

  const handleMoveAnnotPoint = (id: string, idx: number, pt: [number, number]) => {
    setMapAnnotations(prev =>
      prev.map(a => (a.id === id ? { ...a, points: a.points.map((p, i) => (i === idx ? pt : p)), updatedAt: Date.now() } : a))
    );
  };

  // Mode lain (sisip, catatan, dll.) aktif → hentikan mode gambar simbol
  useEffect(() => {
    if (editMode) {
      setAnnotTool(null);
      setAnnotDraft([]);
    }
  }, [editMode]);

  // Shortcut: Enter selesai, Esc batal, Delete hapus simbol terpilih
  const annotKeyRef = useRef({ annotTool, annotDraft, selectedAnnotId, finishAnnotDraft, deleteAnnotation });
  annotKeyRef.current = { annotTool, annotDraft, selectedAnnotId, finishAnnotDraft, deleteAnnotation };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
      const st = annotKeyRef.current;
      if (e.key === "Escape") {
        if (st.annotTool) { setAnnotTool(null); setAnnotDraft([]); }
        else if (st.selectedAnnotId) setSelectedAnnotId(null);
      } else if (e.key === "Enter" && st.annotTool && st.annotDraft.length >= 2) {
        e.preventDefault();
        st.finishAnnotDraft();
      } else if ((e.key === "Delete" || e.key === "Backspace") && st.selectedAnnotId && !st.annotTool) {
        e.preventDefault();
        st.deleteAnnotation(st.selectedAnnotId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggleEditMode = (selectedMode: "insert" | "delete" | "gardu" | "schoor" | "konstruksi" | "note" | "underbuild" | "uprating" | "box-app" | "outlet-baru" | "rehab-inlet" | "rehab-phbtr") => {
    setMode(null);
    setConnectMode(false);
    setConnectFirst(null);
    setUnderbuildStartPole(null);
    setEditMode(editMode === selectedMode ? null : selectedMode);
    setSelectedGarduIdx(null); setSavedGarduTarget(null); setSelectedSchoorIdx(null); setSelectedKonstruksiIdx(null);
  };

  useEffect(() => {
    if (connectMode) {
      setEditMode(null);
      setUnderbuildStartPole(null);
      setMode(null);
    }
  }, [connectMode]);

  const showUnderbuildToast = useCallback((msg: string, ms = 4000) => {
    if (underbuildNotifTimerRef.current) clearTimeout(underbuildNotifTimerRef.current);
    setUnderbuildNotif(msg);
    underbuildNotifTimerRef.current = setTimeout(() => setUnderbuildNotif(null), ms);
  }, []);

  const activateUnderbuildMode = useCallback((layersSnapshot: NetworkLayer[] = savedLayers) => {
    const hasOverhead =
      layersSnapshot.some(l => !l.underbuildHost && l.poles.length >= 2 && l.jenisJaringan !== "SKTM" && l.jenisJaringan !== "SKTR") ||
      (poles.length >= 2 && !isKabelTanah);
    if (!hasOverhead) {
      showUnderbuildToast("⚠️ Gambar atau simpan jaringan tiang terlebih dahulu untuk underbuild", 4000);
      return;
    }
    setMode(null);
    setConnectMode(false);
    setConnectFirst(null);
    setUnderbuildStartPole(null);
    setEditMode("underbuild");
    showUnderbuildToast("🔌 Silahkan pilih rentang jaringan yang akan underbuild", 4500);
  }, [savedLayers, poles.length, isKabelTanah, showUnderbuildToast]);

  const handleStatusSelectionChange = (val: string) => {
    if (val === "UPRATING") {
      // Simpan draft yang sedang digambar, lalu pilih rentang tiang pada jaringan existing
      if (poles.length >= 2) {
        commitHistory(`Simpan "${saveName || jenisJaringan}" sebelum Uprating`);
        const snap = buildCommittedDraftSnapshot();
        setSavedLayers(snap.nextLayers);
        setJunctions(snap.nextJunctions);
        if (activeEditLayerId === null) setLayerCounter(c => c + 1);
        resetDraftWorkspace();
      }
      setIsUnderbuildMode(false);
      setUnderbuildStartPole(null);
      setUpratingStartPole(null);
      setMode(null);
      setConnectMode(false);
      setEditMode("uprating");
      return;
    }
    if (editMode === "uprating") {
      setEditMode(null);
      setUpratingStartPole(null);
    }
    if (val === "UNDERBUILD_BARU" || val === "UNDERBUILD_EXISTING") {
      let layersForCheck = savedLayers;
      if (poles.length >= 2) {
        commitHistory(`Simpan "${saveName || jenisJaringan}" sebelum Underbuild`);
        const snap = buildCommittedDraftSnapshot();
        layersForCheck = snap.nextLayers;
        setSavedLayers(snap.nextLayers);
        setJunctions(snap.nextJunctions);
        if (activeEditLayerId === null) setLayerCounter(c => c + 1);
        resetDraftWorkspace();
      }
      setStatusJaringan(val === "UNDERBUILD_BARU" ? "Perluasan" : "Existing");
      setIsUnderbuildMode(true);
      activateUnderbuildMode(layersForCheck);
      return;
    }

    setIsUnderbuildMode(false);
    setStatusJaringan(val);
    if (editMode === "underbuild") {
      setEditMode(null);
      setUnderbuildStartPole(null);
    }
  };

  const handleJenisJaringanChange = (nextJenis: string) => {
    setJenisJaringan(nextJenis);
    if (nextJenis === "SR") {
      setKabelTipe("NFA2X 2x10");
      setKondukturUkuran(10);
    } else if (nextJenis === "SKUTR") {
      if (kabelTipe !== "NFA2X 4x10" && kabelTipe !== "NFA2X 4x16") {
        setKabelTipe("NFA2X-T");
        if (![10, 16, 35, 50, 70, 95].includes(kondukturUkuran)) setKondukturUkuran(70);
      }
    } else {
      setKabelTipe(undefined);
    }
    const nextIsKt = nextJenis === "SKTM" || nextJenis === "SKTR";
    if (nextIsKt && isUnderbuildMode) {
      setIsUnderbuildMode(false);
      if (editMode === "underbuild") {
        setEditMode(null);
        setUnderbuildStartPole(null);
      }
    }
  };

  // ─── Handlers untuk Mode Uprating (rentang tiang jaringan existing) ──────
  const handleSelectUpratingPole = (layerId: number, poleIdx: number) => {
    const host = savedLayers.find(l => l.id === layerId);
    if (!host) return;
    if (!isStatusExisting(host.statusJaringan) || host.underbuildHost) {
      alert("Uprating hanya untuk jaringan EXISTING yang sudah digambar. Gambar jaringan existing terlebih dahulu.");
      return;
    }
    if (!upratingStartPole) {
      setUpratingStartPole({ layerId, poleIdx, label: host.label });
      return;
    }
    if (upratingStartPole.layerId === layerId) {
      // Klik tiang akhir di layer yang sama (klik tiang yang sama = uprating 1 tiang saja)
      setUpratingModalReq({ segments: [{ hostLayerId: layerId, startIdx: upratingStartPole.poleIdx, endIdx: poleIdx }] });
      setUpratingStartPole(null);
      return;
    }
    // Tiang akhir di layer lain → cari jalur lewat titik sambung antar-layer existing
    const path = findUpratingPath(
      savedLayers,
      junctions,
      { layerId: upratingStartPole.layerId, idx: upratingStartPole.poleIdx },
      { layerId, idx: poleIdx },
      isStatusExisting
    );
    if (!path) {
      alert(
        "Tiang awal dan tiang akhir tidak tersambung melalui jaringan EXISTING.\n" +
          "Pastikan layer-layer existing sudah tersambung (titik sambung), lalu pilih lagi."
      );
      return;
    }
    setUpratingModalReq({
      segments: path.map(seg => ({ hostLayerId: seg.layerId, startIdx: seg.startIdx, endIdx: seg.endIdx, sharedIdx: seg.sharedIdx })),
    });
    setUpratingStartPole(null);
  };

  const handleStartUpratingFromPole = (layerId: number, poleIdx: number) => {
    const host = savedLayers.find(l => l.id === layerId);
    if (!host) return;
    setMode(null);
    setConnectMode(false);
    setEditMode("uprating");
    // poleIdx < 0 (dari popup garis): pengguna memilih tiang awal & akhir sendiri
    setUpratingStartPole(poleIdx >= 0 ? { layerId, poleIdx, label: host.label } : null);
  };

  const handleEditUprating = (layerId: number, spanId: string) => {
    const host = savedLayers.find(l => l.id === layerId);
    const sp = host?.upratingSpans?.find(s => s.id === spanId);
    if (!host || !sp) return;
    if (sp.groupId) {
      // Uprating lintas layer: muat seluruh rentang dalam kelompok (urut sesuai jalur)
      const groupSpans = savedLayers
        .flatMap(l => (l.upratingSpans || []).filter(s => s.groupId === sp.groupId).map(s => ({ l, s })))
        .sort((a, b) => Number(a.s.id.split("_").pop()) - Number(b.s.id.split("_").pop()));
      setUpratingModalReq({
        segments: groupSpans.map(({ l, s }) => ({
          hostLayerId: l.id,
          startIdx: s.startPoleIdx,
          endIdx: s.endPoleIdx,
          sharedIdx: s.sharedPoleIdxs?.[0],
        })),
        spanId: groupSpans[0]?.s.id ?? spanId,
        groupId: sp.groupId,
      });
      return;
    }
    setUpratingModalReq({ segments: [{ hostLayerId: layerId, startIdx: sp.startPoleIdx, endIdx: sp.endPoleIdx }], spanId });
  };

  const handleSaveUprating = (template: UpratingSpan, ranges: { layerId: number; startIdx: number; endIdx: number; sharedIdx?: number }[]) => {
    if (!upratingModalReq) return;
    const req = upratingModalReq;
    commitHistory(req.spanId ? "Edit Uprating" : "Tambah Uprating");
    const groupId = ranges.length > 1 ? req.groupId || `uprg_${template.createdAt}_${template.id.slice(-5)}` : undefined;
    const newSpans = ranges.map((r, i) => ({
      layerId: r.layerId,
      span: {
        ...template,
        id: groupId ? `${groupId}_${i}` : template.id,
        groupId,
        startPoleIdx: r.startIdx,
        endPoleIdx: r.endIdx,
        sharedPoleIdxs: r.sharedIdx !== undefined ? [r.sharedIdx] : undefined,
      } as UpratingSpan,
    }));
    setSavedLayers(prev => prev.map(l => {
      // Hapus versi lama (seluruh kelompok bila lintas layer)
      const kept = (l.upratingSpans || []).filter(s =>
        req.groupId ? s.groupId !== req.groupId : s.id !== req.spanId && s.id !== template.id
      );
      const added = newSpans.filter(ns => ns.layerId === l.id).map(ns => ns.span);
      if (kept.length === (l.upratingSpans || []).length && added.length === 0) return l;
      return { ...l, upratingSpans: [...kept, ...added] };
    }));
    setUpratingModalReq(null);
    setEditMode(null);
  };

  const handleDeleteUprating = (spanId: string) => {
    if (!upratingModalReq) return;
    const req = upratingModalReq;
    commitHistory("Hapus Uprating");
    setSavedLayers(prev => prev.map(l => {
      const spans = l.upratingSpans || [];
      const kept = spans.filter(s => (req.groupId ? s.groupId !== req.groupId : s.id !== spanId));
      return kept.length === spans.length ? l : { ...l, upratingSpans: kept };
    }));
    setUpratingModalReq(null);
  };

  // ─── Handlers untuk Mode Underbuild (rentang tiang sudah tergambar) ──────
  const handleSelectUnderbuildPole = useCallback((layerId: number, poleIdx: number) => {
    const isActiveLayer = poles.length >= 2 && (layerId === ACTIVE_LAYER_ID || (activeEditLayerId !== null && layerId === activeEditLayerId));
    const candidateHost = isActiveLayer
      ? {
          id: activeEditLayerId ?? ACTIVE_LAYER_ID,
          label: saveName.trim() || `${statusJaringan} ${jenisJaringan}`,
          jenisJaringan,
          statusJaringan,
          tinggiTiang,
          kekuatanTiang,
          sisipPoles,
          poles,
          line: line.length >= 2 ? line : poles,
          underbuildHost: undefined,
        }
      : savedLayers.find(l => l.id === layerId);

    if (!candidateHost || candidateHost.underbuildHost || candidateHost.poles.length < 2) return;
    if (candidateHost.jenisJaringan === "SKTM" || candidateHost.jenisJaringan === "SKTR") {
      alert("Underbuild hanya dapat dipasang mengikuti jaringan tiang udara (SUTM, SKUTM, SKUTR).");
      return;
    }

    if (!underbuildStartPole || underbuildStartPole.layerId !== candidateHost.id) {
      setUnderbuildStartPole({ layerId: candidateHost.id, poleIdx, label: candidateHost.label });
      return;
    }

    if (underbuildStartPole.poleIdx === poleIdx) {
      setUnderbuildStartPole(null);
      return;
    }

    const defaultStatus: "Perluasan" | "Existing" = statusJaringan === "Existing" ? "Existing" : "Perluasan";
    const defaultSize = kondukturUkuran || 70;

    setUnderbuildModalReq({
      mode: "create",
      hostLayerId: candidateHost.id,
      hostLabel: candidateHost.label,
      hostJenisJaringan: candidateHost.jenisJaringan,
      hostStatusJaringan: candidateHost.statusJaringan,
      hostTinggiTiang: candidateHost.tinggiTiang,
      hostKekuatanTiang: candidateHost.kekuatanTiang,
      hostSisipPoles: candidateHost.sisipPoles,
      hostPoles: candidateHost.poles,
      hostLine: candidateHost.line.length >= 2 ? candidateHost.line : candidateHost.poles,
      initialStartIdx: underbuildStartPole.poleIdx,
      initialEndIdx: poleIdx,
      initialJenisJaringan: isKabelTanah ? "SKUTR" : jenisJaringan,
      initialStatus: defaultStatus,
      initialKonduktorJenis: konduktorJenis,
      initialUkuran: defaultSize,
      initialOffsetSide: offsetSide,
    });
    setUnderbuildStartPole(null);
  }, [savedLayers, poles, line, activeEditLayerId, saveName, statusJaringan, jenisJaringan, isKabelTanah, tinggiTiang, kekuatanTiang, sisipPoles, konduktorJenis, kondukturUkuran, offsetSide, underbuildStartPole]);

  const handleOpenEditUnderbuild = useCallback((ubLayer: NetworkLayer) => {
    const host = savedLayers.find(l => l.id === ubLayer.underbuildHost?.hostLayerId);
    const hostPoles = host?.poles && host.poles.length >= 2 ? host.poles : ubLayer.poles;
    const hostLine = host?.line && host.line.length >= 2 ? host.line : (ubLayer.line.length >= 2 ? ubLayer.line : hostPoles);
    const maxIdx = Math.max(0, hostPoles.length - 1);
    const startIdx = Math.max(0, Math.min(maxIdx, ubLayer.underbuildHost?.startPoleIdx ?? 0));
    const endIdx = Math.max(0, Math.min(maxIdx, ubLayer.underbuildHost?.endPoleIdx ?? maxIdx));

    setUnderbuildModalReq({
      mode: "edit",
      editLayerId: ubLayer.id,
      hostLayerId: host?.id ?? ubLayer.underbuildHost?.hostLayerId ?? ubLayer.id,
      hostLabel: host?.label ?? ubLayer.label,
      hostJenisJaringan: host?.jenisJaringan ?? ubLayer.jenisJaringan,
      hostStatusJaringan: host?.statusJaringan ?? ubLayer.statusJaringan,
      hostTinggiTiang: host?.tinggiTiang ?? ubLayer.tinggiTiang,
      hostKekuatanTiang: host?.kekuatanTiang ?? ubLayer.kekuatanTiang,
      hostSisipPoles: host?.sisipPoles,
      hostPoles,
      hostLine,
      initialStartIdx: startIdx,
      initialEndIdx: endIdx,
      initialJenisJaringan: ubLayer.jenisJaringan || "SKUTR",
      initialStatus: (ubLayer.statusJaringan || "").toLowerCase().includes("exist") ? "Existing" : "Perluasan",
      initialKonduktorJenis: ubLayer.konduktorJenis ?? "AAAC/S",
      initialUkuran: ubLayer.kondukturUkuran || 70,
      initialKabelTipe: ubLayer.kabelTipe,
      initialCircuits: (ubLayer.underbuildHost?.circuits ?? 1) as 1 | 2 | 3,
      initialOffsetSide: ubLayer.offsetSide ?? 4,
      initialLabel: ubLayer.label,
    });
  }, [savedLayers]);

  const handleConfirmUnderbuild = (data: UnderbuildModalSubmit) => {
    if (!underbuildModalReq) return;
    const req = underbuildModalReq;

    if (req.mode === "edit" && req.editLayerId !== undefined) {
      commitHistory(`Edit Underbuild "${data.label}"`);
      const geom = sliceHostSpanGeometry(req.hostPoles, req.hostLine, data.startPoleIdx, data.endPoleIdx);
      setSavedLayers(prev => prev.map(l =>
        l.id !== req.editLayerId
          ? l
          : {
              ...l,
              label: data.label,
              poles: geom.poles,
              line: geom.line,
              jenisJaringan: data.jenisJaringan,
              statusJaringan: data.statusJaringan,
              kondukturJenis: data.kondukturJenis,
              kondukturUkuran: data.kondukturUkuran,
              kabelTipe: data.kabelTipe,
              offsetSide: data.offsetSide,
              underbuildHost: l.underbuildHost
                ? { ...l.underbuildHost, startPoleIdx: data.startPoleIdx, endPoleIdx: data.endPoleIdx, circuits: data.circuits }
                : { hostLayerId: req.hostLayerId, startPoleIdx: data.startPoleIdx, endPoleIdx: data.endPoleIdx, circuits: data.circuits },
            }
      ));
      setUnderbuildModalReq(null);
      setEditMode(null);
      return;
    }

    commitHistory(`Sisip Underbuild ${data.jenisJaringan} ${data.statusJaringan} (${req.hostLabel})`);
    let baseLayers = savedLayers;
    let baseJunctions = junctions;
    let resolvedHostLayer = savedLayers.find(l => l.id === req.hostLayerId);
    let nextIdBump = 0;

    if ((req.hostLayerId === ACTIVE_LAYER_ID || (activeEditLayerId !== null && req.hostLayerId === activeEditLayerId)) && poles.length >= 2) {
      const snap = buildCommittedDraftSnapshot();
      baseLayers = snap.nextLayers;
      baseJunctions = snap.nextJunctions;
      resolvedHostLayer = baseLayers.find(l => l.id === snap.savedId);
      if (activeEditLayerId === null) nextIdBump += 1;
      resetDraftWorkspace();
    }

    if (!resolvedHostLayer) {
      setUnderbuildModalReq(null);
      return;
    }

    const newUbId = Math.max(layerCounter + nextIdBump, ...baseLayers.map(l => l.id + 1), 1);
    const ubLayer = buildUnderbuildLayer({
      id: newUbId,
      hostLayer: resolvedHostLayer,
      startPoleIdx: data.startPoleIdx,
      endPoleIdx: data.endPoleIdx,
      jenisJaringan: data.jenisJaringan,
      statusJaringan: data.statusJaringan,
      kondukturJenis: data.kondukturJenis,
      kondukturUkuran: data.kondukturUkuran,
      kabelTipe: data.kabelTipe,
      circuits: data.circuits,
      offsetSide: data.offsetSide,
      label: data.label,
    });

    setSavedLayers([...baseLayers, ubLayer]);
    setJunctions(baseJunctions);
    setLayerCounter(newUbId + 1);
    setUnderbuildModalReq(null);
    setUnderbuildStartPole(null);
    setEditMode(null);
  };

  // ─── Handlers untuk Mode Catatan & Pekerjaan Khusus (Outlet/Inlet) ────────
  const openNewNoteAt = useCallback((
    lat: number,
    lng: number,
    targetLabel?: string,
    rawClickLatLng?: [number, number],
    initialWorkType: MapNoteWorkType = "note",
    garduName?: string
  ) => {
    mapRef.current?.closePopup();
    const workMeta = getMapNoteWorkMeta(initialWorkType);
    const cleanedTarget = sanitizeNoteTargetLabel(targetLabel) || (garduName ? garduName.trim() : undefined);
    // Catatan lain di titik yang sama → box baru diturunkan agar tidak menumpuk di peta
    const stackCount = mapNotesRef.current.filter((n) => haversineMeters(n.lat, n.lng, lat, lng) <= 3).length;
    setNoteModalDraft({
      lat,
      lng,
      rawClickLatLng,
      targetLabel: cleanedTarget,
      text: "",
      color: workMeta.defaultColor,
      workType: initialWorkType,
      works: initialWorkType !== "note" ? [initialWorkType] : [],
      outletBaru: initialWorkType === "outlet-baru" ? createDefaultOutletBaruConfig(garduName) : undefined,
      rehabInlet: initialWorkType === "rehab-inlet" ? createDefaultRehabInletConfig(garduName) : undefined,
      rehabPhbtr: initialWorkType === "rehab-phbtr" ? createDefaultRehabPhbtrConfig(garduName) : undefined,
      offsetX: DEFAULT_NOTE_OFFSET.offsetX,
      offsetY: DEFAULT_NOTE_OFFSET.offsetY + stackCount * 78,
    });
  }, []);

  const findNearestPoleOrGardu = useCallback((latlng: { lat: number; lng: number }, maxDistM = 15) => {
    let nearestDist = Infinity;
    let nearestHit: { lat: number; lng: number; label?: string; garduName?: string } | null = null;

    for (let i = 0; i < poles.length; i++) {
      const p = poles[i];
      const d = haversineMeters(latlng.lat, latlng.lng, p[0], p[1]);
      if (d <= maxDistM && d < nearestDist) {
        nearestDist = d;
        const g = gardus[i];
        nearestHit = { lat: p[0], lng: p[1], label: g?.namaGardu, garduName: g?.namaGardu };
      }
    }
    for (const layer of savedLayers) {
      for (let i = 0; i < layer.poles.length; i++) {
        const p = layer.poles[i];
        const d = haversineMeters(latlng.lat, latlng.lng, p[0], p[1]);
        if (d <= maxDistM && d < nearestDist) {
          nearestDist = d;
          const g = layer.gardus?.[i];
          nearestHit = { lat: p[0], lng: p[1], label: g?.namaGardu, garduName: g?.namaGardu };
        }
      }
    }
    return nearestHit;
  }, [poles, gardus, savedLayers]);

  const handleMapClickForNote = (latlng: { lat: number; lng: number }) => {
    const nearestHit = findNearestPoleOrGardu(latlng, 10);
    if (nearestHit) {
      openNewNoteAt(nearestHit.lat, nearestHit.lng, nearestHit.label, [latlng.lat, latlng.lng], "note", nearestHit.garduName);
    } else {
      openNewNoteAt(latlng.lat, latlng.lng, undefined, undefined, "note");
    }
  };

  const handleMapClickForSpecialWork = (workType: "outlet-baru" | "rehab-inlet" | "rehab-phbtr", latlng: { lat: number; lng: number }) => {
    const nearestHit = findNearestPoleOrGardu(latlng, 15);
    if (nearestHit) {
      openNewNoteAt(nearestHit.lat, nearestHit.lng, nearestHit.label, [latlng.lat, latlng.lng], workType, nearestHit.garduName);
    } else {
      openNewNoteAt(latlng.lat, latlng.lng, undefined, undefined, workType);
    }
  };

  const handleMapClickForBoxApp = (latlng: { lat: number; lng: number }) => {
    mapRef.current?.closePopup();
    setTempBoxApp({
      jenisPengukuran: "Langsung MCCB 41.5 kVA",
      kva: "41.5",
      dudukan: "Tembok",
      status: "Baru",
      label: "",
    });
    setBoxAppModalReq({
      kind: "standalone",
      lat: latlng.lat,
      lng: latlng.lng,
      targetLabel: "Box APP Tembok / Mandiri",
      hasExisting: false,
    });
  };

  const openBoxAppForPole = useCallback((layerId: number, poleIdx: number) => {
    mapRef.current?.closePopup();
    const isDraftTarget =
      poles.length > 0 && (layerId === ACTIVE_LAYER_ID || (activeEditLayerId !== null && layerId === activeEditLayerId));
    if (isDraftTarget) {
      const sisip = sisipPoles[poleIdx];
      const existing = boxApps[poleIdx];
      setTempBoxApp(
        existing || {
          jenisPengukuran: "Langsung MCCB 41.5 kVA",
          kva: "41.5",
          dudukan: "Tiang",
          status: "Baru",
        }
      );
      setBoxAppModalReq({
        kind: "draft-pole",
        poleIdx,
        targetLabel: `Draft · Tiang #${poleIdx + 1}`,
        poleMaterial: sisip?.material || materialTiang,
        poleTinggi: sisip?.tinggi || tinggiTiang,
        poleKekuatan: sisip?.kekuatan || kekuatanTiang,
        hasExisting: Boolean(existing),
      });
      return;
    }

    const layer = savedLayers.find(l => l.id === layerId);
    if (!layer) return;
    const sisip = layer.sisipPoles?.[poleIdx];
    const existing = layer.boxApps?.[poleIdx];
    setTempBoxApp(
      existing || {
        jenisPengukuran: "Langsung MCCB 41.5 kVA",
        kva: "41.5",
        dudukan: "Tiang",
        status: "Baru",
      }
    );
    setBoxAppModalReq({
      kind: "saved-pole",
      layerId,
      poleIdx,
      targetLabel: `${layer.label} · Tiang #${poleIdx + 1}`,
      poleMaterial: sisip?.material || layer.materialTiang,
      poleTinggi: sisip?.tinggi || layer.tinggiTiang,
      poleKekuatan: sisip?.kekuatan || layer.kekuatanTiang,
      hasExisting: Boolean(existing),
    });
  }, [poles.length, activeEditLayerId, sisipPoles, boxApps, materialTiang, tinggiTiang, kekuatanTiang, savedLayers]);

  const openEditStandaloneBoxApp = (app: StandaloneBoxApp) => {
    mapRef.current?.closePopup();
    const cfg = app.config || {};
    setTempBoxApp({
      ...cfg,
      jenisPengukuran: cfg.jenisPengukuran || inferBoxAppJenisFromKva(cfg.kva),
      kva: cfg.kva || "41.5",
      dudukan: cfg.dudukan || "Tembok",
      status: cfg.status || "Baru",
    });
    setBoxAppModalReq({
      kind: "standalone",
      standaloneId: app.id,
      lat: app.lat,
      lng: app.lng,
      targetLabel: cfg.label || "Box APP Tembok / Mandiri",
      hasExisting: true,
    });
  };

  const saveBoxApp = () => {
    if (!boxAppModalReq) return;
    if (boxAppModalReq.kind === "draft-pole" && boxAppModalReq.poleIdx !== undefined) {
      commitHistory(`Simpan Box APP Tiang #${boxAppModalReq.poleIdx + 1}`);
      setBoxApps(prev => ({ ...prev, [boxAppModalReq.poleIdx!]: tempBoxApp }));
    } else if (boxAppModalReq.kind === "saved-pole" && boxAppModalReq.layerId !== undefined && boxAppModalReq.poleIdx !== undefined) {
      commitHistory(`Simpan Box APP Tiang tersimpan`);
      setSavedLayers(prev => prev.map(l => {
        if (l.id !== boxAppModalReq.layerId) return l;
        return {
          ...l,
          boxApps: { ...(l.boxApps || {}), [boxAppModalReq.poleIdx!]: tempBoxApp },
        };
      }));
    } else if (boxAppModalReq.kind === "standalone") {
      if (boxAppModalReq.standaloneId) {
        commitHistory("Edit Box APP Tembok");
        setStandaloneBoxApps(prev => prev.map(b => b.id === boxAppModalReq.standaloneId ? { ...b, config: tempBoxApp } : b));
      } else if (boxAppModalReq.lat !== undefined && boxAppModalReq.lng !== undefined) {
        commitHistory("Tambah Box APP Tembok");
        setStandaloneBoxApps(prev => [
          ...prev,
          {
            id: `boxapp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            lat: boxAppModalReq.lat!,
            lng: boxAppModalReq.lng!,
            config: { ...tempBoxApp, dudukan: tempBoxApp.dudukan || "Tembok" },
          },
        ]);
      }
    }
    setBoxAppModalReq(null);
  };

  const removeBoxApp = () => {
    if (!boxAppModalReq) return;
    if (boxAppModalReq.kind === "draft-pole" && boxAppModalReq.poleIdx !== undefined) {
      commitHistory("Hapus Box APP");
      setBoxApps(prev => { const next = { ...prev }; delete next[boxAppModalReq.poleIdx!]; return next; });
    } else if (boxAppModalReq.kind === "saved-pole" && boxAppModalReq.layerId !== undefined && boxAppModalReq.poleIdx !== undefined) {
      commitHistory("Hapus Box APP tersimpan");
      setSavedLayers(prev => prev.map(l => {
        if (l.id !== boxAppModalReq.layerId || !l.boxApps) return l;
        const nb = { ...l.boxApps };
        delete nb[boxAppModalReq.poleIdx!];
        return { ...l, boxApps: nb };
      }));
    } else if (boxAppModalReq.kind === "standalone" && boxAppModalReq.standaloneId) {
      commitHistory("Hapus Box APP Tembok");
      setStandaloneBoxApps(prev => prev.filter(b => b.id !== boxAppModalReq.standaloneId));
    }
    setBoxAppModalReq(null);
  };

  const openEditSavedGardu = useCallback((layerId: number, poleIdx: number) => {
    mapRef.current?.closePopup();
    setSelectedGarduIdx(null);
    setSavedGarduTarget({ layerId, poleIdx });
  }, []);

  const openEditNote = (noteId: string) => {
    const found = mapNotes.find(n => n.id === noteId);
    if (!found) return;
    setNoteModalDraft({
      id: found.id,
      lat: found.lat,
      lng: found.lng,
      targetLabel: found.targetLabel,
      text: found.text,
      color: found.color || "amber",
      workType: found.workType || "note",
      works: found.works,
      outletBaru: found.outletBaru,
      rehabInlet: found.rehabInlet,
      rehabPhbtr: found.rehabPhbtr,
      offsetX: found.offsetX ?? DEFAULT_NOTE_OFFSET.offsetX,
      offsetY: found.offsetY ?? DEFAULT_NOTE_OFFSET.offsetY,
    });
  };

  const handleSaveNote = (payload: {
    id?: string;
    lat: number;
    lng: number;
    targetLabel?: string;
    text: string;
    color: MapNoteColor;
    workType: MapNoteWorkType;
    works?: SpecialWorkType[];
    outletBaru?: OutletBaruRabConfig;
    rehabInlet?: RehabInletRabConfig;
    rehabPhbtr?: RehabPhbtrRabConfig;
    offsetX: number;
    offsetY: number;
  }) => {
    const now = Date.now();
    const cleanedTargetLabel = sanitizeNoteTargetLabel(payload.targetLabel);
    if (payload.id) {
      commitHistory("Edit catatan gambar");
      setMapNotes(prev => prev.map(n => n.id === payload.id ? {
        ...n,
        lat: payload.lat,
        lng: payload.lng,
        targetLabel: cleanedTargetLabel,
        text: payload.text,
        color: payload.color,
        workType: payload.workType,
        works: payload.works && payload.works.length > 0 ? payload.works : undefined,
        outletBaru: payload.outletBaru,
        rehabInlet: payload.rehabInlet,
        rehabPhbtr: payload.rehabPhbtr,
        offsetX: payload.offsetX,
        offsetY: payload.offsetY,
        updatedAt: now,
      } : n));
    } else {
      commitHistory(
        payload.workType === "outlet-baru"
          ? "Tambah Outlet Baru"
          : payload.workType === "rehab-inlet"
          ? "Tambah Rehab Inlet"
          : payload.workType === "rehab-phbtr"
          ? "Tambah Rehab PHB TR"
          : "Tambah catatan gambar"
      );
      const newNote: MapNote = {
        id: `note_${now}_${Math.random().toString(36).slice(2, 7)}`,
        lat: payload.lat,
        lng: payload.lng,
        targetLabel: cleanedTargetLabel,
        text: payload.text,
        color: payload.color,
        workType: payload.workType,
        works: payload.works && payload.works.length > 0 ? payload.works : undefined,
        outletBaru: payload.outletBaru,
        rehabInlet: payload.rehabInlet,
        rehabPhbtr: payload.rehabPhbtr,
        offsetX: payload.offsetX,
        offsetY: payload.offsetY,
        author: session?.user?.name || undefined,
        createdAt: now,
        updatedAt: now,
      };
      setMapNotes(prev => [...prev, newNote]);
    }
    setShowMapNotes(true);
    setNoteModalDraft(null);
  };

  const handleDeleteNote = (noteId: string) => {
    commitHistory("Hapus catatan gambar");
    setMapNotes(prev => prev.filter(n => n.id !== noteId));
    setNoteModalDraft(prev => (prev?.id === noteId ? null : prev));
  };

  const handleStartDragNoteOffset = () => {
    commitHistory("Geser box catatan");
  };

  const handleDragNoteOffset = (noteId: string, offsetX: number, offsetY: number) => {
    setMapNotes(prev => prev.map(n => n.id === noteId ? { ...n, offsetX, offsetY, updatedAt: Date.now() } : n));
  };

  const handleMoveNoteAnchor = (noteId: string, lat: number, lng: number) => {
    commitHistory("Pindah titik catatan");
    setMapNotes(prev => prev.map(n => n.id === noteId ? { ...n, lat, lng, targetLabel: "Titik Peta", updatedAt: Date.now() } : n));
  };

  const handleFocusNote = (note: MapNote) => {
    setShowMapNotes(true);
    setFlyZoom(18);
    setFlyTarget([note.lat, note.lng]);
    if (mapRef.current) {
      mapRef.current.flyTo([note.lat, note.lng], Math.max(mapRef.current.getZoom(), 18), { duration: 0.6 });
    }
  };

  const activatePalette = (type: "schoor" | "gardu", subtype: string) => {
    setMode(null); setSelectedGarduIdx(null); setSelectedSchoorIdx(null);
    if (type === "schoor") {
      const jenis = subtype as SchoorConfig["jenis"];
      if (editMode === "schoor" && paletteSchoorJenis === jenis) setEditMode(null);
      else { setPaletteSchoorJenis(jenis); setEditMode("schoor"); }
    } else {
      const jenis = subtype as GarduConfig["jenis"];
      if (editMode === "gardu" && paletteGarduJenis === jenis) setEditMode(null);
      else { 
        setPaletteGarduJenis(jenis); 
        setEditMode("gardu"); 
        if (jenis === "Cantol" && parseInt(paletteGarduTrafo) > 100) {
          setPaletteGarduTrafo("100 kVA");
        }
      }
    }
  };

  // Tulis konstruksi TM Tiang 1 (traves Gardu Portal) ke override tiang, mempertahankan bagian TR
  const applyPole1KtmOverride = (jenis: string, raw: string | undefined): string | undefined => {
    const parsed = parseDualKonstruksiOverride(jenis, raw);
    const tm = garduPole1Ktm || undefined;
    if (isDualSutmSkutr(jenis)) return formatDualKonstruksiOverride(tm, parsed.jtrOverride);
    return tm;
  };
  const shouldWritePole1Ktm = () =>
    tempGardu.jenis === "Portal" && garduPole1Ktm !== garduPole1KtmInitialRef.current;

  const saveGardu = () => {
    if (selectedGarduIdx !== null) {
      commitHistory(`Simpan gardu ${tempGardu.jenis}`);
      setGardus(prev => ({ ...prev, [selectedGarduIdx]: tempGardu }));
      if (shouldWritePole1Ktm() && jenisJaringan.includes("SUTM")) {
        const idx = selectedGarduIdx;
        const jenis = resolveHostJenisJaringan(jenisJaringan);
        setKonstruksiOverrides(prev => {
          const next = { ...prev };
          const v = applyPole1KtmOverride(jenis, prev[idx]);
          if (v === undefined) delete next[idx];
          else next[idx] = v;
          return next;
        });
      }
      setSelectedGarduIdx(null);
    } else if (savedGarduTarget !== null) {
      commitHistory(`Update gardu tersimpan (${tempGardu.jenis})`);
      const writeKtm = shouldWritePole1Ktm();
      setSavedLayers(prev => prev.map(l => {
        if (l.id !== savedGarduTarget.layerId) return l;
        let nextOverrides = l.konstruksiOverrides;
        if (writeKtm && l.jenisJaringan.includes("SUTM")) {
          const idx = savedGarduTarget.poleIdx;
          nextOverrides = { ...(l.konstruksiOverrides || {}) };
          const v = applyPole1KtmOverride(l.jenisJaringan, nextOverrides[idx]);
          if (v === undefined) delete nextOverrides[idx];
          else nextOverrides[idx] = v;
        }
        return {
          ...l,
          konstruksiOverrides: nextOverrides,
          gardus: { ...(l.gardus || {}), [savedGarduTarget.poleIdx]: tempGardu },
        };
      }));
      setSavedGarduTarget(null);
    }
  };
  const removeGardu = () => {
    if (selectedGarduIdx !== null) {
      commitHistory("Hapus gardu");
      const ng = { ...gardus }; delete ng[selectedGarduIdx]; setGardus(ng);
      setSelectedGarduIdx(null);
    } else if (savedGarduTarget !== null) {
      commitHistory("Hapus gardu tersimpan");
      setSavedLayers(prev => prev.map(l => {
        if (l.id !== savedGarduTarget.layerId) return l;
        const ng = { ...(l.gardus || {}) };
        delete ng[savedGarduTarget.poleIdx];
        return { ...l, gardus: ng };
      }));
      setSavedGarduTarget(null);
    }
  };
  const saveSchoor = () => {
    if (selectedSchoorIdx !== null) {
      commitHistory(`Pasang schoor ${tempSchoor.jenis}`);
      setSchoors(prev => ({ ...prev, [selectedSchoorIdx]: tempSchoor }));
      setSchoorDisabled(prev => { const s = new Set(prev); s.delete(selectedSchoorIdx); return s; });
      setSelectedSchoorIdx(null);
    }
  };
  const removeSchoor = () => {
    if (selectedSchoorIdx !== null) {
      commitHistory("Hapus penopang");
      const ns = { ...schoors }; delete ns[selectedSchoorIdx]; setSchoors(ns);
      setSchoorDisabled(prev => new Set(prev).add(selectedSchoorIdx));
      setSelectedSchoorIdx(null);
    }
  };

  // ─── Computed pole data ───────────────────────────────────────────────────
  // Kumulatif jarak per tiang untuk SKUTM (dipakai untuk mark Terminasi/2xTerminasi)
  const skutmCumDists: number[] = [];
  if (jenisJaringan === "SKUTM" && poles.length > 0) {
    skutmCumDists[0] = 0;
    for (let i = 1; i < poles.length; i++) {
      skutmCumDists[i] = skutmCumDists[i - 1] + haversineMeters(poles[i-1][0], poles[i-1][1], poles[i][0], poles[i][1]);
    }
  }

  // Tiang di layer aktif yang merupakan titik sambung (branch/host) ke layer lain
  const activeTargetLayerId = activeEditLayerId ?? ACTIVE_LAYER_ID;
  const activeAllLayersForJtm = useMemo(
    () =>
      poles.length > 0
        ? [...savedLayers, { id: activeTargetLayerId, poles, jenisJaringan, sisipPoles }]
        : savedLayers,
    [savedLayers, poles, activeTargetLayerId, jenisJaringan, sisipPoles]
  );
  const activeResolvedJunctions = useMemo(() => {
    return resolveJunctionSets(activeAllLayersForJtm, junctions);
  }, [activeAllLayersForJtm, junctions]);
  const activeJtmJunctionSets = useMemo(
    () =>
      layerHasJtm(jenisJaringan)
        ? filterJtmJunctionSets(activeTargetLayerId, activeResolvedJunctions.resolvedJunctions, activeAllLayersForJtm)
        : null,
    [jenisJaringan, activeTargetLayerId, activeResolvedJunctions, activeAllLayersForJtm]
  );
  const activeBranchIdxs = new Set<number>();
  const activeHostIdxs = new Set<number>();
  for (const key of activeResolvedJunctions.suppressedKeys) {
    const [lid, pidx] = key.split("-").map(Number);
    if (lid === activeTargetLayerId) activeBranchIdxs.add(pidx);
  }
  for (const key of activeResolvedJunctions.hostKeys) {
    const [lid, pidx] = key.split("-").map(Number);
    if (lid === activeTargetLayerId) activeHostIdxs.add(pidx);
  }

  const poleData = poles.map((pos, idx) => {
    const isLast = idx === poles.length - 1;
    const ptCurrent = turf.point([pos[1], pos[0]]);
    let maxSpan = 0; let angle = 0; let turnSign = 0;
    if (idx < poles.length - 1) maxSpan = Math.max(maxSpan, turf.distance(ptCurrent, turf.point([poles[idx + 1][1], poles[idx + 1][0]]), { units: "meters" }));
    if (idx > 0) maxSpan = Math.max(maxSpan, turf.distance(ptCurrent, turf.point([poles[idx - 1][1], poles[idx - 1][0]]), { units: "meters" }));
    if (idx > 0 && idx < poles.length - 1) {
      const b1 = turf.bearing(turf.point([poles[idx - 1][1], poles[idx - 1][0]]), ptCurrent);
      const b2 = turf.bearing(ptCurrent, turf.point([poles[idx + 1][1], poles[idx + 1][0]]));
      let raw = b2 - b1;
      if (raw > 180) raw -= 360;
      else if (raw <= -180) raw += 360;
      angle = Math.abs(raw);
      turnSign = Math.sign(raw);
    }
    const sisipCfg = sisipPoles[idx];
    const allowJtm = poleSupportsJtm(jenisJaringan, sisipCfg);
    const hasJtrOnPole =
      jenisJaringan !== "SR" && (
        jenisJaringan.includes("SKUTR") ||
        jenisJaringan.includes("Underbuild") ||
        Boolean(sisipCfg && !allowJtm && (jenisJaringan.includes("SUTM") || jenisJaringan === "SKUTM"))
      );

    let jtrTypeShort = ""; let jtrTypeLong = "";
    if (hasJtrOnPole) {
      jtrTypeLong = "Suspension Assy (S)"; jtrTypeShort = "S";
      if (idx === 0) { jtrTypeLong = "Fix Dead End (FDE)"; jtrTypeShort = "FDE"; }
      else if (isLast) { jtrTypeLong = "Bundle End Protect + FDE (BDL+DE)"; jtrTypeShort = "BDL+DE"; }
      else if (angle > 15) { jtrTypeLong = `Large Angle Assy (LA) - Belok ${angle.toFixed(1)}°`; jtrTypeShort = "LA"; }
    }
    let jtmTypeShort = ""; let jtmTypeLong = "";
    const isActiveJtmBranch = activeJtmJunctionSets
      ? activeJtmJunctionSets.branchIdxs.has(idx) || activeJtmJunctionSets.hostIdxs.has(idx)
      : activeBranchIdxs.has(idx) || activeHostIdxs.has(idx);
    if (jenisJaringan.includes("SUTM") && allowJtm) {
      jtmTypeLong = "A1 (Lurus)"; jtmTypeShort = "A1";
      if (isActiveJtmBranch) { jtmTypeLong = "A3 Branch (Tiang Cabang)"; jtmTypeShort = "A3 Branch"; }
      else if (idx === 0 || isLast) { jtmTypeLong = "A3 Pole (Tiang Ujung)"; jtmTypeShort = "A3 Pole"; }
      else {
        if (angle > 30) { jtmTypeLong = `2xA3 (Belok ${angle.toFixed(1)}°)`; jtmTypeShort = "2xA3"; }
        else if (angle >= 10 && angle <= 30) { jtmTypeLong = `A2 (Belok ${angle.toFixed(1)}°)`; jtmTypeShort = "A2"; }
        if ((idx + 1) % 10 === 0) { jtmTypeLong = "A3 (Tiang Tarik)"; jtmTypeShort = "A3"; }
      }
      if (maxSpan >= 70) { jtmTypeLong = "B3 (Span >= 70m)"; jtmTypeShort = "B3"; }
    }
    let kabelTypeShort = ""; let kabelTypeLong = "";
    if (jenisJaringan === "SKTM" || jenisJaringan === "SKTR") {
      if (idx === 0 || isLast) { kabelTypeShort = "TRM"; kabelTypeLong = "Terminasi"; }
      else { kabelTypeShort = "JNT"; kabelTypeLong = "Jointing"; }
    }
    let skutmTypeShort = ""; let skutmTypeLong = "";
    if (jenisJaringan === "SKUTM" && allowJtm) {
      if (idx === 0 || isLast) { skutmTypeShort = "Trm"; skutmTypeLong = "Terminasi"; }
      else {
        const cumDist = skutmCumDists[idx] ?? 0;
        const mod1000 = cumDist % 1000;
        const mod500 = cumDist % 500;
        if (mod1000 < 25 || mod1000 > 975) { skutmTypeShort = "2xTrm"; skutmTypeLong = "2× Terminasi"; }
        else if (mod500 < 25 || mod500 > 475) { skutmTypeShort = "Trm"; skutmTypeLong = "Terminasi"; }
        else if (angle > 75) { skutmTypeShort = "2xTrm"; skutmTypeLong = `2× Terminasi (Belok ${angle.toFixed(1)}°)`; }
        else if (angle > 5) { skutmTypeShort = "LA"; skutmTypeLong = `LA (Belok ${angle.toFixed(1)}°)`; }
        else { skutmTypeShort = "S"; skutmTypeLong = "Suspension (S)"; }
      }
    }
    // Terapkan override konstruksi jika ada (dukung dual SUTM + SKUTR & single layer)
    const rawOverride = konstruksiOverrides[idx];
    if (rawOverride) {
      const parsedOv = parseDualKonstruksiOverride(jenisJaringan, rawOverride);
      if (isDualSutmSkutr(jenisJaringan)) {
        if (allowJtm && parsedOv.jtmOverride) { jtmTypeShort = parsedOv.jtmOverride; jtmTypeLong = parsedOv.jtmOverride; }
        if (parsedOv.jtrOverride) { jtrTypeShort = parsedOv.jtrOverride; jtrTypeLong = parsedOv.jtrOverride; }
      } else {
        if (jenisJaringan.includes("SUTM") && allowJtm) { jtmTypeShort = rawOverride; jtmTypeLong = rawOverride; }
        else if (hasJtrOnPole) { jtrTypeShort = rawOverride; jtrTypeLong = rawOverride; }
        else if (jenisJaringan === "SKUTM" && allowJtm) { skutmTypeShort = rawOverride; skutmTypeLong = rawOverride; }
        else if (jenisJaringan === "SKTM" || jenisJaringan === "SKTR") { kabelTypeShort = rawOverride; kabelTypeLong = rawOverride; }
      }
    }
    return { jtrTypeShort, jtrTypeLong, jtmTypeShort, jtmTypeLong, kabelTypeShort, kabelTypeLong, skutmTypeShort, skutmTypeLong, isGrounded: false, angle, turnSign };
  });

  // Grounding logic (hanya untuk jaringan baru/perluasan, bukan Existing)
  if (poles.length > 0 && !statusJaringan.toLowerCase().includes("exist")) {
    const groundedIndices = computeGroundedIndices(
      poles,
      poleData.map(pd => ({
        short: pd.jtrTypeShort === "S" ? "S" : (pd.jtmTypeShort || pd.jtrTypeShort || pd.skutmTypeShort || pd.kabelTypeShort || ""),
        long: "",
      }))
    );
    groundedIndices.forEach(i => { if (poleData[i]) poleData[i].isGrounded = true; });
  }

  // Effective schoors (auto + manual, manual overrides)
  const effectiveSchoors: Record<number, SchoorConfig> = { ...schoors };
  if (autoSchoor && poles.length > 2) {
    poleData.forEach((pd, idx) => {
      const isEndpoint = idx === 0 || idx === poles.length - 1;
      if (!isEndpoint && pd.angle >= autoSchoorThreshold && !schoors[idx] && !schoorDisabled.has(idx)) {
        // offsetSide >= 0 → tiang di kanan jalan; < 0 → kiri jalan
        // Treck jika bisector menjauhi jalan, Druck jika ke arah jalan
        const autoJenis: SchoorConfig["jenis"] =
          (pd.turnSign > 0) === (offsetSide >= 0) ? "Druck" : "Treck";
        effectiveSchoors[idx] = { jenis: autoJenis };
      }
    });
  }
  const autoSchoorCount = autoSchoor
    ? poleData.filter((pd, idx) => !(idx === 0 || idx === poles.length - 1) && pd.angle >= autoSchoorThreshold && !schoors[idx]).length
    : 0;
  const totalLengthM = line.length > 1
    ? turf.length(turf.lineString(line.map(p => [p[1], p[0]])), { units: "kilometers" }) * 1000
    : 0;
  const savedLayerStats: LayerStat[] = buildUnifiedSavedLayerStats(savedLayers, junctions, groupNames);

  // ─── Prefetch Data Jalan OSM di BBox Jaringan untuk Skematik & Export PDF ──
  useEffect(() => {
    const layersForRoads = [
      ...(poles.length >= 2 ? [{ id: -1, poles, line, offsetSide, jenisJaringan }] : []),
      ...savedLayers,
    ];
    if (layersForRoads.length === 0) {
      setFetchedOsmRoads([]);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const osmRoads = await fetchOsmRoadsForLayers(layersForRoads, 5500);
      if (!cancelled && osmRoads.length > 0) {
        setFetchedOsmRoads(osmRoads);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [savedLayers, poles, line, offsetSide, jenisJaringan]);

  // ─── Mirror State Peta ke LocalStorage untuk Sinkronisasi Skematik ─────────
  useEffect(() => {
    try {
      if (typeof window === "undefined") return;
      const draftLayer = poles.length > 0 ? {
        id: -1,
        label: "Draft Aktif",
        poles,
        line,
        jenisJaringan,
        statusJaringan,
        offsetSide,
        jarakGawang,
        tinggiTiang,
        materialTiang,
        kekuatanTiang,
        posisiTiang,
        konduktorJenis,
        kabelTipe,
        rabCategory: (rabCategory === "AUTO" ? undefined : rabCategory) as any,
        gardus,
        boxApps: Object.keys(boxApps).length > 0 ? boxApps : undefined,
        schoors: effectiveSchoors,
        konstruksiOverrides,
        kondukturUkuran,
        poleData,
      } : null;

      const allLayersForRoads = [
        ...(savedLayers || []),
        ...(draftLayer ? [draftLayer] : []),
      ];
      const syncPayload = {
        projectId: projectId || undefined,
        projectName: projectName || "Proyek Tanpa Judul",
        savedLayers: savedLayers || [],
        draftLayer,
        junctions: junctions || [],
        connections: connections || [],
        mapNotes: mapNotes || [],
        mapAnnotations: mapAnnotations || [],
        standaloneBoxApps: standaloneBoxApps || [],
        roads: buildCombinedMapRoads(allLayersForRoads, fetchedOsmRoads),
        updatedAt: Date.now(),
      };
      localStorage.setItem("spark_map_sync_state", JSON.stringify(syncPayload));
    } catch (e) {
      console.warn("Gagal menyimpan snapshot sinkronisasi peta:", e);
    }
  }, [
    projectId, projectName, savedLayers, poles, line, jenisJaringan, statusJaringan,
    offsetSide, jarakGawang, tinggiTiang, materialTiang, kekuatanTiang, posisiTiang,
    konduktorJenis, kabelTipe, rabCategory, gardus, boxApps, effectiveSchoors, konstruksiOverrides, kondukturUkuran,
    poleData, junctions, connections, mapNotes, mapAnnotations, standaloneBoxApps, fetchedOsmRoads,
  ]);

  // ─── Line color / style ───────────────────────────────────────────────────
  let lineColor = "red"; let lineColor2: string | null = null; let lineColor3: string | null = null;
  let isDashed = false; let isDashed2 = false; let isDashed3 = false;
  let basePoleSize = 17;

  if (jenisJaringan === "SUTM" && statusJaringan === "Existing") {
    lineColor = "black";
  } else if (jenisJaringan === "SKUTR" && statusJaringan === "Existing") {
    lineColor = "black"; isDashed = true;
  } else if (jenisJaringan === "SUTM" && statusJaringan === "Perluasan") {
    lineColor = "blue";
  } else if (jenisJaringan === "SKUTR" && statusJaringan === "Perluasan") {
    lineColor = "blue"; isDashed = true;
  } else if (jenisJaringan === "SR") {
    lineColor = statusJaringan === "Existing" ? "black" : "#0891b2";
    isDashed = true;
  } else if (jenisJaringan === "SUTM + SKUTR" && statusJaringan === "Existing") {
    lineColor = "black"; lineColor2 = "black"; isDashed2 = true;
  } else if (jenisJaringan === "SUTM + SKUTR" && statusJaringan === "Perluasan") {
    lineColor = "blue"; lineColor2 = "darkgreen"; isDashed2 = true;
  } else if (jenisJaringan === SUTM_DOUBLE_CIRCUIT) {
    const tmColor = statusJaringan === "Existing" ? "black" : "blue";
    lineColor = tmColor; lineColor2 = tmColor;
  } else if (jenisJaringan === "SUTM Underbuild (2 Jaringan)" && statusJaringan === "Existing") {
    lineColor = "black"; lineColor2 = "black";
  } else if (jenisJaringan === "SUTM Underbuild (2 Jaringan)" && statusJaringan === "Perluasan") {
    lineColor = "blue"; lineColor2 = "blue";
  } else if (jenisJaringan === "SUTM Underbuild (3 Jaringan)" && statusJaringan === "Existing") {
    lineColor = "black"; lineColor2 = "black"; lineColor3 = "black";
  } else if (jenisJaringan === "SUTM Underbuild (3 Jaringan)" && statusJaringan === "Perluasan") {
    lineColor = "blue"; lineColor2 = "blue"; lineColor3 = "blue";
  } else if (jenisJaringan === "SKUTM" && statusJaringan === "Existing") {
    lineColor = "#6d28d9";
  } else if (jenisJaringan === "SKUTM" && statusJaringan === "Perluasan") {
    lineColor = "#7c3aed";
  } else if (jenisJaringan === "SKTM" && statusJaringan === "Existing") {
    lineColor = "#7c2d12";
  } else if (jenisJaringan === "SKTM" && statusJaringan === "Perluasan") {
    lineColor = "#b45309";
  } else if (jenisJaringan === "SKTR" && statusJaringan === "Existing") {
    lineColor = "#166534";
  } else if (jenisJaringan === "SKTR" && statusJaringan === "Perluasan") {
    lineColor = "#15803d";
  }

  let line2Coords: [number, number][] | null = null;
  let line3Coords: [number, number][] | null = null;
  if (line.length > 1) {
    try {
      const cleanedPts = cleanLineCoordsLngLat(line.map(p => [p[1], p[0]]));
      if (cleanedPts.length >= 2) {
        const lineGeo = turf.lineString(cleanedPts);
        if (lineColor2) {
          const offsetVal = jenisJaringan === "SUTM + SKUTR" ? -0.8 : 3.5;
          line2Coords = safeOffsetLineString(lineGeo, offsetVal).geometry.coordinates.map((p: number[]) => [p[1], p[0]] as [number, number]);
        }
        if (lineColor3) {
          line3Coords = safeOffsetLineString(lineGeo, -3.5).geometry.coordinates.map((p: number[]) => [p[1], p[0]] as [number, number]);
        }
      }
    } catch (e) { console.error("Gagal membuat garis paralel", e); }
  }

  const resolvedProjectTitle = useMemo(() => {
    const trimmed = projectName?.trim() || "";
    const clean =
      trimmed && trimmed !== "Memuat Project..." && trimmed !== "Draft Baru"
        ? trimmed
        : "";
    if (clean) return clean;
    return savedLayers.length > 0
      ? savedLayers.map(l => l.label).join(" + ")
      : `${statusJaringan} ${jenisJaringan}`;
  }, [projectName, savedLayers, statusJaringan, jenisJaringan]);

  const resolveSnapshotLayersAndJunctions = (): {
    effSavedLayers: NetworkLayer[];
    effJunctions: JunctionInfo[];
  } => {
    let effSavedLayers = savedLayers;
    let effJunctions = junctions;

    const hasDraftSnapStart =
      snapStart && (snapStart.isMidLine || (!snapStart.standaloneBoxAppId && snapStart.poleIdx !== undefined && snapStart.poleIdx >= 0));
    const hasDraftSnapEnd =
      snapEnd && (snapEnd.isMidLine || (!snapEnd.standaloneBoxAppId && snapEnd.poleIdx !== undefined && snapEnd.poleIdx >= 0));

    if (poles.length > 0 && (hasDraftSnapStart || hasDraftSnapEnd)) {
      let jSeq = -9000;
      let tmpLayers: NetworkLayer[] = savedLayers.map(l => ({ ...l }));
      let tmpJunctions: JunctionInfo[] = [...junctions];

      if (snapStart && !snapStart.isMidLine && !snapStart.standaloneBoxAppId && snapStart.poleIdx !== undefined && snapStart.poleIdx >= 0) {
        const hl = tmpLayers.find(l => l.id === snapStart.layerId);
        if (hl && hl.poles[snapStart.poleIdx]) {
          tmpJunctions = [
            ...tmpJunctions.filter(j => !(j.branchLayerId === activeTargetLayerId && j.branchPoleIdx === 0)),
            {
              id: jSeq--,
              hostLayerId: snapStart.layerId,
              hostPoleIdx: snapStart.poleIdx,
              branchLayerId: activeTargetLayerId,
              branchPoleIdx: 0,
              hostCoord: hl.poles[snapStart.poleIdx],
            },
          ];
        }
      } else if (snapStart?.isMidLine && startPos) {
        const res = applyMidLineJunction(tmpLayers, tmpJunctions, snapStart, activeTargetLayerId, 0, startPos, jSeq--);
        tmpLayers = res.nextLayers;
        tmpJunctions = res.nextJunctions;
      }

      const endIdx = poles.length - 1;
      if (snapEnd && !snapEnd.isMidLine && !snapEnd.standaloneBoxAppId && snapEnd.poleIdx !== undefined && snapEnd.poleIdx >= 0) {
        const hl = tmpLayers.find(l => l.id === snapEnd.layerId);
        if (hl && hl.poles[snapEnd.poleIdx]) {
          tmpJunctions = [
            ...tmpJunctions.filter(j => !(j.branchLayerId === activeTargetLayerId && j.branchPoleIdx === endIdx)),
            {
              id: jSeq--,
              hostLayerId: snapEnd.layerId,
              hostPoleIdx: snapEnd.poleIdx,
              branchLayerId: activeTargetLayerId,
              branchPoleIdx: endIdx,
              hostCoord: hl.poles[snapEnd.poleIdx],
            },
          ];
        }
      } else if (snapEnd?.isMidLine && endPos) {
        const res = applyMidLineJunction(tmpLayers, tmpJunctions, snapEnd, activeTargetLayerId, endIdx, endPos, jSeq--);
        tmpLayers = res.nextLayers;
        tmpJunctions = res.nextJunctions;
      }

      effSavedLayers = tmpLayers;
      effJunctions = tmpJunctions;
    }

    return { effSavedLayers, effJunctions };
  };

  // ─── Kalkulasi RAB Otomatis (PLN UP3 Kupang KHS 2026) ─────────────────────
  const rabSummary = useMemo(() => {
    if (poles.length === 0 && savedLayers.length === 0 && mapNotes.length === 0 && standaloneBoxApps.length === 0) {
      return {
        items: [],
        bongkarItems: [],
        perbaikanItems: [],
        warnings: [],
        totalJtmItems: 0,
        totalGarduItems: 0,
        totalJtrItems: 0,
        totalVolumeJtm: 0,
        totalVolumeGardu: 0,
        totalVolumeJtr: 0,
        subtotalBahan: 0,
        subtotalUpah: 0,
        subtotalJtm: 0,
        subtotalGardu: 0,
        subtotalJtr: 0,
        subtotalBongkar: 0,
        subtotalPerbaikan: 0,
        grandTotal: 0,
        grandTotalWithBongkarPerbaikan: 0,
        totalItemsWithPrice: 0,
        totalItemsMissingPrice: 0,
      };
    }

    const { effSavedLayers: rabSavedLayers, effJunctions: rabJunctions } = resolveSnapshotLayersAndJunctions();

    const activeDraftForRab = poles.length > 0 ? {
      id: activeTargetLayerId,
      label: saveName.trim() || "Draft Aktif",
      poles,
      line,
      jenisJaringan,
      statusJaringan,
      offsetSide,
      jarakGawang,
      tinggiTiang,
      materialTiang,
      kekuatanTiang,
      posisiTiang,
      konduktorJenis,
      kabelTipe,
      rabCategory: (rabCategory === "AUTO" ? undefined : rabCategory) as any,
      gardus,
      boxApps,
      schoors: effectiveSchoors,
      konstruksiOverrides,
      sisipPoles,
      kondukturUkuran,
      kondukturUkuranTr: isDualSutmSkutr(jenisJaringan) ? kondukturUkuranTr : undefined,
      poleData,
    } : null;

    const allLayersForRab = activeDraftForRab
      ? [...rabSavedLayers, activeDraftForRab]
      : rabSavedLayers;

    const layersForRab = [
      ...(activeDraftForRab ? [(() => {
        const { branchIdxs, hostIdxs } = getLayerJunctionSets(activeTargetLayerId, rabJunctions, allLayersForRab);
        return {
          ...activeDraftForRab,
          jenisJaringan: resolveHostJenisJaringan(activeDraftForRab.jenisJaringan),
          branchTapSpecs: buildBranchTapSpecsForLayer(activeTargetLayerId, allLayersForRab, rabJunctions),
          suppressedBranchIdxs: branchIdxs,
          junctionHostIdxs: hostIdxs,
        };
      })()] : []),
      // Draft "SUTM 2 Sirkit": sirkit TM ke-2 dihitung sebagai Underbuild SUTM sepanjang jalur
      ...(activeDraftForRab && jenisJaringan === SUTM_DOUBLE_CIRCUIT && poles.length >= 2
        ? [
            buildUnderbuildLayer({
              id: -7777,
              hostLayer: {
                id: activeTargetLayerId,
                label: activeDraftForRab.label,
                poles,
                line: line.length >= 2 ? line : poles,
                jarakGawang,
                tinggiTiang,
                materialTiang,
                kekuatanTiang,
              },
              startPoleIdx: 0,
              endPoleIdx: poles.length - 1,
              jenisJaringan: "SUTM",
              statusJaringan: statusJaringan === "Existing" ? "Existing" : "Perluasan",
              kondukturJenis: konduktorJenis,
              kondukturUkuran,
              kabelTipe,
              circuits: 1,
              offsetSide: 4,
              label: "Draft · Sirkit 2 (TM)",
            }),
          ]
        : []),
      ...rabSavedLayers.map(l => {
        const { branchIdxs, hostIdxs } = getLayerJunctionSets(l.id, rabJunctions, allLayersForRab);
        return {
          id: l.id,
          label: l.label,
          poles: l.poles,
          line: l.line,
          jenisJaringan: l.jenisJaringan,
          statusJaringan: l.statusJaringan,
          offsetSide: l.offsetSide,
          jarakGawang: l.jarakGawang,
          tinggiTiang: l.tinggiTiang,
          materialTiang: l.materialTiang,
          kekuatanTiang: l.kekuatanTiang,
          posisiTiang: l.posisiTiang,
          konduktorJenis: l.konduktorJenis,
          kabelTipe: l.kabelTipe,
          rabCategory: l.rabCategory,
          gardus: l.gardus,
          boxApps: l.boxApps,
          schoors: l.schoors,
          konstruksiOverrides: l.konstruksiOverrides,
          sisipPoles: l.sisipPoles,
          underbuildHost: l.underbuildHost,
          upratingSpans: l.upratingSpans,
          branchTapSpecs: buildBranchTapSpecsForLayer(l.id, allLayersForRab, rabJunctions),
          kondukturUkuran: l.kondukturUkuran,
          kondukturUkuranTr: l.kondukturUkuranTr,
          suppressedBranchIdxs: branchIdxs,
          junctionHostIdxs: hostIdxs,
        };
      }),
    ];

    return calculateRabVolumes(layersForRab, {
      includeCommissioning: true,
      includeTestingDocs: true,
      defaultIsolator: "Porcelin",
      mapNotes,
      standaloneBoxApps,
    });
  }, [
    poles, line, jenisJaringan, statusJaringan, offsetSide, jarakGawang,
    tinggiTiang, materialTiang, kekuatanTiang, posisiTiang, konduktorJenis, kabelTipe, rabCategory,
    gardus, boxApps, effectiveSchoors, konstruksiOverrides, sisipPoles, kondukturUkuran, poleData, savedLayers,
    junctions, activeTargetLayerId, saveName, snapStart, snapEnd, startPos, endPos,
    mapNotes, standaloneBoxApps,
  ]);

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="flex h-screen w-full font-sans text-gray-800 overflow-hidden">

      {/* MAP AREA */}
      <div className={`flex-1 min-w-0 relative z-0 ${editMode === "insert" || editMode === "note" || editMode === "underbuild" || editMode === "box-app" || editMode === "outlet-baru" || editMode === "rehab-inlet" || editMode === "rehab-phbtr" ? "cursor-crosshair" : ""}`}>

        {/* ─── Indikator mode sambung aktif (Tugas 1) ─────────────────────── */}
        {/* Banner mengambang di bawah search bar saat user sedang memilih titik koneksi */}
        {connectMode && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001] pointer-events-none
                          bg-orange-500 text-white px-4 py-2 rounded-full shadow-lg
                          font-bold text-xs flex items-center gap-2">
            🔗 {connectFirst ? "Pilih titik ujung kedua untuk disambung" : "Pilih titik ujung jaringan pertama"}
          </div>
        )}

        {/* Banner mode sisip tiang aktif */}
        {editMode === "insert" && !connectMode && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001]
                          bg-indigo-600 text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border border-indigo-400
                          font-bold text-xs flex items-center gap-2.5">
            <span>➕ Mode Sisip Tiang Aktif — Klik bentang jaringan di peta untuk menyisipkan tiang baru</span>
            <button
              type="button"
              onClick={() => setEditMode(null)}
              className="px-2.5 py-0.5 rounded-full bg-white text-indigo-800 hover:bg-indigo-50 text-[11px] font-extrabold cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {/* Banner mode gambar simbol aktif */}
        {annotTool && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001]
                          bg-sky-600 text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border border-sky-400
                          font-bold text-xs flex items-center gap-2.5 max-w-[92vw]">
            <span>
              ✏️ {ANNOT_TOOL_LABELS[annotTool]} —{" "}
              {annotTool === "rect" || annotTool === "ellipse"
                ? "klik sudut pertama lalu sudut berlawanan"
                : annotTool === "fence"
                ? `klik titik-titik pagar (${annotDraft.length} titik), lalu Selesai / Enter / dobel klik`
                : "klik titik awal lalu titik akhir (tahan Shift untuk titik belok)"}
            </span>
            {annotDraft.length >= 2 && (
              <button
                type="button"
                onClick={() => finishAnnotDraft()}
                className="px-2.5 py-0.5 rounded-full bg-white text-sky-800 hover:bg-sky-50 text-[11px] font-extrabold cursor-pointer"
              >
                Selesai
              </button>
            )}
            <button
              type="button"
              onClick={() => { setAnnotTool(null); setAnnotDraft([]); }}
              className="px-2.5 py-0.5 rounded-full bg-sky-800 text-white hover:bg-sky-900 text-[11px] font-extrabold cursor-pointer"
            >
              Batal
            </button>
          </div>
        )}

        {/* Panel atribut simbol peta terpilih */}
        {!annotTool && selectedAnnotId && (() => {
          const ann = mapAnnotations.find(a => a.id === selectedAnnotId);
          if (!ann) return null;
          const isLineKind = ann.kind === "line" || ann.kind === "arrow" || ann.kind === "double-arrow";
          return (
            <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001] bg-white text-slate-800 border border-sky-300 rounded-xl shadow-xl px-3 py-2 text-xs flex items-center gap-2.5 flex-wrap max-w-[94vw]">
              <span className="font-black text-sky-800 uppercase tracking-tight">✏️ {ANNOT_TOOL_LABELS[ann.kind]}</span>
              <input
                type="text"
                value={ann.label || ""}
                onChange={(e) => updateAnnotation(ann.id, { label: e.target.value })}
                placeholder="Teks / keterangan"
                className="px-2 py-1 border border-slate-300 rounded font-semibold text-xs w-40 outline-none focus:border-sky-500"
              />
              {ann.kind !== "fence" && (
                <div className="flex items-center gap-1">
                  {ANNOTATION_STROKE_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => updateAnnotation(ann.id, { color: c }, "Ubah warna simbol")}
                      className={`w-4 h-4 rounded-full border-2 cursor-pointer ${ann.color === c ? "border-amber-400 scale-125" : "border-white"}`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              )}
              <select
                value={ann.weight}
                onChange={(e) => updateAnnotation(ann.id, { weight: parseFloat(e.target.value) || 3 }, "Ubah tebal simbol")}
                className="px-1 py-0.5 border border-slate-300 rounded text-xs font-bold"
                title="Tebal garis"
              >
                {[2, 3, 4, 5, 6, 8].map((w) => <option key={w} value={w}>{w}px</option>)}
              </select>
              {ann.kind !== "fence" && (
                <label className="flex items-center gap-1 font-bold text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!ann.dashed}
                    onChange={(e) => updateAnnotation(ann.id, { dashed: e.target.checked }, "Ubah gaya garis")}
                  />
                  Putus-putus
                </label>
              )}
              {isLineKind && (
                <>
                  <select
                    value={ann.kind}
                    onChange={(e) => updateAnnotation(ann.id, { kind: e.target.value as MapAnnotationKind }, "Ubah jenis panah")}
                    className="px-1 py-0.5 border border-slate-300 rounded text-xs font-bold"
                  >
                    <option value="line">Garis</option>
                    <option value="arrow">Panah</option>
                    <option value="double-arrow">Panah 2 Arah</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => updateAnnotation(ann.id, { points: [...ann.points].reverse() }, "Balik arah panah")}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded font-bold cursor-pointer"
                  >
                    ⇄ Balik
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => deleteAnnotation(ann.id)}
                className="px-2 py-0.5 bg-red-600 hover:bg-red-500 text-white rounded font-bold cursor-pointer"
              >
                🗑️ Hapus
              </button>
              <button
                type="button"
                onClick={() => setSelectedAnnotId(null)}
                className="px-2 py-0.5 bg-slate-200 hover:bg-slate-300 rounded font-bold cursor-pointer"
                title="Tutup (Esc)"
              >
                ✕
              </button>
            </div>
          );
        })()}

        {/* Banner mode catatan aktif */}
        {editMode === "note" && !connectMode && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001]
                          bg-amber-500 text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border border-amber-300
                          font-bold text-xs flex items-center gap-2.5">
            <span>📝 Mode Catatan Aktif — Klik titik atau tiang di peta untuk menaruh box catatan</span>
            <button
              type="button"
              onClick={() => setEditMode(null)}
              className="px-2.5 py-0.5 rounded-full bg-white text-amber-800 hover:bg-amber-50 text-[11px] font-extrabold cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {/* Banner mode Uprating aktif */}
        {editMode === "uprating" && !connectMode && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001]
                          bg-orange-600 text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border border-orange-300
                          font-bold text-xs flex items-center gap-2.5 max-w-[94vw]">
            <span>
              {upratingStartPole
                ? `⬆ Tiang #${upratingStartPole.poleIdx + 1} (${upratingStartPole.label}) dipilih — Klik TIANG AKHIR (boleh di layer existing lain yang tersambung)`
                : "⬆ Mode Uprating — Klik TIANG AWAL pada jaringan EXISTING, lalu TIANG AKHIR"}
            </span>
            <button
              type="button"
              onClick={() => { setUpratingStartPole(null); setEditMode(null); }}
              className="px-2.5 py-0.5 rounded-full bg-white text-orange-800 hover:bg-orange-50 text-[11px] font-extrabold cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {/* Banner mode Underbuild aktif */}
        {editMode === "underbuild" && !connectMode && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001]
                          bg-blue-700 text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border border-blue-400
                          font-bold text-xs flex items-center gap-2.5">
            <span>
              {underbuildStartPole
                ? `🔌 Tiang #${underbuildStartPole.poleIdx + 1} (${underbuildStartPole.label}) dipilih — Klik TIANG AKHIR pada jaringan yang sama`
                : "🔌 Silahkan pilih rentang jaringan yang akan underbuild (Klik Tiang Awal lalu Tiang Akhir)"}
            </span>
            <button
              type="button"
              onClick={() => { setUnderbuildStartPole(null); setEditMode(null); }}
              className="px-2.5 py-0.5 rounded-full bg-white text-blue-800 hover:bg-blue-50 text-[11px] font-extrabold cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {(editMode === "gardu" || editMode === "schoor" || editMode === "konstruksi" || editMode === "delete") && !connectMode && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-[1001] bg-slate-900 text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border border-slate-600 font-bold text-xs flex items-center gap-2.5 max-w-[94vw]">
            <span>
              {editMode === "gardu"
                ? `🏗️ Mode Pasang Gardu (${paletteGarduJenis}) — Klik tiang di peta`
                : editMode === "schoor"
                ? `⚓ Mode Pasang Schoor (${paletteSchoorJenis}) — Klik tiang di peta`
                : editMode === "konstruksi"
                ? "⚙️ Mode Edit Konstruksi — Klik tiang untuk ubah kode konstruksi"
                : "🗑️ Mode Hapus Tiang — Klik tiang di peta untuk menghapus"}
            </span>
            <button
              type="button"
              onClick={() => setEditMode(null)}
              className="px-2.5 py-0.5 rounded-full bg-white text-slate-900 hover:bg-slate-100 text-[11px] font-extrabold cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {(editMode === "box-app" || editMode === "outlet-baru" || editMode === "rehab-inlet" || editMode === "rehab-phbtr") && !connectMode && (
          <div
            className={`absolute top-20 left-1/2 -translate-x-1/2 z-[1001] text-white pl-4 pr-2 py-1.5 rounded-full shadow-lg border font-bold text-xs flex items-center gap-2.5 ${
              editMode === "outlet-baru"
                ? "bg-emerald-600 border-emerald-400"
                : editMode === "rehab-inlet"
                ? "bg-sky-600 border-sky-400"
                : editMode === "rehab-phbtr"
                ? "bg-rose-600 border-rose-400"
                : "bg-blue-600 border-blue-400"
            }`}
          >
            <span>
              {editMode === "box-app"
                ? "📦 Mode Box APP Aktif — Klik tiang untuk APP Tiang, atau klik peta/bangunan untuk APP Tembok"
                : editMode === "outlet-baru"
                ? "⚡ Mode Outlet Baru — Klik gardu atau tiang untuk menambah Outlet/Jurusan Baru (+RAB)"
                : editMode === "rehab-phbtr"
                ? "🔩 Mode Rehab PHB TR — Klik gardu untuk bongkar pasang PHB TR (+RAB)"
                : "🔧 Mode Rehab Inlet — Klik gardu atau tiang untuk menambah Rehab Inlet (+RAB)"}
            </span>
            <button
              type="button"
              onClick={() => setEditMode(null)}
              className="px-2.5 py-0.5 rounded-full bg-white text-slate-800 hover:bg-slate-100 text-[11px] font-extrabold cursor-pointer"
            >
              Selesai
            </button>
          </div>
        )}

        {/* Toast notifikasi saat pilih Underbuild dari Pengaturan Jaringan */}
        {underbuildNotif && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-[2000] pointer-events-none
                          bg-blue-700 text-white px-5 py-3 rounded-full shadow-2xl border border-blue-300
                          font-bold text-sm flex items-center gap-2">
            {underbuildNotif}
          </div>
        )}

        {/* ─── Toast notifikasi sambungan berhasil (Tugas 1) ──────────────── */}
        {/* Muncul 2.5 detik setelah dua jaringan berhasil disambung, lalu hilang otomatis */}
        {connectNotif && (
          <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-[2000] pointer-events-none
                          bg-green-600 text-white px-5 py-3 rounded-full shadow-2xl
                          font-bold text-sm flex items-center gap-2">
            {connectNotif}
          </div>
        )}

        <SearchBar
          searchInput={searchInput} setSearchInput={setSearchInput}
          searchResults={searchResults} isSearching={isSearching} searchError={searchError}
          searchFocused={searchFocused} setSearchFocused={setSearchFocused}
          activeResultIdx={activeResultIdx} setActiveResultIdx={setActiveResultIdx}
          onSelectLocation={handleSelectLocation} onKeyDown={handleSearchKeyDown}
          onClearSearch={clearSearchPin}
          canUndo={history.length > 0} canRedo={redoStack.length > 0}
          onUndo={handleUndo} onRedo={handleRedo}
        />

        {/* Tombol Fokus ke Lokasi GPS User Saat Ini */}
        <button
          type="button"
          onClick={() => locateCurrentUser(true)}
          disabled={isLocatingUser}
          title="Arahkan peta ke lokasi saya saat ini (GPS)"
          className="absolute top-[94px] left-[10px] z-[500] w-[30px] h-[30px] bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-600 border-2 border-black/20 rounded shadow-sm flex items-center justify-center transition-colors cursor-pointer disabled:opacity-60"
        >
          {isLocatingUser ? (
            <span className="w-3.5 h-3.5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          ) : (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
              <circle cx="12" cy="12" r="3" />
              <path strokeLinecap="round" d="M12 2v3m0 14v3M2 12h3m14 0h3" />
              <circle cx="12" cy="12" r="7" strokeOpacity={0.6} />
            </svg>
          )}
        </button>

        {/* Tombol Cepat Mode Catatan di Peta */}
        <button
          type="button"
          onClick={() => toggleEditMode("note")}
          title={editMode === "note" ? "Nonaktifkan Mode Catatan" : "Mode Catatan: klik titik di peta untuk beri box catatan"}
          className={`absolute top-[130px] left-[10px] z-[500] h-[30px] px-2 border-2 rounded shadow-sm flex items-center gap-1 text-[11px] font-bold transition-colors cursor-pointer ${
            editMode === "note"
              ? "bg-amber-500 text-white border-amber-600 shadow-amber-500/30"
              : "bg-white hover:bg-amber-50 text-slate-700 hover:text-amber-700 border-black/20"
          }`}
        >
          <span>📝</span>
          <span className="hidden sm:inline">{editMode === "note" ? "Catatan Aktif" : "Catatan"}</span>
          {mapNotes.length > 0 && (
            <span className={`px-1.5 py-0.2 rounded-full text-[9px] font-extrabold ${
              editMode === "note" ? "bg-white text-amber-700" : "bg-amber-100 text-amber-800"
            }`}>
              {mapNotes.length}
            </span>
          )}
        </button>

        {/* Tombol Cepat Mode Sisip Tiang di Peta */}
        <button
          type="button"
          onClick={() => toggleEditMode("insert")}
          disabled={savedLayers.length === 0 && poles.length < 2}
          title={
            savedLayers.length === 0 && poles.length < 2
              ? "Buat atau simpan jaringan terlebih dahulu untuk menyisipkan tiang"
              : editMode === "insert"
              ? "Nonaktifkan Mode Sisip Tiang"
              : "Mode Sisip Tiang: klik bentang jaringan (termasuk Existing) untuk menyisipkan tiang baru"
          }
          className={`absolute top-[166px] left-[10px] z-[500] h-[30px] px-2 border-2 rounded shadow-sm flex items-center gap-1 text-[11px] font-bold transition-colors ${
            savedLayers.length === 0 && poles.length < 2
              ? "bg-white/70 text-slate-400 border-black/10 cursor-not-allowed"
              : editMode === "insert"
              ? "bg-indigo-600 text-white border-indigo-700 shadow-indigo-500/30 cursor-pointer"
              : "bg-white hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border-black/20 cursor-pointer"
          }`}
        >
          <span>➕</span>
          <span className="hidden sm:inline">{editMode === "insert" ? "Sisip Aktif" : "Sisip"}</span>
        </button>

        {/* Tombol Cepat Gambar Simbol Pendukung (gaya Draw.io) di Peta */}
        <button
          type="button"
          onClick={() => {
            setShowDrawPalette(prev => !prev);
            if (showDrawPalette) { setAnnotTool(null); setAnnotDraft([]); }
          }}
          title="Gambar simbol pendukung: garis, panah, kotak, elips, pagar"
          className={`absolute top-[202px] left-[10px] z-[500] h-[30px] px-2 border-2 rounded shadow-sm flex items-center gap-1 text-[11px] font-bold transition-colors cursor-pointer ${
            showDrawPalette || annotTool
              ? "bg-sky-600 text-white border-sky-700 shadow-sky-500/30"
              : "bg-white hover:bg-sky-50 text-slate-700 hover:text-sky-700 border-black/20"
          }`}
        >
          <span>✏️</span>
          <span className="hidden sm:inline">Gambar</span>
          {mapAnnotations.length > 0 && (
            <span className={`px-1.5 rounded-full text-[9px] font-extrabold ${showDrawPalette || annotTool ? "bg-white text-sky-700" : "bg-sky-100 text-sky-800"}`}>
              {mapAnnotations.length}
            </span>
          )}
        </button>

        {showDrawPalette && (
          <div className="absolute top-[238px] left-[10px] z-[500] bg-white border-2 border-black/20 rounded shadow-md p-1 flex flex-col gap-0.5 w-[118px]">
            {(["line", "arrow", "double-arrow", "rect", "ellipse", "fence"] as MapAnnotationKind[]).map((tool) => (
              <button
                key={tool}
                type="button"
                onClick={() => activateAnnotTool(tool)}
                className={`h-[26px] px-1.5 rounded flex items-center gap-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                  annotTool === tool ? "bg-sky-600 text-white" : "text-slate-700 hover:bg-sky-50"
                }`}
              >
                <svg width="18" height="12" viewBox="0 0 18 12" className="flex-shrink-0">
                  {tool === "line" && <line x1="2" y1="10" x2="16" y2="2" stroke="currentColor" strokeWidth="1.8" />}
                  {tool === "arrow" && (<><line x1="2" y1="10" x2="12" y2="4" stroke="currentColor" strokeWidth="1.8" /><polygon points="16,2 10,3 13,7.6" fill="currentColor" /></>)}
                  {tool === "double-arrow" && (<><line x1="6" y1="8" x2="12" y2="4" stroke="currentColor" strokeWidth="1.8" /><polygon points="16,2 10,3 13,7.6" fill="currentColor" /><polygon points="2,10 8,9 5,4.4" fill="currentColor" /></>)}
                  {tool === "rect" && <rect x="2" y="2" width="14" height="8" rx="1" fill="none" stroke="currentColor" strokeWidth="1.6" />}
                  {tool === "ellipse" && <ellipse cx="9" cy="6" rx="7" ry="4" fill="none" stroke="currentColor" strokeWidth="1.6" />}
                  {tool === "fence" && (<><line x1="1" y1="6" x2="17" y2="6" stroke="#78350f" strokeWidth="3" /><line x1="1" y1="6" x2="17" y2="6" stroke="#fde68a" strokeWidth="1.2" strokeDasharray="3 2" /></>)}
                </svg>
                <span>{ANNOT_TOOL_LABELS[tool]}</span>
              </button>
            ))}
            <div className="h-px bg-slate-200 my-0.5" />
            <button
              type="button"
              onClick={() => setShowMapAnnotations(v => !v)}
              className="h-[24px] px-1.5 rounded flex items-center gap-1 text-[10px] font-bold cursor-pointer text-slate-600 hover:bg-slate-100"
              title={showMapAnnotations ? "Sembunyikan simbol di peta & PDF" : "Tampilkan simbol"}
            >
              <span>{showMapAnnotations ? "👁️" : "🙈"}</span>
              <span>{showMapAnnotations ? "Simbol ON" : "Simbol OFF"}</span>
            </button>
          </div>
        )}

        <MapContainer center={[-0.7893, 113.9213]} zoom={5} maxZoom={22} className="h-full w-full" ref={mapRef}>
          <LayersControl position="topright">
            <LayersControl.BaseLayer checked name="Google Maps (Jalan)">
              <TileLayer url="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}" attribution="&copy; Google Maps" maxNativeZoom={21} maxZoom={22} />
            </LayersControl.BaseLayer>
            <LayersControl.BaseLayer name="Google Hybrid (Satelit + Label)">
              <TileLayer url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}" attribution="&copy; Google Maps" maxNativeZoom={21} maxZoom={22} />
            </LayersControl.BaseLayer>
            <LayersControl.BaseLayer name="Google Satelit Murni">
              <TileLayer url="https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}" attribution="&copy; Google Maps" maxNativeZoom={21} maxZoom={22} />
            </LayersControl.BaseLayer>
          </LayersControl>

          <MapClickHandler
            mode={mode}
            setMode={setMode}
            editMode={editMode}
            handleMapClickForInsert={handleMapClickForInsert}
            handleMapClickForNote={handleMapClickForNote}
            handleMapClickForBoxApp={handleMapClickForBoxApp}
            handleMapClickForSpecialWork={handleMapClickForSpecialWork}
            onSnapClick={handleSnapClick}
          />
          <MapFlyTo target={flyTarget} zoom={flyZoom} />

          {/* ─── Marker Posisi GPS Pengguna Saat Ini ─── */}
          {userLocation && userGpsIcon && (
            <Marker position={userLocation} icon={userGpsIcon} zIndexOffset={1000}>
              <Popup offset={[0, -10]}>
                <div className="text-xs font-semibold text-gray-800 flex items-center gap-1.5 p-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse inline-block"></span>
                  <span>Lokasi Anda Saat Ini</span>
                </div>
              </Popup>
            </Marker>
          )}

          {/* ─── Marker Pin Hasil Pencarian (Google Maps Style) ─── */}
          {searchPin && searchPinIcon && (
            <Marker
              key={`search-pin-${searchPin.lat}-${searchPin.lng}`}
              position={[searchPin.lat, searchPin.lng]}
              icon={searchPinIcon}
              title={searchPin.name || searchPin.displayName}
            >
              <Popup offset={[0, -40]} autoPan={true}>
                <div className="p-1 min-w-[200px] max-w-[260px] text-left">
                  <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-1.5 mb-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-red-500 text-sm leading-none flex-shrink-0">📍</span>
                      <span className="font-bold text-xs text-gray-900 leading-tight truncate">
                        {searchPin.name || searchPin.displayName.split(",")[0]}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearSearchPin();
                      }}
                      className="text-gray-400 hover:text-red-500 w-4 h-4 flex items-center justify-center rounded-full hover:bg-gray-100 transition-colors text-[10px] flex-shrink-0"
                      title="Hapus pin pencarian"
                    >
                      ✕
                    </button>
                  </div>
                  {searchPin.secondary && (
                    <p className="text-[11px] text-gray-600 mb-2 leading-relaxed">
                      {searchPin.secondary}
                    </p>
                  )}
                  <div className="bg-gray-50 border border-gray-200 rounded px-2 py-1 text-[11px] text-gray-600 font-mono flex items-center justify-between mb-2">
                    <span>{searchPin.lat.toFixed(6)}, {searchPin.lng.toFixed(6)}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (typeof navigator !== "undefined" && navigator.clipboard) {
                          navigator.clipboard.writeText(`${searchPin.lat.toFixed(6)}, ${searchPin.lng.toFixed(6)}`);
                        }
                      }}
                      title="Salin Koordinat"
                      className="ml-1 text-gray-400 hover:text-blue-600 transition-colors text-xs"
                    >
                      📋
                    </button>
                  </div>
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearSearchPin();
                      }}
                      className="text-[10px] px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-600 rounded font-semibold transition-colors flex items-center gap-1"
                    >
                      🗑️ Hapus Pin
                    </button>
                  </div>
                </div>
              </Popup>
            </Marker>
          )}

          <MapCenterTracker centerRef={mapCenterRef} />

          <SavedLayersRenderer
            savedLayers={savedLayers} connections={connections} junctions={junctions} poles={poles}
            activeEditLayerId={activeEditLayerId}
            activeDraftLayer={poles.length > 0 ? { id: activeTargetLayerId, poles, jenisJaringan, konstruksiOverrides } : null}
            connectMode={connectMode} connectFirst={connectFirst}
            setConnectFirst={setConnectFirst} setConnectMode={setConnectMode}
            startPos={startPos} endPos={endPos}
            snapStart={snapStart} snapEnd={snapEnd} onLoadLayerForEdit={loadLayerForEdit}
            onConnected={handleConnected}
            onUpdateSchoorRotation={handleUpdateSchoorRotation}
            onUpdateSavedPole={handleUpdateSavedPole}
            onCreateJunction={(hL, hI, bL, bI) => {
              if (bL === -2 && connectFirst?.standaloneBoxAppId) {
                const appMatch = standaloneBoxApps.find(b => b.id === connectFirst.standaloneBoxAppId);
                if (appMatch) {
                  alignPoleToStandaloneBoxApp(hL, hI, appMatch);
                  return;
                }
              }
              handleCreateJunction(hL, hI, bL, bI);
            }}
            dragSource={dragSource}
            dragSnapTarget={dragSnapTarget}
            startDragConn={startDragConn}
            didDragRef={didDragRef}
            highlightedLayerIds={highlightedLayerIds}
            editMode={editMode}
            standaloneBoxApps={standaloneBoxApps}
            drawMode={mode}
            onSnapEndpointClick={(lat, lng, opts) => handleDirectSnapEndpoint(lat, lng, undefined, opts)}
            onPoleEdit={handleSavedPoleEdit}
            onEditKonstruksi={(layerId, poleIdx) => setSelectedKonstruksiSaved({ layerId, poleIdx })}
            onUpdateGarduConfig={handleUpdateGarduConfig}
            onEditSavedGardu={openEditSavedGardu}
            onOpenBoxAppForPole={openBoxAppForPole}
            onAddNoteAt={(lat, lng, targetLabel) => openNewNoteAt(lat, lng, targetLabel)}
            onAddSpecialWorkAt={(workType, lat, lng, targetLabel) => openNewNoteAt(lat, lng, targetLabel, undefined, workType, targetLabel || undefined)}
            onPoleDragEndWithSnap={handleSavedPoleDragEnd}
            onEditSisipPole={handleEditSisipPole}
            onDeleteSavedPole={handleDeleteSavedPole}
            underbuildStartPole={underbuildStartPole}
            onSelectUnderbuildPole={handleSelectUnderbuildPole}
            onSelectUpratingPole={handleSelectUpratingPole}
            onStartUprating={handleStartUpratingFromPole}
            onEditUprating={handleEditUprating}
          />

          <MapNotesRenderer
            notes={mapNotes}
            visible={showMapNotes}
            editMode={editMode}
            connectMode={connectMode}
            onSelectNote={openEditNote}
            onDeleteNote={handleDeleteNote}
            onStartDragOffset={handleStartDragNoteOffset}
            onDragNoteOffset={handleDragNoteOffset}
            onMoveNoteAnchor={handleMoveNoteAnchor}
          />

          <MapAnnotationsLayer
            annotations={mapAnnotations}
            visible={showMapAnnotations}
            activeTool={annotTool}
            draftPoints={annotDraft}
            selectedId={selectedAnnotId}
            onAddDraftPoint={handleAddAnnotPoint}
            onFinishDraft={() => finishAnnotDraft()}
            onSelect={(id) => { setSelectedAnnotId(id); setEditMode(null); }}
            onStartMovePoint={() => commitHistory("Geser titik simbol")}
            onMovePoint={handleMoveAnnotPoint}
          />

          {/* ─── Box APP Mandiri / Tembok di Peta ───────────────────────── */}
          {standaloneBoxApps.map((app) => {
            const cfg = app.config || {};
            const isEx = cfg.status === "Existing";
            const isPd = cfg.status === "Perubahan Daya";
            const borderC = isEx ? "#334155" : isPd ? "#0284c7" : SPARK_ASSET_COLORS.BOX_APP.border;
            const bgC = isEx ? "#e2e8f0" : isPd ? "#e0f2fe" : SPARK_ASSET_COLORS.BOX_APP.bg;
            const accentC = isEx ? "#94a3b8" : isPd ? "#f59e0b" : SPARK_ASSET_COLORS.BOX_APP.accent;
            const textC = isEx ? "#0f172a" : isPd ? "#0369a1" : SPARK_ASSET_COLORS.BOX_APP.text;
            const defaultTxt = isPd
              ? `PD ${cfg.oldKva || "23"} -> ${cfg.kva || "41.5"} kVA`
              : `${cfg.kva || "41.5"} kVA`;
            const labelTxt = cfg.label || defaultTxt;
            const icon = L.divIcon({
              className: "spark-note-interactive bg-transparent border-0",
              html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
                <div style="width:24px;height:20px;background:${bgC};border:2px solid ${borderC};border-radius:4px;box-shadow:0 2px 6px rgba(0,0,0,0.4);display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;">
                  <div style="width:15px;height:4px;background:${accentC};border-radius:1px;margin-bottom:1px;"></div>
                  <span style="font-size:7px;font-weight:900;line-height:1;color:${textC};font-family:sans-serif;">${isPd ? "PD" : "APP"}</span>
                </div>
                <div style="margin-top:2px;font-size:9.5px;font-weight:900;color:${borderC};white-space:nowrap;text-shadow:-1px -1px 0 #fff,1px -1px 0 #fff,-1px 1px 0 #fff,1px 1px 0 #fff;pointer-events:none;">📦 ${labelTxt}</div>
              </div>`,
              iconSize: [24, 20],
              iconAnchor: [12, 10],
            });
            return (
              <Marker
                key={app.id}
                position={[app.lat, app.lng]}
                icon={icon}
                draggable={!mode && !connectMode && (editMode === null || editMode === "box-app")}
                zIndexOffset={650}
                eventHandlers={{
                  click: (e) => {
                    L.DomEvent.stopPropagation(e.originalEvent);
                    if (mode === "start" || mode === "end") {
                      handleDirectSnapEndpoint(app.lat, app.lng, app);
                      return;
                    }
                    if (connectMode) {
                      if (connectFirst && connectFirst.layerId !== -2) {
                        alignPoleToStandaloneBoxApp(connectFirst.layerId, connectFirst.poleIdx, app);
                        setConnectFirst(null);
                        setConnectMode(false);
                        handleConnected();
                      } else {
                        setConnectFirst({
                          layerId: -2,
                          poleIdx: -1,
                          coord: [app.lat, app.lng],
                          standaloneBoxAppId: app.id,
                        });
                        setConnectNotif(`📦 Box APP "${labelTxt}" dipilih — klik tiang ujung SKUTR/SR untuk menyambung!`);
                        setTimeout(() => setConnectNotif(null), 3000);
                      }
                      return;
                    }
                    openEditStandaloneBoxApp(app);
                  },
                  dragend: (e) => {
                    const ll = e.target.getLatLng();
                    commitHistory("Geser posisi Box APP Tembok");
                    setStandaloneBoxApps(prev => prev.map(b => b.id === app.id ? { ...b, lat: ll.lat, lng: ll.lng } : b));
                  },
                }}
              />
            );
          })}

          {/* Active network lines */}
          {line.length > 0 && (
            <Fragment key={`jalur-${lineColor}-${lineColor2}-${lineColor3}-${isDashed}-${jenisJaringan}`}>
              {isKabelTanah ? (
                <>
                  <Polyline positions={line} pathOptions={{ color: lineColor, weight: 8, opacity: 0.9 }} />
                  <Polyline positions={line} pathOptions={{ color: "white", weight: 3, opacity: 0.6, dashArray: "12, 8" }} />
                </>
              ) : (
                <>
                  {jenisJaringan === "SUTM + SKUTR" && line.length > 1 ? (() => {
                    try {
                      const lg = turf.lineString(cleanLineCoordsLngLat(line.map(p => [p[1], p[0]])));
                      const l1 = safeOffsetLineString(lg, 0.8).geometry.coordinates.map((p: number[]) => [p[1], p[0]] as [number, number]);
                      return <Polyline positions={l1} pathOptions={{ color: lineColor, weight: 4, opacity: 0.9 }} />;
                    } catch { return <Polyline positions={line} pathOptions={{ color: lineColor, weight: 4, opacity: 0.9 }} />; }
                  })() : (
                    <Polyline positions={line} pathOptions={{ color: lineColor, weight: 4, opacity: 0.9, dashArray: isDashed ? "8, 8" : undefined }} />
                  )}
                  {lineColor2 && line2Coords && <Polyline positions={line2Coords} pathOptions={{ color: lineColor2, weight: 4, opacity: 1, dashArray: isDashed2 ? "8, 8" : undefined }} />}
                  {lineColor3 && line3Coords && <Polyline positions={line3Coords} pathOptions={{ color: lineColor3, weight: 4, opacity: 1, dashArray: isDashed3 ? "8, 8" : undefined }} />}
                </>
              )}
            </Fragment>
          )}

          {/* Rubber band line saat drag-to-connect aktif */}
          {dragSource && dragMousePos && (
            <Polyline
              positions={[dragSource.pos, dragSnapTarget ? dragSnapTarget.pos : dragMousePos]}
              pathOptions={{
                color: dragSnapTarget ? "#22c55e" : "#f97316",
                weight: 2.5, dashArray: "6,4", opacity: 0.9,
              }}
            />
          )}

          {/* Active poles */}
          {poles.map((pos, idx) => {
            const isLast = idx === poles.length - 1;
            let segmentLabel = null;
            let dist = 0;
            if (!isLast) {
              const pt1 = turf.point([pos[1], pos[0]]);
              const pt2 = turf.point([poles[idx + 1][1], poles[idx + 1][0]]);
              dist = turf.distance(pt1, pt2, { units: "meters" });
              const mid = turf.midpoint(pt1, pt2);
              let displayAngle = turf.bearing(pt1, pt2) - 90;
              if (displayAngle > 90) displayAngle -= 180; else if (displayAngle < -90) displayAngle += 180;
              const labelIcon = L.divIcon({
                className: "bg-transparent border-0",
                html: `<div style="position: absolute; left: 0; top: 0; transform: translate(-50%, -50%) rotate(${displayAngle}deg) translateY(-14px); font-size: 13px; font-weight: 900; color: ${lineColor}; text-shadow: -1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff, 1px 1px 0 #fff; pointer-events: none; white-space: nowrap;">${dist.toFixed(0)} m</div>`,
                iconSize: [0, 0], iconAnchor: [0, 0],
              });
              segmentLabel = <Marker key={`label-${idx}`} position={[mid.geometry.coordinates[1], mid.geometry.coordinates[0]] as [number, number]} icon={labelIcon} interactive={false} />;
            }

            const pData = poleData[idx];
            const gardu = gardus[idx];
            const boxApp = boxApps[idx];
            const schoor = effectiveSchoors[idx];
            const isAutoSchoor = schoor && !schoors[idx];

            // Bisector / perpendicular angle for schoor
            let poleBearing = 0; let bisectorOutwardAngle = 0;
            if (poles.length > 1) {
              const perpAngle = (bearing: number) => bearing + (offsetSide >= 0 ? 90 : -90);
              if (idx === 0) {
                poleBearing = turf.bearing(turf.point([pos[1], pos[0]]), turf.point([poles[1][1], poles[1][0]]));
                bisectorOutwardAngle = perpAngle(poleBearing);
              } else if (isLast) {
                poleBearing = turf.bearing(turf.point([poles[idx - 1][1], poles[idx - 1][0]]), turf.point([pos[1], pos[0]]));
                bisectorOutwardAngle = perpAngle(poleBearing);
              } else {
                poleBearing = turf.bearing(turf.point([poles[idx - 1][1], poles[idx - 1][0]]), turf.point([pos[1], pos[0]]));
                const b1 = turf.bearing(turf.point([pos[1], pos[0]]), turf.point([poles[idx - 1][1], poles[idx - 1][0]])) * (Math.PI / 180);
                const b2 = turf.bearing(turf.point([pos[1], pos[0]]), turf.point([poles[idx + 1][1], poles[idx + 1][0]])) * (Math.PI / 180);
                const vx = Math.sin(b1) + Math.sin(b2); const vy = Math.cos(b1) + Math.cos(b2);
                if (Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01) bisectorOutwardAngle = perpAngle(poleBearing);
                else bisectorOutwardAngle = Math.atan2(vx, vy) * (180 / Math.PI) + 180;
              }
            }

            const activeSisipCfg = sisipPoles[idx];
            const isActiveEndpoint = poles.length === 1 || idx === 0 || isLast;
            const isActiveAtStandaloneApp =
              isActiveEndpoint &&
              !gardu &&
              !activeSisipCfg &&
              standaloneBoxApps.some(
                (app) => haversineMeters(pos[0], pos[1], app.lat, app.lng) <= 2.5
              );
            if (isActiveAtStandaloneApp) {
              return (
                <Fragment key={`pole-group-${idx}-boxapp-ep`}>
                  {segmentLabel}
                </Fragment>
              );
            }
            const isActiveEffectiveExisting =
              (statusJaringan || "").toLowerCase().includes("exist") && !activeSisipCfg;
            const activePoleStyle = getPoleStyle({
              material: activeSisipCfg?.material ?? materialTiang,
              status: activeSisipCfg ? "Perluasan" : statusJaringan,
              isExisting: isActiveEffectiveExisting,
              isLast: isLast && !isActiveEffectiveExisting,
              size: 17,
            });
            const poleSize = activePoleStyle.size;
            const currentPoleBorder = activePoleStyle.border;
            const currentPoleBackground = activePoleStyle.bg;
            const outwardAngleGrounding = poleBearing + (offsetSide > 0 ? 90 : -90);
            const groundingOffset = poleSize / 2 + 9;
            const isArrester = poleSupportsJtm(jenisJaringan, activeSisipCfg);
            const isSkutmTerminasi = jenisJaringan === "SKUTM" && isArrester && (pData.skutmTypeShort === "Trm" || pData.skutmTypeShort === "2xTrm");

            let mapLabelHtml = "";
            if (isKabelTanah) mapLabelHtml = pData.kabelTypeShort || "";
            else if (jenisJaringan === "SKUTM") mapLabelHtml = pData.skutmTypeShort || "";
            else if (pData.jtmTypeShort && pData.jtrTypeShort) mapLabelHtml = `${pData.jtmTypeShort}<br/>${pData.jtrTypeShort}`;
            else mapLabelHtml = `${pData.jtmTypeShort || pData.jtrTypeShort}`;
            if (gardu) {
              const isGrdEx = gardu.status === "Existing";
              const isGrdUp = Boolean(gardu.uprating?.enabled);
              const travesLbl = getPortalTravesLabel(gardu);
              const t2Tag = travesLbl ? ` | ${travesLbl}` : "";
              if (isGrdUp && gardu.uprating) {
                const upTxt = formatGarduUpratingText(
                  gardu.namaGardu,
                  gardu.uprating.trafoLama || gardu.trafo,
                  gardu.uprating.trafoBaru || gardu.trafo
                );
                mapLabelHtml += `<br/><span style="color:#0284c7; font-size:10px; font-weight:800;">${upTxt}<br/>Gardu ${gardu.jenis}${t2Tag}</span>`;
              } else {
                const gClr = isGrdEx ? "#334155" : "#7e22ce";
                const gName = gardu.namaGardu ? `<b>${gardu.namaGardu}</b> · ` : "";
                const gStatus = isGrdEx ? "Eksisting" : "";
                mapLabelHtml += `<br/><span style="color:${gClr}; font-size:10px;">${gName}Gardu ${gardu.jenis}${gStatus ? ` (${gStatus})` : ""}<br/>${gardu.trafo}${t2Tag}</span>`;
              }
            }
            if (boxApp) {
              const isPd = boxApp.status === "Perubahan Daya";
              const isExApp = boxApp.status === "Existing";
              const defaultAppLbl = isPd
                ? `PD ${boxApp.oldKva || "23"} -> ${boxApp.kva || "41.5"} kVA`
                : `APP ${boxApp.kva || "41.5"} kVA`;
              const appLbl = boxApp.label || defaultAppLbl;
              const appClr = isExApp ? "#334155" : isPd ? "#0369a1" : "#1d4ed8";
              mapLabelHtml += `<br/><span style="color:${appClr}; font-size:9.5px; font-weight:800;">📦 ${appLbl}</span>`;
            }
            if (activeSisipCfg && statusJaringan === "Existing") {
              const sTag = `<span style="display:inline-block;margin-top:1px;background:#eef2ff;color:#4338ca;border:1px solid #c7d2fe;border-radius:3px;padding:0 3px;font-size:8px;font-weight:800;">SISIP ${activeSisipCfg.tinggi}m</span>`;
              mapLabelHtml = mapLabelHtml ? `${mapLabelHtml}<br/>${sTag}` : sTag;
            }

            // Gardu & Box APP SVG
            let visualGarduHtml = "";
            if (gardu) {
              visualGarduHtml = buildGarduSvg(gardu, poleSize, currentPoleBorder, activePoleStyle.isLast, isActiveEffectiveExisting);
            }
            const visualBoxAppHtml = boxApp ? buildBoxAppSvg(boxApp, poleSize) : "";

            // Schoor SVG
            let visualSchoorHtml = "";
            if (schoor) {
              // Auto Druck: bisectorOutwardAngle mengarah ke jalan → flip 180° agar pantat juga menjauhi jalan
              const baseRot = schoor.rotation !== undefined ? schoor.rotation : bisectorOutwardAngle;
              const rot = (isAutoSchoor && schoor.jenis === "Druck" && schoor.rotation === undefined)
                ? baseRot + 180
                : baseRot;
              visualSchoorHtml = buildSchoorSvg(schoor, poleSize, rot, isAutoSchoor);
            }

            const isDragSrc = !!dragSource && dragSource.layerId === ACTIVE_LAYER_ID && dragSource.poleIdx === idx && dragSource.isFromActiveLayer;
            const isDragTgt = !!dragSnapTarget && dragSnapTarget.layerId === ACTIVE_LAYER_ID && dragSnapTarget.poleIdx === idx && dragSnapTarget.isFromActiveLayer;
            const activeUbHostId = activeEditLayerId ?? ACTIVE_LAYER_ID;
            const isUbDraftSel = underbuildStartPole?.layerId === activeUbHostId && underbuildStartPole?.poleIdx === idx;
            const ubDraftRingHtml = isUbDraftSel
              ? `<div style="position:absolute;top:-7px;left:-7px;width:${poleSize+14}px;height:${poleSize+14}px;border:3px solid #0d9488;border-radius:50%;box-shadow:0 0 0 3px rgba(13,148,136,0.28);pointer-events:none;z-index:16;"></div>`
              : (editMode === "underbuild" && underbuildStartPole?.layerId === activeUbHostId)
              ? `<div style="position:absolute;top:-5px;left:-5px;width:${poleSize+10}px;height:${poleSize+10}px;border:2px dashed #10b981;border-radius:50%;pointer-events:none;z-index:14;"></div>`
              : "";

            const customPoleIcon = L.divIcon({
              className: "custom-pole-icon",
              html: isDragSrc
                ? `<div style="position:relative;width:${poleSize}px;height:${poleSize}px;">
                     <div style="position:absolute;top:-6px;left:-6px;width:${poleSize+12}px;height:${poleSize+12}px;border:2.5px solid #f97316;border-radius:50%;opacity:0.6;"></div>
                     <div style="width:${poleSize}px;height:${poleSize}px;background:#f97316;border:2px solid white;border-radius:50%;box-shadow:0 2px 6px rgba(0,0,0,0.5);"></div>
                   </div>`
                : isDragTgt
                ? `<div style="position:relative;width:${poleSize}px;height:${poleSize}px;">
                     <div style="position:absolute;top:-8px;left:-8px;width:${poleSize+16}px;height:${poleSize+16}px;border:3px solid #22c55e;border-radius:50%;opacity:0.7;"></div>
                     <div style="width:${poleSize}px;height:${poleSize}px;background:#22c55e;border:2px solid white;border-radius:50%;box-shadow:0 2px 8px rgba(0,0,0,0.5);"></div>
                   </div>`
                : `
                <div style="position: relative; width: ${poleSize}px; height: ${poleSize}px; z-index: 500; cursor: ${editMode === "underbuild" ? "pointer" : "grab"};">
                  ${ubDraftRingHtml}
                  ${visualGarduHtml}
                  ${visualBoxAppHtml}
                  ${visualSchoorHtml}
                  ${(isKabelTanah || isSkutmTerminasi) ? (() => {
                    const isTerminasi = isSkutmTerminasi || idx === 0 || idx === poles.length - 1;
                    const label = isSkutmTerminasi && pData.skutmTypeShort === "2xTrm" ? "2T" : "T";
                    const s = poleSize;
                    if (isTerminasi) {
                      return `<svg width="${s*2}" height="${s*2}" viewBox="-${s} -${s} ${s*2} ${s*2}" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);overflow:visible;z-index:10;">
                        <polygon points="0,-${s*0.85} ${s*0.85},0 0,${s*0.85} -${s*0.85},0" fill="${currentPoleBackground}" stroke="${currentPoleBorder}" stroke-width="${activePoleStyle.borderWidth}"/>
                        <text x="0" y="1" text-anchor="middle" dominant-baseline="middle" font-size="${s*0.5}" font-weight="900" fill="${activePoleStyle.isExisting ? "white" : currentPoleBorder}" font-family="monospace">${label}</text>
                      </svg>`;
                    } else {
                      const r = s * 0.85;
                      const pts = Array.from({ length: 8 }, (_, i) => { const a = (i * 45 - 22.5) * Math.PI / 180; return `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`; }).join(" ");
                      return `<svg width="${s*2}" height="${s*2}" viewBox="-${s} -${s} ${s*2} ${s*2}" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);overflow:visible;z-index:10;">
                        <polygon points="${pts}" fill="${currentPoleBackground}" stroke="${currentPoleBorder}" stroke-width="${activePoleStyle.borderWidth}"/>
                        <text x="0" y="1" text-anchor="middle" dominant-baseline="middle" font-size="${s*0.55}" font-weight="900" fill="${activePoleStyle.isExisting ? "white" : currentPoleBorder}" font-family="monospace">J</text>
                      </svg>`;
                    }
                  })() : `<div style="background: ${currentPoleBackground}; border: ${activePoleStyle.borderWidth}px solid ${currentPoleBorder}; width: 100%; height: 100%; border-radius: 50%; ${activePoleStyle.isLast ? `box-shadow: 0 0 0 2.5px #ff5722, 0 2px 6px rgba(0,0,0,0.5);` : `box-shadow: 0px 2px 4px rgba(0,0,0,0.5);`} position: relative; z-index: 10;"></div>`}
                  ${isSkutmTerminasi ? `
                    <div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(${outwardAngleGrounding}deg) translateY(-${groundingOffset}px); color: black; pointer-events: none; z-index: 5;">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(1px 1px 0px white);"><path d="M12 24v-6"/><path d="M8 18h8"/><path d="M8 14h8"/><path d="M12 14v-4"/><path d="M4 10h16"/><path d="M7 6h10"/><path d="M10 2h4"/></svg>
                    </div>
                  ` : pData.isGrounded ? `
                    <div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(${outwardAngleGrounding}deg) translateY(-${groundingOffset}px); color: black; pointer-events: none; z-index: 5;">
                      ${isArrester
                        ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(1px 1px 0px white);"><path d="M12 24v-6"/><path d="M8 18h8"/><path d="M8 14h8"/><path d="M12 14v-4"/><path d="M4 10h16"/><path d="M7 6h10"/><path d="M10 2h4"/></svg>`
                        : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(1px 1px 0px white);"><path d="M12 24v-10"/><path d="M4 14h16"/><path d="M7 10h10"/><path d="M10 6h4"/></svg>`
                      }
                    </div>
                  ` : ""}
                  ${mapLabelHtml ? `
                    <div style="position: absolute; top: ${poleSize + (gardu && gardu.jenis === "Portal" && gardu.orientasi === "Vertikal" ? 18 : 2)}px; left: 50%; transform: translateX(-50%); font-size: 11px; font-weight: 900; color: #c2410c; text-align: center; line-height: 1.1; text-shadow: -1px -1px 0 #fff, 1px -1px 0 #fff, -1px 1px 0 #fff, 1px 1px 0 #fff; pointer-events: none; white-space: nowrap; z-index: 20;">
                      ${mapLabelHtml}
                    </div>
                  ` : ""}
                </div>
              `,
              iconSize: [poleSize, poleSize],
              iconAnchor: [poleSize / 2, poleSize / 2],
            });

            return (
              <Fragment key={`pole-group-${idx}-${isActiveEffectiveExisting ? "ex" : "new"}-${activePoleStyle.isLast ? "end" : "mid"}`}>
                {segmentLabel}
                <Marker position={pos} icon={customPoleIcon} draggable={editMode === null && !rotatingSchoor && !rotatingGardu && !offsettingGardu}
                  eventHandlers={{
                    mousedown: (e) => {
                      const target = e.originalEvent.target as HTMLElement;
                      if (target.closest('.gardu-rot-handle')) {
                        L.DomEvent.preventDefault(e.originalEvent);
                        L.DomEvent.stopPropagation(e.originalEvent);
                        const rect = (e.originalEvent.target as HTMLElement).closest('.custom-pole-icon')!.getBoundingClientRect();
                        const cx = rect.left + rect.width / 2;
                        const cy = rect.top + rect.height / 2;
                        commitHistory("Rotasi gardu");
                        setRotatingGardu({ poleIdx: idx, cx, cy });
                        return;
                      }
                      if (target.closest('.gardu-drag-handle')) {
                        L.DomEvent.preventDefault(e.originalEvent);
                        L.DomEvent.stopPropagation(e.originalEvent);
                        commitHistory("Geser posisi gardu");
                        const curGardu = gardus[idx];
                        setOffsettingGardu({
                          poleIdx: idx,
                          startX: e.originalEvent.clientX,
                          startY: e.originalEvent.clientY,
                          initOffX: curGardu?.offsetX || 0,
                          initOffY: curGardu?.offsetY || 0,
                        });
                        return;
                      }
                      if (target.closest('.schoor-handle') && editMode !== "delete" && e.originalEvent.button === 0) {
                        L.DomEvent.preventDefault(e.originalEvent);
                        L.DomEvent.stopPropagation(e.originalEvent);
                        const rect = (e.originalEvent.target as HTMLElement).closest('.custom-pole-icon')!.getBoundingClientRect();
                        const cx = rect.left + rect.width / 2;
                        const cy = rect.top + rect.height / 2;
                        schoorRotMovedRef.current = false;
                        setRotatingSchoor({ poleIdx: idx, cx, cy, startX: e.originalEvent.clientX, startY: e.originalEvent.clientY });
                        return;
                      }
                    },
                    click: () => {
                      if (didDragRef.current) { didDragRef.current = false; return; }
                      if (mode === "start" || mode === "end") {
                        handleDirectSnapEndpoint(pos[0], pos[1]);
                        return;
                      }
                      if (connectMode) {
                        if (!connectFirst) {
                          setConnectFirst({ layerId: activeTargetLayerId, poleIdx: idx, coord: pos });
                        } else if (connectFirst.layerId === -2 && connectFirst.standaloneBoxAppId) {
                          const appMatch = standaloneBoxApps.find(b => b.id === connectFirst.standaloneBoxAppId);
                          if (appMatch) alignPoleToStandaloneBoxApp(activeTargetLayerId, idx, appMatch);
                          setConnectFirst(null);
                          setConnectMode(false);
                          handleConnected();
                        } else if (connectFirst.layerId !== activeTargetLayerId || connectFirst.poleIdx !== idx) {
                          handleCreateJunction(activeTargetLayerId, idx, connectFirst.layerId, connectFirst.poleIdx);
                          setConnectFirst(null);
                          setConnectMode(false);
                          handleConnected();
                        }
                        return;
                      }
                      if (editMode === "delete") handleDeletePole(idx);
                      else if (editMode === "gardu") {
                        if (gardus[idx]) setSelectedGarduIdx(idx);
                        else {
                          commitHistory(`Pasang gardu ${paletteGarduJenis}`);
                          setGardus(prev => ({
                            ...prev,
                            [idx]: {
                              jenis: paletteGarduJenis,
                              status: paletteGarduStatus,
                              ...(paletteGarduNama.trim() ? { namaGardu: paletteGarduNama.trim() } : {}),
                              orientasi: paletteGarduOrientasi,
                              trafo: paletteGarduTrafo,
                            },
                          }));
                        }
                      } else if (editMode === "box-app") {
                        openBoxAppForPole(activeEditLayerId ?? ACTIVE_LAYER_ID, idx);
                      } else if (editMode === "outlet-baru" || editMode === "rehab-inlet" || editMode === "rehab-phbtr") {
                        openNewNoteAt(pos[0], pos[1], gardu?.namaGardu, undefined, editMode, gardu?.namaGardu);
                      } else if (editMode === "schoor") {
                        if (schoors[idx] || effectiveSchoors[idx]) setSelectedSchoorIdx(idx);
                        else { commitHistory(`Pasang schoor ${paletteSchoorJenis}`); setSchoors(prev => ({ ...prev, [idx]: { jenis: paletteSchoorJenis, rotation: bisectorOutwardAngle } })); }
                      } else if (editMode === "konstruksi") {
                        setSelectedKonstruksiIdx(idx);
                      } else if (editMode === "note") {
                        openNewNoteAt(pos[0], pos[1], gardu?.namaGardu);
                      } else if (editMode === "underbuild") {
                        handleSelectUnderbuildPole(activeEditLayerId ?? ACTIVE_LAYER_ID, idx);
                      }
                    },
                    dragend: (e) => {
                      if (editMode === null) {
                        handlePoleDrag(
                          idx,
                          [e.target.getLatLng().lat, e.target.getLatLng().lng],
                          () => e.target.setLatLng(L.latLng(pos[0], pos[1]))
                        );
                      }
                    },
                  }}
                >
                  {mode === null && !connectMode && editMode === null && (
                    <Popup>
                      <div className="text-center w-56">
                        <b className="text-[14px] text-blue-700">
                          {isKabelTanah
                            ? (idx === 0 || isLast ? `Terminasi ${idx === 0 ? "Awal" : "Akhir"}` : `Jointing #${idx}`)
                            : (isLast && !(statusJaringan === "Existing" && !sisipPoles[idx]) ? "Tiang Akhir (N)" : `Tiang ${jenisJaringan} #${idx + 1}`)}
                        </b>
                        {idx === 0 && !activeBranchIdxs.has(0) && (
                          <div className="mt-1">
                            <span className="inline-block bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full text-[10px] font-bold">
                              📍 Titik Pengambilan (Start)
                            </span>
                          </div>
                        )}
                        <br />
                        {gardu && (
                          <div className={`p-2 mt-2 border rounded font-bold text-xs shadow-sm ${
                            gardu.uprating?.enabled
                              ? "bg-sky-50 border-sky-300 text-sky-900"
                              : gardu.status === "Existing"
                              ? "bg-slate-100 border-slate-300 text-slate-800"
                              : "bg-purple-100 border-purple-300 text-purple-900"
                          }`}>
                            {gardu.uprating?.enabled
                              ? formatGarduUpratingText(
                                  gardu.namaGardu,
                                  gardu.uprating.trafoLama || gardu.trafo,
                                  gardu.uprating.trafoBaru || gardu.trafo
                                )
                              : `${gardu.namaGardu ? `${gardu.namaGardu} · ` : ""}⚡ GARDU ${gardu.jenis.toUpperCase()} (${gardu.status === "Existing" ? "EKSISTING" : "BARU"}) · ${gardu.trafo}`}
                            {getPortalTravesLabel(gardu) ? ` · ${getPortalTravesLabel(gardu)}` : ""}
                          </div>
                        )}
                        {boxApp && (
                          <div className="bg-blue-50 p-2 mt-2 border border-blue-200 rounded text-blue-900 font-bold text-xs shadow-sm">
                            📦 {boxApp.label || `BOX APP ${boxApp.kva || "41.5"} kVA`} (
                            {boxApp.status === "Existing"
                              ? "Eksisting"
                              : boxApp.status === "Perubahan Daya"
                              ? `Perubahan Daya ${boxApp.oldKva || "23"} -> ${boxApp.kva || "41.5"} kVA`
                              : "Baru"}
                            )
                          </div>
                        )}
                        {schoor && (
                          <div
                            onClick={() => setSelectedSchoorIdx(idx)}
                            className={`p-2 mt-2 border rounded font-bold text-xs shadow-sm cursor-pointer flex items-center justify-between group transition-all ${isAutoSchoor ? "bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100" : "bg-emerald-100 border-emerald-300 text-emerald-900 hover:bg-emerald-200"}`}>
                            <span>
                              ⚓ PENOPANG: {schoor.jenis.toUpperCase()}
                              {isAutoSchoor && <span className="ml-1 bg-emerald-200 text-emerald-700 px-1 rounded text-[10px]">AUTO ⚡</span>}
                            </span>
                            <span className="text-[10px] text-emerald-600 opacity-0 group-hover:opacity-100 transition-opacity font-semibold">✏️ Edit</span>
                          </div>
                        )}
                        <div className="bg-gray-50 p-2.5 rounded-md mt-2 text-left text-xs border border-gray-200 flex flex-col gap-1 shadow-sm">
                          <p><span className="text-gray-500 font-semibold w-16 inline-block">Status</span>: <span className="font-bold">{statusJaringan}</span></p>
                          {!isKabelTanah && <>
                            <p><span className="text-gray-500 font-semibold w-16 inline-block">Material</span>: Tiang {materialTiang}</p>
                            <p><span className="text-gray-500 font-semibold w-16 inline-block">Tinggi</span>: {tinggiTiang} Meter</p>
                          </>}
                          <p><span className="text-gray-500 font-semibold w-16 inline-block">{isKabelTanah ? "Seksi" : "Gawang"}</span>: {isLast ? "Ujung" : dist.toFixed(1) + " m"}</p>
                          {pData.angle > 0 && (
                            <p><span className="text-gray-500 font-semibold w-16 inline-block">Sudut</span>: <span className={pData.angle >= autoSchoorThreshold && autoSchoor ? "text-emerald-700 font-bold" : ""}>{pData.angle.toFixed(1)}°</span></p>
                          )}
                          {!isKabelTanah && <div className="border-t border-gray-200 my-1 pt-1">
                            <p className="text-orange-600 font-bold mb-1">⚙️ Konstruksi Jaringan:</p>
                            <div className="flex flex-col gap-1">
                              {pData.jtmTypeLong && (<div className="bg-blue-100 p-1.5 rounded"><span className="font-bold text-blue-800">TM:</span> {pData.jtmTypeLong}</div>)}
                              {pData.jtrTypeLong && (
                                <div className="bg-orange-100 p-1.5 rounded flex items-center justify-between">
                                  <div><span className="font-bold text-orange-800">TR:</span> {pData.jtrTypeLong}</div>
                                  {pData.isGrounded && (
                                    <span title={isArrester ? "Terpasang Arrester (LA)" : "Terpasang Grounding (Arde)"}>
                                      {isArrester
                                        ? <svg className="w-5 h-5 ml-1 text-black" viewBox="0 0 24 24" fill="none" stroke="black" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><path d="M12 24v-6" /><path d="M8 18h8" /><path d="M8 14h8" /><path d="M12 14v-4" /><path d="M4 10h16" /><path d="M7 6h10" /><path d="M10 2h4" /></svg>
                                        : <svg className="w-5 h-5 ml-1 text-black" viewBox="0 0 24 24" fill="none" stroke="black" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><path d="M12 24v-10" /><path d="M4 14h16" /><path d="M7 10h10" /><path d="M10 6h4" /></svg>
                                      }
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>}
                          {isKabelTanah && (
                            <div className="border-t border-gray-200 my-1 pt-1">
                              <p className="text-amber-700 font-bold mb-1">🔌 Konstruksi SKTM/SKTR:</p>
                              <div className={`p-1.5 rounded text-xs ${idx === 0 || isLast ? "bg-amber-100" : "bg-orange-50"}`}>
                                <span className="font-bold">{idx === 0 || isLast ? "◆ TERMINASI" : "⬡ JOINTING"}</span>
                                <br />{idx === 0 || isLast ? "Sambungan ujung kabel ke peralatan / jaringan overhead" : "Sambungan kabel bawah tanah antar seksi"}
                              </div>
                            </div>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5 justify-center">
                          {(pData.jtmTypeShort || pData.jtrTypeShort || pData.skutmTypeShort || pData.kabelTypeShort || Boolean(gardu)) && (
                            <button
                              onClick={() => {
                                mapRef.current?.closePopup();
                                setSelectedKonstruksiIdx(idx);
                              }}
                              className="text-[11px] bg-orange-500 text-white px-2.5 py-1 rounded-full font-bold hover:bg-orange-600 cursor-pointer"
                            >
                              ✏️ Konstruksi{konstruksiOverrides[idx] ? " (override)" : ""}
                            </button>
                          )}
                          <button
                            onClick={() => {
                              mapRef.current?.closePopup();
                              setSavedGarduTarget(null);
                              setSelectedGarduIdx(idx);
                            }}
                            className="text-[11px] bg-purple-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-purple-700 cursor-pointer"
                          >
                            {gardu ? "🏭 Edit Gardu" : "⚡ +Gardu"}
                          </button>
                          <button
                            onClick={() => openBoxAppForPole(activeEditLayerId ?? ACTIVE_LAYER_ID, idx)}
                            className="text-[11px] bg-sky-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-sky-700 cursor-pointer"
                          >
                            {boxApp ? "📦 Edit APP" : "📦 +Box APP"}
                          </button>
                          <button
                            onClick={() => openNewNoteAt(pos[0], pos[1], gardu?.namaGardu, undefined, "outlet-baru", gardu?.namaGardu)}
                            className="text-[11px] bg-emerald-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-emerald-700 cursor-pointer"
                          >
                            ⚡ +Outlet
                          </button>
                          <button
                            onClick={() => openNewNoteAt(pos[0], pos[1], gardu?.namaGardu, undefined, "rehab-inlet", gardu?.namaGardu)}
                            className="text-[11px] bg-cyan-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-cyan-700 cursor-pointer"
                          >
                            🔧 +Inlet
                          </button>
                          <button
                            onClick={() => openNewNoteAt(pos[0], pos[1], gardu?.namaGardu, undefined, "rehab-phbtr", gardu?.namaGardu)}
                            className="text-[11px] bg-rose-600 text-white px-2.5 py-1 rounded-full font-bold hover:bg-rose-700 cursor-pointer"
                          >
                            🔩 +PHBTR
                          </button>
                          <button
                            onClick={() => openNewNoteAt(pos[0], pos[1], gardu?.namaGardu)}
                            className="text-[11px] bg-amber-500 text-white px-2.5 py-1 rounded-full font-bold hover:bg-amber-600 cursor-pointer"
                          >
                            📝 Catatan
                          </button>
                        </div>
                      </div>
                    </Popup>
                  )}
                </Marker>
              </Fragment>
            );
          })}
        </MapContainer>

      </div>

      {/* SIDEBAR WRAPPER (unclipped agar tombol toggle tetap muncul saat sidebar ditutup / w-0) */}
      <div className="relative flex-shrink-0 flex h-full z-20">

        {/* Toggle button — pinned cleanly to left edge of right sidebar, di luar overflow-hidden */}
        <button
          type="button"
          onClick={() => setSidebarOpen(v => !v)}
          className="absolute top-1/2 -translate-y-1/2 -left-8 z-30 w-8 h-16 bg-gradient-to-b from-blue-600 to-indigo-700 rounded-l-2xl flex items-center justify-center shadow-lg shadow-blue-500/30 hover:from-blue-500 hover:to-indigo-600 transition-all active:scale-95 cursor-pointer group border border-r-0 border-blue-400/30"
          title={sidebarOpen ? "Sembunyikan sidebar" : "Tampilkan sidebar"}
          aria-label={sidebarOpen ? "Sembunyikan sidebar" : "Tampilkan sidebar"}
          aria-expanded={sidebarOpen}
        >
          <svg
            className={`w-4 h-4 text-white transition-transform duration-300 ${sidebarOpen ? "rotate-180" : ""}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        {/* SIDEBAR DRAWER */}
        <div
          className={`flex flex-col transition-all duration-300 ease-in-out ${
            sidebarOpen ? "w-[420px] max-w-[calc(100vw-2rem)]" : "w-0 pointer-events-none"
          } bg-slate-50 shadow-2xl overflow-hidden h-full`}
          aria-hidden={!sidebarOpen}
        >

        <div className="w-[420px] max-w-[calc(100vw-2rem)] flex flex-col overflow-y-auto h-full">

        {/* Branded header */}
        <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-900 px-6 py-5 flex-shrink-0">
          {/* Dot pattern */}
          <div className="absolute inset-0 opacity-[0.07]" style={{backgroundImage:"radial-gradient(circle, white 1px, transparent 1px)", backgroundSize:"20px 20px"}} />
          {/* Glow */}
          <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full bg-blue-500/20 blur-2xl" />
          
          <div className="relative flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-400 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/30">
                <svg viewBox="0 0 32 32" className="w-6 h-6" fill="none">
                  <defs>
                    <linearGradient id="sb-bolt" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#FDE68A"/>
                      <stop offset="100%" stopColor="#F59E0B"/>
                    </linearGradient>
                  </defs>
                  <path d="M18.5 4L10 17.5H16L13.5 28L23 14.5H17L18.5 4Z" fill="url(#sb-bolt)"/>
                </svg>
              </div>
              <div>
                <h1 className="text-2xl font-black text-white tracking-tight leading-none">SPARK</h1>
                <p className="text-blue-300 text-[10px] font-medium mt-0.5 tracking-wide">Sistem Pemetaan Pintar Rencana Kelistrikan</p>
              </div>
            </div>
            
            <div className="flex items-center gap-1.5">
              {/* Mode Skematik Link */}
              <button 
                onClick={() => window.location.href = projectId ? `/schematic?project=${projectId}&from=map` : "/schematic?from=map"}
                className="px-2.5 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer shadow-xs"
                title="Buka Mode Gambar Skematik (Canvas SLD & Kop PLN)"
              >
                📐 Skematik
              </button>

              {/* Dashboard Link */}
              <button 
                onClick={() => window.location.href = "/dashboard"}
                className="px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer"
              >
                📁 Dashboard
              </button>
            </div>
          </div>

          {/* Project Title / Save Section */}
          <div className="relative mt-4 pt-3 border-t border-white/10 flex items-center justify-between gap-2">
            <div className="flex-1 min-w-0">
              {projectId ? (
                <>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    className="w-full bg-transparent text-white font-bold text-sm outline-none border-b border-transparent focus:border-blue-400 pb-0.5"
                    placeholder="Nama Project"
                    title="Edit Nama Project (klik untuk edit)"
                  />
                  <p className="text-[10px] text-slate-400 truncate mt-0.5">Project ID: {projectId}</p>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/30 text-[9px] font-extrabold uppercase">Draft</span>
                    <h2 className="text-white font-bold text-sm truncate">Project Baru</h2>
                  </div>
                  <p className="text-[10px] text-slate-400 mt-0.5">Belum disimpan ke database</p>
                </>
              )}
            </div>
            {projectId ? (
              <button
                onClick={handleSaveProject}
                disabled={isSaving}
                className="px-3.5 py-2 bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-400 hover:to-indigo-500 text-white rounded-lg text-xs font-bold shadow transition-all active:scale-95 disabled:opacity-50 cursor-pointer flex-shrink-0"
              >
                {isSaving ? "Menyimpan..." : "💾 Simpan"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const defaultName =
                    resolvedProjectTitle && resolvedProjectTitle !== `${statusJaringan} ${jenisJaringan}`
                      ? resolvedProjectTitle
                      : "";
                  setDraftSaveName(defaultName);
                  setSaveDraftModalOpen(true);
                }}
                className="px-3 py-2 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white rounded-lg text-xs font-bold shadow transition-all active:scale-95 cursor-pointer flex-shrink-0"
                title="Simpan draft gambar ini ke database sebagai project permanen"
              >
                💾 Simpan Project
              </button>
            )}
          </div>
        </div>

        {/* Sticky Quick Export Bar & Tab Navigation */}
        <div className="bg-white border-b border-slate-200 px-4 pt-3 pb-2.5 flex-shrink-0 space-y-2.5 shadow-xs z-10">
          {/* Quick Export Actions */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setRekapOpen(true)}
              disabled={poles.length === 0 && savedLayers.length === 0}
              className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                poles.length > 0 || savedLayers.length > 0
                  ? "bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 cursor-pointer"
                  : "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              }`}
              title="Lihat rekap tiang & konstruksi"
            >
              <span>📋</span>
              <span>Rekap Tiang</span>
            </button>
            <button
              type="button"
              onClick={handleExportMapPdf}
              disabled={isPdfLoading || (poles.length === 0 && savedLayers.length === 0)}
              className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                poles.length > 0 || savedLayers.length > 0
                  ? isPdfLoading
                    ? "bg-slate-100 text-slate-400 border border-slate-200 cursor-wait"
                    : "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 cursor-pointer"
                  : "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              }`}
              title="Export gambar skematik A4 PDF (Kop PLN)"
            >
              <span>{isPdfLoading ? "⏳" : "📄"}</span>
              <span>{isPdfLoading ? "Membuat PDF..." : "Export PDF"}</span>
            </button>
            <button
              type="button"
              onClick={() => setGisModalOpen(true)}
              disabled={
                poles.length === 0 &&
                savedLayers.length === 0 &&
                mapNotes.length === 0 &&
                mapAnnotations.length === 0 &&
                standaloneBoxApps.length === 0
              }
              className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                poles.length > 0 ||
                savedLayers.length > 0 ||
                mapNotes.length > 0 ||
                mapAnnotations.length > 0 ||
                standaloneBoxApps.length > 0
                  ? "bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 cursor-pointer"
                  : "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              }`}
              title="Export peta ke KML, KMZ, GeoJSON, atau Shapefile (.zip)"
            >
              <span>🌍</span>
              <span>GIS &amp; KML</span>
            </button>
            <button
              type="button"
              onClick={() => setRabModalOpen(true)}
              disabled={poles.length === 0 && savedLayers.length === 0 && mapNotes.length === 0 && standaloneBoxApps.length === 0}
              className={`py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all ${
                poles.length > 0 || savedLayers.length > 0 || mapNotes.length > 0 || standaloneBoxApps.length > 0
                  ? "bg-teal-600 hover:bg-teal-700 text-white shadow-xs cursor-pointer"
                  : "bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              }`}
              title="Export RAB ke template Excel KHS 2026"
            >
              <span>📊</span>
              <span>Excel RAB</span>
            </button>
          </div>

          {/* 3-Tab Workflow Switcher */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button
              type="button"
              onClick={() => setSidebarTab("draw")}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer ${
                sidebarTab === "draw"
                  ? "bg-white text-blue-700 shadow-xs ring-1 ring-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>⚡</span>
              <span>Gambar</span>
              {savedLayers.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-blue-100 text-blue-700 text-[9px] font-extrabold">
                  {savedLayers.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab("edit")}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer relative ${
                sidebarTab === "edit"
                  ? "bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>🧩</span>
              <span>Edit &amp; Aset</span>
              {(editMode !== null || connectMode) && (
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab("rab")}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer ${
                sidebarTab === "rab"
                  ? "bg-white text-emerald-700 shadow-xs ring-1 ring-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <span>💰</span>
              <span>RAB</span>
              {rabSummary.items.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-emerald-100 text-emerald-700 text-[9px] font-extrabold">
                  {rabSummary.items.length}
                </span>
              )}
            </button>
          </div>

          {/* Active Mode Indicator inside Sidebar */}
          {(mode !== null || editMode !== null || connectMode || annotTool !== null) && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px]">
              <span className="font-bold text-amber-900 truncate">
                {mode === "start"
                  ? "📍 Pilih Titik Awal di peta"
                  : mode === "end"
                  ? "🏁 Pilih Titik Akhir di peta"
                  : connectMode
                  ? "🔗 Mode Sambungkan Jaringan"
                  : annotTool
                  ? `✏️ Gambar ${ANNOT_TOOL_LABELS[annotTool]}`
                  : editMode === "gardu"
                  ? `🏗️ Pasang Gardu (${paletteGarduJenis})`
                  : editMode === "schoor"
                  ? `⚓ Pasang Schoor (${paletteSchoorJenis})`
                  : editMode === "konstruksi"
                  ? "⚙️ Edit Konstruksi Tiang"
                  : editMode === "insert"
                  ? "➕ Mode Sisip Tiang"
                  : editMode === "delete"
                  ? "🗑️ Mode Hapus Tiang"
                  : editMode === "box-app"
                  ? "📦 Mode Box APP"
                  : editMode === "note"
                  ? "📝 Mode Catatan Peta"
                  : editMode === "underbuild"
                  ? "🔌 Pilih Rentang Underbuild"
                  : editMode === "uprating"
                  ? "⬆ Mode Uprating Jaringan"
                  : "⚡ Pekerjaan Khusus RAB aktif"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMode(null);
                  setEditMode(null);
                  setConnectMode(false);
                  setConnectFirst(null);
                  setUnderbuildStartPole(null);
                  setUpratingStartPole(null);
                  setAnnotTool(null);
                  setAnnotDraft([]);
                }}
                className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-extrabold cursor-pointer flex-shrink-0"
              >
                Selesai
              </button>
            </div>
          )}
        </div>

        <div className="p-4 flex flex-col gap-4 flex-1">

        {sidebarTab === "draw" && (
          <>
            <NetworkSettings
              jenisJaringan={jenisJaringan} setJenisJaringan={handleJenisJaringanChange}
              statusJaringan={statusJaringan} setStatusJaringan={setStatusJaringan}
              isUpratingMode={editMode === "uprating"}
              jarakGawang={jarakGawang} setJarakGawang={setJarakGawang}
              tinggiTiang={tinggiTiang} setTinggiTiang={setTinggiTiang}
              materialTiang={materialTiang} setMaterialTiang={setMaterialTiang}
              kekuatanTiang={kekuatanTiang} setKekuatanTiang={setKekuatanTiang}
              posisiTiang={posisiTiang} setPosisiTiang={setPosisiTiang}
              konduktorJenis={konduktorJenis} setKonduktorJenis={setKonduktorJenis}
              rabCategory={rabCategory} setRabCategory={setRabCategory}
              offsetSide={offsetSide} setOffsetSide={setOffsetSide}
              isKabelTanah={isKabelTanah}
              kondukturUkuran={kondukturUkuran} setKondukturUkuran={setKondukturUkuran}
              kondukturUkuranTr={kondukturUkuranTr} setKondukturUkuranTr={setKondukturUkuranTr}
              kabelTipe={kabelTipe} setKabelTipe={setKabelTipe}
              isUnderbuildMode={isUnderbuildMode}
              onStatusSelectionChange={handleStatusSelectionChange}
              isUnderbuildPickerActive={editMode === "underbuild"}
              onStartUnderbuildPicker={() => activateUnderbuildMode(savedLayers)}
            />

            <TentikanTitikCard
              mode={mode}
              hasStartPos={Boolean(startPos)}
              startCoord={startPos}
              hasEndPos={Boolean(endPos)}
              endCoord={endPos}
              snapStart={snapStart}
              snapEnd={snapEnd}
              isUnderbuildSelected={isUnderbuildMode}
              onPickUnderbuildSpan={() => activateUnderbuildMode(savedLayers)}
              onSetStart={() => { setMode("start"); setEditMode(null); }}
              onSetEnd={() => {
                if (!startPos) {
                  alert("Wajib tentukan Titik Awal (Start) terlebih dahulu!");
                  setMode("start");
                  setEditMode(null);
                  return;
                }
                setMode("end");
                setEditMode(null);
              }}
              onClearStart={() => {
                setStartPos(null);
                setSnapStart(null);
                if (mode === "end") setMode(null);
              }}
              onClearEnd={() => {
                setEndPos(null);
                setSnapEnd(null);
              }}
            />

            <ExecCard
              routingMode={routingMode} setRoutingMode={setRoutingMode}
              isLoading={isLoading}
              hasStartPos={Boolean(startPos)}
              hasEndPos={Boolean(endPos)}
              onGenerate={handleGenerate} onClear={handleClear}
            />

            {junctions.length > 0 && (
              <div className="rounded-2xl overflow-hidden shadow-sm border border-violet-200">
                <div className="bg-gradient-to-r from-violet-600 to-purple-700 px-4 py-2.5 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-white text-base">⑂</span>
                    <div>
                      <p className="text-white font-bold text-xs">{junctions.length} Junction Aktif</p>
                      <p className="text-violet-200 text-[10px]">Tiang tergabung secara topologis</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setJunctions([])}
                    className="w-6 h-6 rounded-full bg-white/20 hover:bg-red-400/60 text-white text-[10px] font-bold flex items-center justify-center transition-colors cursor-pointer"
                    title="Hapus semua junction"
                  >✕</button>
                </div>
              </div>
            )}

            <LayerManager
              savedLayers={savedLayers} junctions={junctions} poles={poles}
              jenisJaringan={jenisJaringan} statusJaringan={statusJaringan}
              activeEditLayerId={activeEditLayerId}
              saveName={saveName} setSaveName={setSaveName}
              groupNames={groupNames}
              onLoadLayer={loadLayerForEdit}
              onDeleteLayer={handleDeleteLayer}
              onDeleteGroup={handleDeleteGroup}
              onSave={() => saveCurrentAsLayer()}
              onRenameLayer={handleRenameLayer}
              onRenameGroup={handleRenameGroup}
              onMergeGroup={handleMergeGroup}
              highlightedLayerIds={highlightedLayerIds}
              onSetHighlightedLayerIds={setHighlightedLayerIds}
              onEditUnderbuild={handleOpenEditUnderbuild}
              onBulkChangeMaterial={handleBulkChangeMaterial}
            />
          </>
        )}

        {sidebarTab === "edit" && (
          <>
            <ComponentPalette
              poles={poles} editMode={editMode} isKabelTanah={isKabelTanah}
              paletteGarduJenis={paletteGarduJenis} paletteGarduTrafo={paletteGarduTrafo}
              setPaletteGarduTrafo={setPaletteGarduTrafo}
              paletteGarduStatus={paletteGarduStatus} setPaletteGarduStatus={setPaletteGarduStatus}
              paletteGarduNama={paletteGarduNama} setPaletteGarduNama={setPaletteGarduNama}
              paletteGarduOrientasi={paletteGarduOrientasi}
              setPaletteGarduOrientasi={setPaletteGarduOrientasi} trafoOptions={trafoOptions}
              paletteSchoorJenis={paletteSchoorJenis}
              savedLayers={savedLayers} connections={connections} connectMode={connectMode}
              connectFirst={connectFirst} setConnections={setConnections}
              setConnectMode={setConnectMode} setConnectFirst={setConnectFirst}
              activatePalette={activatePalette} toggleEditMode={toggleEditMode}
              highlightedLayerIds={highlightedLayerIds}
            />

            {!isKabelTanah && (
              <AutoSchoorCard
                autoSchoor={autoSchoor} setAutoSchoor={setAutoSchoor}
                autoSchoorThreshold={autoSchoorThreshold} setAutoSchoorThreshold={setAutoSchoorThreshold}
                autoSchoorCount={autoSchoorCount} polesLength={poles.length}
              />
            )}

            <NoteSidebarCard
              notes={mapNotes}
              isNoteMode={editMode === "note"}
              showNotes={showMapNotes}
              showSpecialWorkButtons={false}
              onToggleNoteMode={() => toggleEditMode("note")}
              onToggleShowNotes={() => setShowMapNotes(v => !v)}
              onFocusNote={handleFocusNote}
              onEditNote={(note) => openEditNote(note.id)}
              onDeleteNote={handleDeleteNote}
            />
          </>
        )}

        {sidebarTab === "rab" && (
          <>
            <div className="rounded-2xl bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">Estimasi Total RAB</p>
                  <p className="text-lg font-black text-emerald-950">{formatRupiah(rabSummary.grandTotal)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setRekapOpen(true)}
                  disabled={poles.length === 0 && savedLayers.length === 0}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-sky-50 text-sky-700 border border-sky-200 shadow-xs transition cursor-pointer disabled:opacity-40"
                >
                  📋 Rekap Tiang
                </button>
              </div>
              <button
                type="button"
                onClick={() => setRabModalOpen(true)}
                disabled={poles.length === 0 && savedLayers.length === 0 && mapNotes.length === 0 && standaloneBoxApps.length === 0}
                className={`w-full py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm ${
                  poles.length > 0 || savedLayers.length > 0 || mapNotes.length > 0 || standaloneBoxApps.length > 0
                    ? "text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 cursor-pointer"
                    : "text-slate-400 bg-slate-100 border border-slate-200 cursor-not-allowed"
                }`}
              >
                <span>📊</span>
                <span>Ekspor RAB Excel (KHS 2026)</span>
              </button>
            </div>

            <RabSummaryPanel
              rabSummary={rabSummary}
              onOpenExportModal={() => setRabModalOpen(true)}
            />
          </>
        )}
        </div>{/* end p-4 inner */}
        </div>{/* end w-[420px] scroll */}
        </div>{/* end sidebar */}
      </div>{/* end sidebar wrapper */}

      {/* ─── Global Modals (Root Level, Escapes Map & Sidebar Stacking Context) ─── */}
      <RekapModal
        open={rekapOpen} onClose={() => setRekapOpen(false)}
        poles={poles} poleData={poleData}
        effectiveSchoors={effectiveSchoors} gardus={gardus}
        jenisJaringan={jenisJaringan} statusJaringan={statusJaringan}
        totalLengthM={totalLengthM}
        tinggiTiang={tinggiTiang} materialTiang={materialTiang} jarakGawang={jarakGawang}
        kondukturUkuran={kondukturUkuran}
        activeBranchCount={activeBranchIdxs.size}
        activeBranchIdxs={activeBranchIdxs}
        savedLayerStats={savedLayerStats}
        rabSummary={rabSummary}
      />

      <RabExportModal
        open={rabModalOpen}
        onClose={() => setRabModalOpen(false)}
        rabSummary={rabSummary}
        projectName={resolvedProjectTitle}
      />

      <GisExportModal
        open={gisModalOpen}
        onClose={() => setGisModalOpen(false)}
        projectTitle={resolvedProjectTitle}
        hasActiveDraft={poles.length > 0}
        buildInput={buildGisExportInput}
      />

      {(selectedGarduIdx !== null || savedGarduTarget !== null) && (() => {
        const gIdx = selectedGarduIdx !== null ? selectedGarduIdx : savedGarduTarget!.poleIdx;
        const gMap =
          selectedGarduIdx !== null
            ? gardus
            : savedLayers.find(l => l.id === savedGarduTarget!.layerId)?.gardus || {};
        const gCoord =
          selectedGarduIdx !== null
            ? poles[gIdx]
            : savedLayers.find(l => l.id === savedGarduTarget!.layerId)?.poles[gIdx];
        const launchQuickWork = (wt: "outlet-baru" | "rehab-inlet" | "rehab-phbtr", gName: string) => {
          saveGardu();
          if (gCoord) {
            openNewNoteAt(gCoord[0], gCoord[1], gName, undefined, wt, gName);
          }
        };
        return (
          <GarduModal
            selectedGarduIdx={gIdx}
            gardus={gMap}
            tempGardu={tempGardu}
            setTempGardu={setTempGardu}
            trafoOptions={trafoOptions}
            onSave={saveGardu}
            onRemove={removeGardu}
            onClose={() => { setSelectedGarduIdx(null); setSavedGarduTarget(null); }}
            onQuickAddOutletBaru={(gName) => launchQuickWork("outlet-baru", gName)}
            onQuickAddRehabInlet={(gName) => launchQuickWork("rehab-inlet", gName)}
            onQuickAddRehabPhbtr={(gName) => launchQuickWork("rehab-phbtr", gName)}
            showTravesTm={
              selectedGarduIdx !== null
                ? jenisJaringan.includes("SUTM")
                : Boolean(savedLayers.find(l => l.id === savedGarduTarget!.layerId)?.jenisJaringan.includes("SUTM"))
            }
            pole1Konstruksi={garduPole1Ktm}
            onChangePole1Konstruksi={setGarduPole1Ktm}
            branchConnections={
              gCoord
                ? findBranchesAtGardu(
                    savedLayers,
                    selectedGarduIdx !== null ? (activeEditLayerId ?? ACTIVE_LAYER_ID) : savedGarduTarget!.layerId,
                    gCoord
                  )
                : []
            }
            onSetBranchTiang={(layerId, end, tiang2) => {
              commitHistory(`Titik sambung gardu portal: ${tiang2 ? "Tiang 2" : "Tiang 1"}`);
              setSavedLayers(prev =>
                prev.map(l =>
                  l.id === layerId ? { ...l, garduTiang2: { ...(l.garduTiang2 || {}), [end]: tiang2 } } : l
                )
              );
            }}
          />
        );
      })()}

      {upratingModalReq && (() => {
        const segs = upratingModalReq.segments
          .map(s => {
            const host = savedLayers.find(l => l.id === s.hostLayerId);
            return host ? { host, startIdx: s.startIdx, endIdx: s.endIdx, sharedIdx: s.sharedIdx } : null;
          })
          .filter((s): s is NonNullable<typeof s> => s !== null);
        if (segs.length === 0) return null;
        const editSpan = upratingModalReq.spanId
          ? savedLayers.flatMap(l => l.upratingSpans || []).find(s => s.id === upratingModalReq.spanId)
          : undefined;
        return (
          <UpratingModal
            key={`${upratingModalReq.spanId || "new"}-${upratingModalReq.segments.map(s => `${s.hostLayerId}:${s.startIdx}-${s.endIdx}`).join("|")}`}
            segments={segs}
            span={editSpan}
            onSave={handleSaveUprating}
            onDelete={handleDeleteUprating}
            onClose={() => setUpratingModalReq(null)}
          />
        );
      })()}

      {boxAppModalReq && (
        <BoxAppModal
          title={boxAppModalReq.kind === "standalone" ? "Setup Box APP Tembok / Mandiri" : "Setup Box APP di Tiang"}
          targetLabel={boxAppModalReq.targetLabel}
          poleMaterial={boxAppModalReq.poleMaterial}
          poleTinggi={boxAppModalReq.poleTinggi}
          poleKekuatan={boxAppModalReq.poleKekuatan}
          allowTembokOnly={boxAppModalReq.kind === "standalone"}
          hasExisting={boxAppModalReq.hasExisting}
          tempBoxApp={tempBoxApp}
          setTempBoxApp={setTempBoxApp}
          onSave={saveBoxApp}
          onRemove={removeBoxApp}
          onClose={() => setBoxAppModalReq(null)}
        />
      )}

      {selectedSchoorIdx !== null && (
        <SchoorModal
          selectedSchoorIdx={selectedSchoorIdx} schoors={schoors} tempSchoor={tempSchoor}
          setTempSchoor={setTempSchoor} poleData={poleData} autoSchoor={autoSchoor}
          autoSchoorThreshold={autoSchoorThreshold}
          onSave={saveSchoor} onRemove={removeSchoor} onClose={() => setSelectedSchoorIdx(null)}
        />
      )}

      {/* Modal edit konstruksi — draft & saved layer beserta seluruh jaringan terafiliasi */}
      {(selectedKonstruksiIdx !== null || selectedKonstruksiSaved !== null) && (() => {
        const isDraftTarget = selectedKonstruksiIdx !== null;
        const targetLayerId = isDraftTarget ? activeTargetLayerId : selectedKonstruksiSaved!.layerId;
        const targetPoleIdx = isDraftTarget ? selectedKonstruksiIdx! : selectedKonstruksiSaved!.poleIdx;

        const allLayersForModal = [
          ...(poles.length > 0
            ? [{
                id: activeTargetLayerId,
                label: saveName.trim() || `Draft ${jenisJaringan}`,
                poles,
                jenisJaringan,
                statusJaringan,
                konstruksiOverrides,
                gardus,
                sisipPoles,
              }]
            : []),
          ...savedLayers.filter(l => !(poles.length > 0 && l.id === activeTargetLayerId)),
        ];

        const extraSnapJunctions = [
          ...activeResolvedJunctions.resolvedJunctions,
          ...(poles.length > 0 && snapStart && !snapStart.isMidLine && snapStart.poleIdx !== undefined
            ? [{ hostLayerId: snapStart.layerId, hostPoleIdx: snapStart.poleIdx, branchLayerId: activeTargetLayerId, branchPoleIdx: 0 }]
            : []),
          ...(poles.length > 0 && snapEnd && !snapEnd.isMidLine && snapEnd.poleIdx !== undefined
            ? [{ hostLayerId: snapEnd.layerId, hostPoleIdx: snapEnd.poleIdx, branchLayerId: activeTargetLayerId, branchPoleIdx: poles.length - 1 }]
            : []),
        ];

        const modalEntries = buildAffiliatedKonstruksiEntries({
          targetLayerId,
          targetPoleIdx,
          allLayers: allLayersForModal,
          resolvedJunctions: extraSnapJunctions,
        });
        if (modalEntries.length === 0) return null;

        const targetLayerObj = allLayersForModal.find(l => l.id === targetLayerId);
        const poleTitle = targetLayerObj
          ? `${targetLayerObj.label} • Tiang #${targetPoleIdx + 1} (${modalEntries.length} konstruksi)`
          : undefined;

        const closeKonstruksiModal = () => {
          setSelectedKonstruksiIdx(null);
          setSelectedKonstruksiSaved(null);
        };

        return (
          <KonstruksiModal
            poleTitle={poleTitle}
            entries={modalEntries}
            onSave={(valuesByKey) => {
              const updatesByLayerId = buildUpdatedOverridesPerLayer(modalEntries, valuesByKey);
              const pole2UpdatesByLayerId = extractGarduPole2UpdatesPerLayer(modalEntries, valuesByKey);
              commitHistory(`Edit konstruksi tiang #${targetPoleIdx + 1}`);

              if (poles.length > 0 && updatesByLayerId.has(activeTargetLayerId)) {
                const draftUpdates = updatesByLayerId.get(activeTargetLayerId)!;
                setKonstruksiOverrides(prev => {
                  const next = { ...prev };
                  Object.entries(draftUpdates).forEach(([idxStr, val]) => {
                    const i = Number(idxStr);
                    if (val === undefined) delete next[i];
                    else next[i] = val;
                  });
                  return next;
                });
              }

              if (poles.length > 0 && pole2UpdatesByLayerId.has(activeTargetLayerId)) {
                const p2Updates = pole2UpdatesByLayerId.get(activeTargetLayerId)!;
                setGardus(prev => {
                  const next = { ...prev };
                  Object.entries(p2Updates).forEach(([idxStr, val]) => {
                    const i = Number(idxStr);
                    if (!next[i]) return;
                    next[i] = { ...next[i], pole2Konstruksi: val };
                  });
                  return next;
                });
              }

              const touchedSavedLayerIds = new Set<number>([
                ...Array.from(updatesByLayerId.keys()),
                ...Array.from(pole2UpdatesByLayerId.keys()),
              ]);
              const hasSavedUpdates = Array.from(touchedSavedLayerIds).some(
                id => !(poles.length > 0 && id === activeTargetLayerId) || savedLayers.some(l => l.id === id)
              );
              if (hasSavedUpdates) {
                setSavedLayers(prev => prev.map(l => {
                  const upd = updatesByLayerId.get(l.id);
                  const p2Upd = pole2UpdatesByLayerId.get(l.id);
                  if (!upd && !p2Upd) return l;
                  let nextOverrides = l.konstruksiOverrides;
                  if (upd) {
                    nextOverrides = { ...(l.konstruksiOverrides ?? {}) };
                    Object.entries(upd).forEach(([idxStr, val]) => {
                      const i = Number(idxStr);
                      if (val === undefined) delete nextOverrides![i];
                      else nextOverrides![i] = val;
                    });
                  }
                  let nextGardus = l.gardus;
                  if (p2Upd && l.gardus) {
                    nextGardus = { ...l.gardus };
                    Object.entries(p2Upd).forEach(([idxStr, val]) => {
                      const i = Number(idxStr);
                      if (nextGardus![i]) {
                        nextGardus![i] = { ...nextGardus![i], pole2Konstruksi: val };
                      }
                    });
                  }
                  return {
                    ...l,
                    ...(nextOverrides !== undefined ? { konstruksiOverrides: nextOverrides } : {}),
                    ...(nextGardus !== undefined ? { gardus: nextGardus } : {}),
                  };
                }));
              }

              closeKonstruksiModal();
            }}
            onClose={closeKonstruksiModal}
          />
        );
      })()}

      {sisipModalReq && (
        <SisipModal
          key={`${sisipModalReq.mode}-${sisipModalReq.hostLayerId}-${sisipModalReq.insertIdx}-${sisipModalReq.coord[0].toFixed(6)}-${sisipModalReq.coord[1].toFixed(6)}`}
          mode={sisipModalReq.mode}
          hostLabel={sisipModalReq.hostLabel}
          hostJenisJaringan={sisipModalReq.hostJenisJaringan}
          hostStatusJaringan={sisipModalReq.hostStatusJaringan}
          initialConfig={sisipModalReq.initialConfig}
          branchLabel={sisipModalReq.branchLabel}
          branchJenisJaringan={sisipModalReq.branchJenisJaringan}
          nearbyBranchCandidate={sisipModalReq.nearbyBranchCandidate}
          onConfirmSisip={handleConfirmSisip}
          onMoveOnly={handleMoveOnlyFromSisip}
          onCancel={handleCancelSisip}
        />
      )}

      {noteModalDraft && (
        <NoteModal
          key={noteModalDraft.id ?? `${noteModalDraft.lat.toFixed(6)}_${noteModalDraft.lng.toFixed(6)}`}
          draft={noteModalDraft}
          onSave={handleSaveNote}
          onDelete={handleDeleteNote}
          onClose={() => setNoteModalDraft(null)}
        />
      )}

      {underbuildModalReq && (
        <UnderbuildModal
          key={`${underbuildModalReq.mode}-${underbuildModalReq.hostLayerId}-${underbuildModalReq.editLayerId ?? "new"}`}
          mode={underbuildModalReq.mode}
          editLayerId={underbuildModalReq.editLayerId}
          hostLayerId={underbuildModalReq.hostLayerId}
          hostLabel={underbuildModalReq.hostLabel}
          hostJenisJaringan={underbuildModalReq.hostJenisJaringan}
          hostStatusJaringan={underbuildModalReq.hostStatusJaringan}
          hostTinggiTiang={underbuildModalReq.hostTinggiTiang}
          hostKekuatanTiang={underbuildModalReq.hostKekuatanTiang}
          hostSisipPoles={underbuildModalReq.hostSisipPoles}
          hostPoles={underbuildModalReq.hostPoles}
          hostLine={underbuildModalReq.hostLine}
          allSavedLayers={savedLayers}
          initialStartIdx={underbuildModalReq.initialStartIdx}
          initialEndIdx={underbuildModalReq.initialEndIdx}
          initialJenisJaringan={underbuildModalReq.initialJenisJaringan}
          initialStatus={underbuildModalReq.initialStatus}
          initialKonduktorJenis={underbuildModalReq.initialKonduktorJenis}
          initialUkuran={underbuildModalReq.initialUkuran}
          initialKabelTipe={underbuildModalReq.initialKabelTipe}
          initialCircuits={underbuildModalReq.initialCircuits}
          initialOffsetSide={underbuildModalReq.initialOffsetSide}
          initialLabel={underbuildModalReq.initialLabel}
          onConfirm={handleConfirmUnderbuild}
          onCancel={() => setUnderbuildModalReq(null)}
        />
      )}
      {saveDraftModalOpen && (
        <div className="fixed inset-0 z-[2000] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="bg-gradient-to-r from-slate-900 to-blue-950 px-5 py-3.5 flex items-center justify-between">
              <div>
                <h3 className="text-white font-bold text-sm">💾 Simpan Draft ke Project</h3>
                <p className="text-[11px] text-blue-200">Seluruh jaringan, titik, catatan &amp; skematik akan tersimpan ke database.</p>
              </div>
              <button
                type="button"
                onClick={() => setSaveDraftModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Nama Project *</label>
                <input
                  type="text"
                  autoFocus
                  value={draftSaveName}
                  onChange={(e) => setDraftSaveName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSaveDraftAsProject();
                  }}
                  placeholder="Mis. Perluasan JTR Jl. Timor Raya"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none font-semibold text-slate-800"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Kategori Pekerjaan</label>
                <select
                  value={draftSaveCategory}
                  onChange={(e) => setDraftSaveCategory(e.target.value as "" | "PBPD" | "KEHANDALAN" | "SUSUT_DROP")}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none font-semibold text-slate-700 bg-white"
                >
                  <option value="">Otomatis dari Nama/Deskripsi</option>
                  <option value="PBPD">PBPD (Pasang Baru &amp; Perubahan Daya)</option>
                  <option value="KEHANDALAN">Kehandalan (Rehab Jaringan)</option>
                  <option value="SUSUT_DROP">Susut &amp; Tegangan Drop (Perluasan/Sisip)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Deskripsi (Opsional)</label>
                <textarea
                  rows={2}
                  value={draftSaveDesc}
                  onChange={(e) => setDraftSaveDesc(e.target.value)}
                  placeholder="Catatan singkat lokasi atau pekerjaan..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:border-blue-500 outline-none text-slate-700 resize-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSaveDraftModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-600 font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isSavingDraft || !draftSaveName.trim()}
                  onClick={() => void handleSaveDraftAsProject()}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {isSavingDraft ? "Menyimpan..." : "💾 Simpan Sekarang"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
