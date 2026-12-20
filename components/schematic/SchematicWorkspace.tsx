"use client";

import React, { useState, useMemo, useRef, useEffect, useCallback } from "react";
import type { SchematicData, SchematicNode, SchematicEdge, SchematicKop } from "../../types/schematic";
import { convertSchematicToRabLayers } from "../../lib/rab/schematicAdapter";
import { calculateRabVolumes } from "../../lib/rab/rabMapper";
import { exportSchematicToPdf, exportSchematicToPng } from "../../lib/exportSchematicPdf";
import SchematicCanvas, { type SchematicCanvasRef } from "./SchematicCanvas";
import KopGambar from "./KopGambar";
import TabelLegenda from "./TabelLegenda";
import RabSummaryPanel, { formatRupiah } from "../sidebar/RabSummaryPanel";
import RabExportModal from "../modals/RabExportModal";
import SurveyDataModal from "./export/SurveyDataModal";
import SurveyExportModal from "./export/SurveyExportModal";
import SchematicErrorBoundary from "./SchematicErrorBoundary";
import MapSyncModal from "./sync/MapSyncModal";
import type { SparkMapSyncPayload } from "../../lib/schematic/mapSyncEngine";
import { DRAWING_FRAME, buildMapSyncPlan } from "../../lib/schematic/mapSyncEngine";
import { fetchOsmRoadsForLayers } from "../../lib/geoRoads";
import { getDefaultSurveyData, type SurveyFormData } from "../../types/schematic";
import { calculatePagination } from "../../lib/schematic/paginationEngine";
import {
  applyAutoSurveyMetadata,
  computeProjectDrawIndex,
  extractTitikPengambilanCoord,
  formatNomorGambarDefault,
  isPlaceholderJobName,
  type AutoSurveyMetadata,
} from "../../lib/schematic/surveyMetadata";

interface Props {
  onSwitchToMap?: () => void;
  projectId?: string;
}

const DEFAULT_KOP: SchematicKop = {
  unit: "UP3 KUPANG - ULP KUPANG",
  namaPekerjaan: "",
  lokasi: "",
  nomorGambar: "",
  skala: "NOT TO SCALE (NTS)",
  ukuranKertas: "A2",
  disurveyOleh: "",
  tglSurvey: new Date().toISOString().slice(0, 10),
  diperiksaOleh: "",
  tglPeriksa: new Date().toISOString().slice(0, 10),
  disetujuiOleh: "",
  tglSetuju: new Date().toISOString().slice(0, 10),
};

// Preset contoh ELEVATE 197 kVA seperti dokumen PLN standar
const PRESET_ELEVATE_197KVA: SchematicData = {
  kop: {
    unit: "UP3 KUPANG - ULP KUPANG",
    namaPekerjaan: "PB ELEVATE 197 kVA (PEMASANGAN GARDU & BOX APP)",
    lokasi: "KOTA KUPANG, NTT",
    nomorGambar: "02/PB-197/SPARK/2026",
    skala: "NOT TO SCALE (NTS)",
    ukuranKertas: "A4",
    disurveyOleh: "SURVEYOR SPARK",
    tglSurvey: new Date().toISOString().slice(0, 10),
    diperiksaOleh: "TL TEKNIK ULP",
    tglPeriksa: new Date().toISOString().slice(0, 10),
    disetujuiOleh: "ASMAN TEKNIK UP3",
    tglSetuju: new Date().toISOString().slice(0, 10),
  },
  nodes: [
    {
      id: "node_p1",
      type: "tiang-existing",
      x: 120,
      y: 220,
      label: "T.01",
      tinggiTiang: 12,
      kekuatanTiang: 350,
      materialTiang: "Beton",
      posisiTiang: "Ujung",
      konstruksi: "A3 Pole",
      schoor: { jenis: "Treck", tipe: "Standar", rotation: 270 },
    },
    {
      id: "node_p2",
      type: "tiang-rencana",
      x: 190,
      y: 220,
      label: "T.02",
      tinggiTiang: 12,
      kekuatanTiang: 200,
      materialTiang: "Beton",
      posisiTiang: "Tumpu",
      konstruksi: "A1",
    },
    {
      id: "node_p3",
      type: "tiang-existing",
      x: 260,
      y: 220,
      label: "TB.00",
      tinggiTiang: 12,
      kekuatanTiang: 200,
      materialTiang: "Baja",
      posisiTiang: "Tumpu",
      konstruksi: "A1",
    },
    {
      id: "node_gc",
      type: "gardu",
      x: 330,
      y: 220,
      label: "G.Cantol",
      garduJenis: "Cantol",
      trafoKva: 50,
      konstruksi: "A2",
      fasa: "3 phs",
    },
    {
      id: "node_p5",
      type: "tiang-tm",
      x: 410,
      y: 220,
      label: "TB.01",
      materialTiang: "Baja",
      tinggiTiang: 12,
      kekuatanTiang: 200,
      posisiTiang: "Tumpu",
      konstruksi: "A1",
    },
    {
      id: "node_gp",
      type: "gardu",
      x: 500,
      y: 220,
      label: "G.Portal",
      garduJenis: "Portal",
      trafoKva: 100,
      konstruksi: "A1",
      fasa: "3 phs",
    },
    {
      id: "node_p7",
      type: "tiang-rencana",
      x: 580,
      y: 220,
      label: "T.07",
      tinggiTiang: 12,
      kekuatanTiang: 200,
      materialTiang: "Beton",
      posisiTiang: "Tumpu",
      konstruksi: "A1",
    },
    {
      id: "node_p8",
      type: "tiang-rencana",
      x: 650,
      y: 220,
      label: "T.08",
      tinggiTiang: 12,
      kekuatanTiang: 200,
      materialTiang: "Beton",
      posisiTiang: "Topang-Sudut",
      konstruksi: "A3",
      schoor: { jenis: "Druck", rotation: 90 },
    },
    {
      id: "node_app",
      type: "box-app",
      x: 740,
      y: 220,
      label: "BOX APP",
      boxKva: 197,
      boxType: "Pengukuran Tidak Langsung",
    },
    {
      id: "node_km",
      type: "kontramast",
      x: 260,
      y: 310,
      label: "KM-01",
      kontramastTipe: "Standar",
    },
  ],
  edges: [
    {
      id: "edge_1",
      type: "kabel-rencana",
      fromNodeId: "node_p1",
      toNodeId: "node_p2",
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
    {
      id: "edge_2",
      type: "kabel-rencana",
      fromNodeId: "node_p2",
      toNodeId: "node_p3",
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
    {
      id: "edge_3",
      type: "kabel-rencana",
      fromNodeId: "node_p3",
      toNodeId: "node_gc",
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
    {
      id: "edge_4",
      type: "kabel-rencana",
      fromNodeId: "node_gc",
      toNodeId: "node_p5",
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
    {
      id: "edge_5",
      type: "kabel-rencana",
      fromNodeId: "node_p5",
      toNodeId: "node_gp",
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
    {
      id: "edge_6",
      type: "kabel-rencana",
      fromNodeId: "node_gp",
      toNodeId: "node_p7",
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
    {
      id: "edge_7",
      type: "kabel-rencana",
      fromNodeId: "node_p7",
      toNodeId: "node_p8",
      lengthM: 53,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    },
  ],
  obstacles: [
    {
      id: "obs_road_1",
      type: "obstacle",
      obstacleType: "road",
      x: 0,
      y: 0,
      points: [
        { x: 60, y: 290 },
        { x: 770, y: 290 },
      ],
      roadWidth: 26,
      label: "Jl. Timor Raya",
    },
    {
      id: "obs_alley_1",
      type: "obstacle",
      obstacleType: "alley",
      x: 0,
      y: 0,
      points: [
        { x: 340, y: 140 },
        { x: 340, y: 290 },
      ],
      roadWidth: 11,
      label: "Gang Mawar",
    },
    {
      id: "obs_bld_1",
      type: "obstacle",
      obstacleType: "building",
      x: 460,
      y: 130,
      width: 90,
      height: 55,
      rotationDeg: 0,
      label: "Gedung Pabrik",
      color: "#ea580c",
    },
    {
      id: "obs_bld_2",
      type: "obstacle",
      obstacleType: "building",
      x: 620,
      y: 135,
      width: 80,
      height: 50,
      rotationDeg: 0,
      label: "Kantor",
      color: "#475569",
    },
  ],
};

// Preset uji coba resmi: 13 Tiang / 600m dengan 1 Obstacle Bangunan & Jalan (Paginasi Lembar A2)
const PRESET_13_TIANG_600M: SchematicData = {
  kop: {
    unit: "UP3 KUPANG - ULP KUPANG",
    namaPekerjaan: "PERLUASAN JARINGAN DISTRIBUSI SUTM 20 kV (13 TIANG / 600 M)",
    lokasi: "DESA OEBELO, KAB. KUPANG, NTT",
    nomorGambar: "03/JTM-600M/SPARK/2026",
    skala: "NOT TO SCALE (NTS)",
    ukuranKertas: "A2",
    disurveyOleh: "SURVEYOR SPARK",
    tglSurvey: new Date().toISOString().slice(0, 10),
    diperiksaOleh: "TL TEKNIK ULP",
    tglPeriksa: new Date().toISOString().slice(0, 10),
    disetujuiOleh: "ASMAN TEKNIK UP3",
    tglSetuju: new Date().toISOString().slice(0, 10),
  },
  nodes: Array.from({ length: 13 }, (_, i) => {
    const num = i + 1;
    const label = `T.${String(num).padStart(2, "0")}`;
    return {
      id: `pole_${num}`,
      type: (num === 1 ? "tiang-existing" : "tiang-tm") as any,
      x: 100 + i * 200,
      y: 250,
      label,
      tinggiTiang: 12,
      kekuatanTiang: num === 1 || num === 13 ? 350 : 200,
      materialTiang: "Beton" as const,
      posisiTiang: num === 1 || num === 13 ? "Ujung" : "Tumpu",
      konstruksi: num === 1 || num === 13 ? "A3" : "A1",
    };
  }),
  edges: Array.from({ length: 12 }, (_, i) => {
    const num = i + 1;
    return {
      id: `edge_${num}_${num + 1}`,
      type: "kabel-tm" as const,
      fromNodeId: `pole_${num}`,
      toNodeId: `pole_${num + 1}`,
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    };
  }),
  obstacles: [
    {
      id: "obs_bangunan_1",
      type: "obstacle",
      obstacleType: "building",
      x: 1300,
      y: 160,
      width: 140,
      height: 80,
      rotationDeg: 0,
      label: "Gudang Warga",
      color: "#ea580c",
    },
    {
      id: "obs_road_1",
      type: "obstacle",
      obstacleType: "road",
      x: 50,
      y: 310,
      points: [
        { x: 50, y: 310 },
        { x: 1300, y: 310 },
        { x: 2550, y: 310 },
      ],
      roadWidth: 40,
      label: "Jl. Timor Raya",
    },
  ],
};

// Preset resmi pengujian bug: 29 Tiang (T.01 - T.29) posisi diagonal rapat hasil proyeksi peta
const PRESET_29_TIANG_DIAGONAL: SchematicData = {
  kop: {
    unit: "UP3 KUPANG - ULP KUPANG",
    namaPekerjaan: "PERLUASAN SUTM 20 kV 29 TIANG (T.01 - T.29 DIAGONAL)",
    lokasi: "KEC. KUPANG TIMUR, NTT",
    nomorGambar: "04/SUTM-29T/SPARK/2026",
    skala: "NOT TO SCALE (NTS)",
    ukuranKertas: "A2",
    disurveyOleh: "SURVEYOR SPARK",
    tglSurvey: new Date().toISOString().slice(0, 10),
    diperiksaOleh: "TL TEKNIK ULP",
    tglPeriksa: new Date().toISOString().slice(0, 10),
    disetujuiOleh: "ASMAN TEKNIK UP3",
    tglSetuju: new Date().toISOString().slice(0, 10),
  },
  nodes: Array.from({ length: 29 }, (_, i) => {
    const num = i + 1;
    const label = `T.${String(num).padStart(2, "0")}`;
    // Diagonal across 1200x500 (meniru hasil proyeksi GPS 29 tiang diagonal rapat: jarak ~38px)
    const x = Math.round(80 + (i / 28) * 1040);
    const y = Math.round(80 + (i / 28) * 360);
    return {
      id: `pole_${num}`,
      type: (num === 1 ? "tiang-existing" : "tiang-tm") as any,
      x,
      y,
      label,
      tinggiTiang: 12,
      kekuatanTiang: num === 1 || num === 29 ? 350 : 200,
      materialTiang: "Beton" as const,
      posisiTiang: num === 1 || num === 29 ? "Ujung" : "Tumpu",
      konstruksi: num === 1 || num === 29 ? "A3" : num % 2 === 0 ? "A1" : "C1",
    };
  }),
  edges: Array.from({ length: 28 }, (_, i) => {
    const num = i + 1;
    return {
      id: `edge_${num}_${num + 1}`,
      type: "kabel-tm" as const,
      fromNodeId: `pole_${num}`,
      toNodeId: `pole_${num + 1}`,
      lengthM: 50,
      jenisJaringan: "SUTM",
      konduktorJenis: "AAAC/S",
      kondukturUkuran: 70,
    };
  }),
  obstacles: [],
};

const STORAGE_KEY = "spark_schematic_v1";

type StoredSchematicSnapshot = Partial<SchematicData> & {
  updatedAt?: number;
  surveyForm?: SurveyFormData;
};

function hydrateSchematicSnapshot(raw: unknown): SchematicData | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as StoredSchematicSnapshot;
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return null;
  const safeKop: SchematicKop = {
    ...DEFAULT_KOP,
    ...(parsed.kop || {}),
  };
  const defaultSurvey = getDefaultSurveyData(safeKop);
  const rawSurvey = parsed.surveyData || parsed.surveyForm;
  const safeSurvey: SurveyFormData = rawSurvey
    ? {
        ...defaultSurvey,
        ...rawSurvey,
        kop: { ...defaultSurvey.kop, ...(rawSurvey.kop || {}) },
        jtm: { ...defaultSurvey.jtm, ...(rawSurvey.jtm || {}) },
        gardu: { ...defaultSurvey.gardu, ...(rawSurvey.gardu || {}) },
        jtr: { ...defaultSurvey.jtr, ...(rawSurvey.jtr || {}) },
        pengukuran: {
          ...defaultSurvey.pengukuran,
          ...(rawSurvey.pengukuran || {}),
          bebanJalurRows: Array.isArray(rawSurvey.pengukuran?.bebanJalurRows)
            ? rawSurvey.pengukuran.bebanJalurRows
            : defaultSurvey.pengukuran.bebanJalurRows,
          teganganPangkalRows: Array.isArray(rawSurvey.pengukuran?.teganganPangkalRows)
            ? rawSurvey.pengukuran.teganganPangkalRows
            : defaultSurvey.pengukuran.teganganPangkalRows,
        },
        dokumentasi: { ...defaultSurvey.dokumentasi, ...(rawSurvey.dokumentasi || {}) },
      }
    : defaultSurvey;

  return {
    kop: safeKop,
    nodes: parsed.nodes,
    edges: parsed.edges,
    obstacles: Array.isArray(parsed.obstacles) ? parsed.obstacles : [],
    surveyData: safeSurvey,
  };
}

export default function SchematicWorkspace({ onSwitchToMap, projectId }: Props) {
  const storageKey = projectId ? `${STORAGE_KEY}_${projectId}` : STORAGE_KEY;
  const syncTsKey = `${storageKey}_last_map_sync`;
  const initialLocalUpdatedAtRef = useRef(0);
  const initialLocalJsonRef = useRef("");

  // Inisialisasi schematic state terisolasi per proyek (dengan migrasi data aman)
  const [schematic, setSchematic] = useState<SchematicData>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          initialLocalUpdatedAtRef.current = Number(parsed?.updatedAt || 0);
          const hydrated = hydrateSchematicSnapshot(parsed);
          if (hydrated) {
            initialLocalJsonRef.current = JSON.stringify(hydrated);
            return hydrated;
          }
        }
      } catch (e) {
        console.warn("Gagal membaca schematic dari localStorage:", e);
      }
    }
    const empty: SchematicData = {
      kop: { ...DEFAULT_KOP },
      nodes: [],
      edges: [],
      obstacles: [],
      surveyData: getDefaultSurveyData(DEFAULT_KOP),
    };
    initialLocalJsonRef.current = JSON.stringify(empty);
    return empty;
  });

  const [isRabOpen, setIsRabOpen] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [isSurveyDataModalOpen, setIsSurveyDataModalOpen] = useState(false);
  const [isSurveyExportModalOpen, setIsSurveyExportModalOpen] = useState(false);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [exampleMenuOpen, setExampleMenuOpen] = useState(false);
  const [mapSyncData, setMapSyncData] = useState<SparkMapSyncPayload | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [suggestedAutoMeta, setSuggestedAutoMeta] = useState<AutoSurveyMetadata>({});

  const canvasRef = useRef<SchematicCanvasRef>(null);

  const [surveyData, setSurveyData] = useState<SurveyFormData>(() => {
    return schematic.surveyData || getDefaultSurveyData(schematic.kop);
  });

  const printAreaRef = useRef<HTMLDivElement>(null);
  const latestSchematicRef = useRef(schematic);
  latestSchematicRef.current = schematic;
  const hasHydratedDbRef = useRef(!projectId);
  const lastSavedDbJsonRef = useRef<string>(initialLocalJsonRef.current);
  const dbSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dbSaveState, setDbSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  const persistSchematicToDb = useCallback(async (dataToSave: SchematicData) => {
    if (!projectId) return;
    const serialized = JSON.stringify(dataToSave);
    setDbSaveState("saving");
    try {
      const res = await fetch(`/api/projects/${projectId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dataPatch: {
            schematicState: {
              ...dataToSave,
              updatedAt: Date.now(),
            },
          },
        }),
      });
      if (res.ok) {
        lastSavedDbJsonRef.current = serialized;
        setDbSaveState("saved");
      } else {
        setDbSaveState("error");
      }
    } catch (e) {
      console.warn("Gagal menyimpan skematik ke database:", e);
      setDbSaveState("error");
    }
  }, [projectId]);

  // Simpan ke localStorage per proyek saat berubah
  useEffect(() => {
    try {
      const serialized = JSON.stringify(schematic);
      if (serialized === initialLocalJsonRef.current && initialLocalUpdatedAtRef.current === 0) {
        return;
      }
      const changed = serialized !== initialLocalJsonRef.current;
      initialLocalJsonRef.current = serialized;
      const stamp = changed ? Date.now() : (initialLocalUpdatedAtRef.current || Date.now());
      initialLocalUpdatedAtRef.current = stamp;
      localStorage.setItem(storageKey, JSON.stringify({ ...schematic, updatedAt: stamp }));
    } catch (e) {
      console.warn("Gagal menyimpan ke localStorage:", e);
    }
  }, [schematic, storageKey]);

  // Auto-save perubahan skematik & data survei ke database (debounced)
  useEffect(() => {
    if (!projectId || !hasHydratedDbRef.current) return;
    const serialized = JSON.stringify(schematic);
    if (serialized === lastSavedDbJsonRef.current) return;
    if (dbSaveTimerRef.current) clearTimeout(dbSaveTimerRef.current);
    dbSaveTimerRef.current = setTimeout(() => {
      void persistSchematicToDb(latestSchematicRef.current);
    }, 900);
    return () => {
      if (dbSaveTimerRef.current) clearTimeout(dbSaveTimerRef.current);
    };
  }, [schematic, projectId, persistSchematicToDb]);

  // Auto-sinkronkan dengan data Peta terbaru bila:
  // 1) kanvas proyek ini masih kosong, atau
  // 2) dibuka langsung dari tombol Peta (?from=map) dan peta diperbarui, atau
  // 3) kanvas masih memakai data sinkron lama (belum memiliki koordinat lat/lng)
  const autoSyncedOnMountRef = useRef(false);
  useEffect(() => {
    if (autoSyncedOnMountRef.current || typeof window === "undefined") return;
    autoSyncedOnMountRef.current = true;

    const runAutoSync = async () => {
      let payload: SparkMapSyncPayload | null = null;
      try {
        const raw = localStorage.getItem("spark_map_sync_state");
        if (raw) {
          const parsed = JSON.parse(raw) as SparkMapSyncPayload;
          if (!projectId || !parsed.projectId || parsed.projectId === projectId) {
            payload = parsed;
          }
        }
      } catch (e) {
        console.warn("Gagal membaca spark_map_sync_state:", e);
      }

      // Ambil metadata proyek & indeks gambar proyek secara paralel bila projectId tersedia
      let apiProjectName = "";
      let drawIndex = 1;
      let workingSchematic = latestSchematicRef.current;
      if (projectId) {
        try {
          const [projRes, listRes] = await Promise.all([
            fetch(`/api/projects/${projectId}`),
            fetch("/api/projects"),
          ]);
          if (projRes.ok) {
            const proj = await projRes.json();
            if (proj?.name) apiProjectName = String(proj.name);
            const dbRaw = proj?.data?.schematicState;
            const dbHydrated = hydrateSchematicSnapshot(dbRaw);
            const dbUpdatedAt = Number(dbRaw?.updatedAt || 0);
            const hasLocalSaved = Boolean(localStorage.getItem(storageKey));
            const shouldRestoreFromDb = Boolean(
              dbHydrated &&
                (!hasLocalSaved ||
                  (initialLocalUpdatedAtRef.current > 0 && dbUpdatedAt > initialLocalUpdatedAtRef.current) ||
                  (workingSchematic.nodes.length === 0 && dbHydrated.nodes.length > 0))
            );
            if (shouldRestoreFromDb && dbHydrated) {
              workingSchematic = dbHydrated;
              initialLocalUpdatedAtRef.current = dbUpdatedAt || Date.now();
              lastSavedDbJsonRef.current = JSON.stringify(dbHydrated);
              setSchematic(dbHydrated);
              if (dbHydrated.surveyData) setSurveyData(dbHydrated.surveyData);
            } else if (dbHydrated) {
              lastSavedDbJsonRef.current = JSON.stringify(dbHydrated);
            } else {
              lastSavedDbJsonRef.current = "";
            }
            if ((!payload || (!payload.savedLayers?.length && !payload.draftLayer?.poles?.length)) && proj.data?.savedLayers) {
              payload = {
                projectId,
                projectName: proj.name || "Project Peta",
                savedLayers: proj.data.savedLayers || [],
                junctions: proj.data.junctions || [],
                connections: proj.data.connections || [],
                mapNotes: proj.data.mapNotes || [],
                standaloneBoxApps: proj.data.standaloneBoxApps || [],
                draftLayer: null,
                updatedAt: Date.now(),
              };
            }
          }
          if (listRes.ok) {
            const projList = await listRes.json();
            if (Array.isArray(projList)) {
              drawIndex = computeProjectDrawIndex(projList, projectId);
            }
          }
        } catch (e) {
          console.warn("Gagal memuat project metadata dari API:", e);
        } finally {
          hasHydratedDbRef.current = true;
        }
      }

      const rawTitle = !isPlaceholderJobName(apiProjectName)
        ? apiProjectName.trim()
        : !isPlaceholderJobName(payload?.projectName)
          ? payload!.projectName!.trim()
          : "";
      const autoNomor = formatNomorGambarDefault(drawIndex);
      const mapLayersForCoord = [
        ...(payload?.savedLayers || []),
        ...(payload?.draftLayer?.poles?.length ? [payload.draftLayer] : []),
      ];

      const hasMapAssets = Boolean(
        payload &&
        ((payload.savedLayers && payload.savedLayers.length > 0) ||
          (payload.draftLayer && payload.draftLayer.poles && payload.draftLayer.poles.length > 0))
      );

      let syncedApplied = false;
      if (payload && hasMapAssets) {
        if (!payload.roads || payload.roads.length === 0) {
          const fetchedRoads = await fetchOsmRoadsForLayers(mapLayersForCoord, 5500);
          if (fetchedRoads.length > 0) {
            payload = { ...payload, roads: fetchedRoads };
          }
        }

        const params = new URLSearchParams(window.location.search);
        const fromMap = params.get("from") === "map";
        const lastSyncTs = Number(localStorage.getItem(syncTsKey) || "0");
        const mapUpdatedNewer = Boolean(payload.updatedAt && payload.updatedAt > lastSyncTs);

        const curNodes = workingSchematic.nodes || [];
        const isEmptyCanvas = curNodes.length === 0;
        const hasLegacyMapNodes = curNodes.some(
          (n) => Boolean(n.sourceId?.startsWith("map_pole_")) && (n.lat === undefined || n.lng === undefined)
        );
        const allMapNodes = curNodes.length > 0 && curNodes.every((n) => Boolean(n.sourceId?.startsWith("map_pole_")));

        const plan = buildMapSyncPlan(payload, workingSchematic, {
          includeDraft: true,
          deleteRemovedNodes: allMapNodes || isEmptyCanvas || hasLegacyMapNodes,
          syncPositionsFromMap: true,
        });

        const nextRoads = (plan.candidateSchematic.obstacles || []).filter((o) =>
          o.sourceId?.startsWith("map_road_")
        );
        const prevRoads = (workingSchematic.obstacles || []).filter((o) =>
          o.sourceId?.startsWith("map_road_")
        );
        const roadSig = (arr: typeof nextRoads) =>
          arr
            .map((o) => `${o.sourceId}:${o.roadWidth}:${o.points?.length || 0}:${o.label || ""}`)
            .join("|");
        const roadsCount = nextRoads.length;
        const roadsChanged = roadSig(nextRoads) !== roadSig(prevRoads);

        // Catatan & simbol pendukung (garis/panah/kotak/pagar) hasil gambar di Mode Peta
        const mapAnnSig = (arr: typeof nextRoads) =>
          arr
            .filter((o) => o.sourceId?.startsWith("map_note_") || o.sourceId?.startsWith("map_ann_"))
            .map(
              (o) =>
                `${o.sourceId}:${o.obstacleType}:${o.shapeKind || ""}:${o.text || ""}:${o.label || ""}:${o.strokeColor || ""}:${o.dashed ? 1 : 0}:${(o.points || [])
                  .map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)
                  .join(";")}:${o.anchor ? `${Math.round(o.anchor.x)},${Math.round(o.anchor.y)}` : ""}`
            )
            .join("|");
        const mapAnnotationsChanged =
          mapAnnSig(plan.candidateSchematic.obstacles || []) !== mapAnnSig(workingSchematic.obstacles || []);

        const shouldAutoSync =
          isEmptyCanvas ||
          hasLegacyMapNodes ||
          roadsChanged ||
          mapAnnotationsChanged ||
          (fromMap && (allMapNodes || mapUpdatedNewer));

        if (shouldAutoSync) {
          const changedCount =
            plan.toAddNodes.length +
            plan.toUpdateNodes.length +
            plan.toDeleteNodes.length +
            plan.toAddEdges.length +
            plan.toUpdateEdges.length +
            plan.toDeleteEdges.length;

          if (changedCount > 0 || roadsChanged || mapAnnotationsChanged || hasLegacyMapNodes || isEmptyCanvas) {
            const coordFromSync = extractTitikPengambilanCoord(
              plan.candidateSchematic.nodes,
              mapLayersForCoord,
              payload.junctions || [],
              payload.connections || []
            );
            const autoMeta: AutoSurveyMetadata = {
              namaPekerjaan: rawTitle,
              titikKoordinat: coordFromSync,
              nomorGambar: autoNomor,
            };
            setSuggestedAutoMeta(autoMeta);
            const merged = applyAutoSurveyMetadata(
              plan.candidateSchematic.surveyData || workingSchematic.surveyData || surveyData,
              plan.candidateSchematic.kop,
              autoMeta
            );
            setSurveyData(merged.surveyData);
            setSchematic({
              ...plan.candidateSchematic,
              kop: merged.kop,
              surveyData: merged.surveyData,
            });
            syncedApplied = true;
            try {
              localStorage.setItem(syncTsKey, String(payload.updatedAt || Date.now()));
            } catch {
              // ignore storage quota
            }
            setSyncToast(
              `🔄 Skematik diselaraskan otomatis dengan Peta (${plan.candidateSchematic.nodes.length} tiang${roadsCount > 0 ? `, ${roadsCount} jalan` : ""}).`
            );
            setTimeout(() => setSyncToast(null), 5000);
          }
        }
      }

      if (!syncedApplied) {
        const coordFallback = extractTitikPengambilanCoord(
          workingSchematic.nodes || [],
          mapLayersForCoord,
          payload?.junctions || [],
          payload?.connections || []
        );
        const autoMeta: AutoSurveyMetadata = {
          namaPekerjaan: rawTitle,
          titikKoordinat: coordFallback,
          nomorGambar: autoNomor,
        };
        setSuggestedAutoMeta(autoMeta);
        setSurveyData((prevSurvey) => {
          const merged = applyAutoSurveyMetadata(
            workingSchematic.surveyData || prevSurvey,
            workingSchematic.kop,
            autoMeta
          );
          return merged.changed ? merged.surveyData : (workingSchematic.surveyData || prevSurvey);
        });
        setSchematic((prev) => {
          const base = workingSchematic.nodes.length > 0 && prev.nodes.length === 0 ? workingSchematic : prev;
          const merged = applyAutoSurveyMetadata(base.surveyData || surveyData, base.kop, autoMeta);
          if (!merged.changed) return base;
          return {
            ...base,
            kop: merged.kop,
            surveyData: merged.surveyData,
          };
        });
      }
    };

    runAutoSync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // Perhitungan RAB otomatis via mapper yang sudah ada
  const rabLayers = useMemo(() => {
    return convertSchematicToRabLayers(schematic);
  }, [schematic]);

  const rabSummary = useMemo(() => {
    return calculateRabVolumes(rabLayers);
  }, [rabLayers]);

  // Handle update survey data
  const handleUpdateSurveyData = (updated: SurveyFormData) => {
    setSurveyData(updated);
    setSchematic(prev => ({
      ...prev,
      surveyData: updated,
      kop: {
        ...prev.kop,
        namaPekerjaan: updated.kop.namaPekerjaan !== undefined ? updated.kop.namaPekerjaan : prev.kop.namaPekerjaan,
        nomorGambar: updated.kop.nomorGambar !== undefined ? updated.kop.nomorGambar : prev.kop.nomorGambar,
      },
    }));
  };

  // Handle update kop
  const handleUpdateKop = (updated: Partial<SchematicKop>) => {
    setSchematic(prev => {
      const nextKop = {
        ...prev.kop,
        ...updated,
      };
      const nextSurveyData: SurveyFormData = prev.surveyData
        ? {
            ...prev.surveyData,
            kop: {
              ...prev.surveyData.kop,
              namaPekerjaan: updated.namaPekerjaan !== undefined ? updated.namaPekerjaan : prev.surveyData.kop.namaPekerjaan,
              nomorGambar: updated.nomorGambar !== undefined ? updated.nomorGambar : prev.surveyData.kop.nomorGambar,
            },
          }
        : getDefaultSurveyData(nextKop);
      setSurveyData(nextSurveyData);
      return {
        ...prev,
        kop: nextKop,
        surveyData: nextSurveyData,
      };
    });
  };

  // Muat template preset
  const handleLoadPresetElevate = () => {
    const defaultSurvey = getDefaultSurveyData(PRESET_ELEVATE_197KVA.kop);
    defaultSurvey.kop.namaPekerjaan = PRESET_ELEVATE_197KVA.kop.namaPekerjaan;
    defaultSurvey.kop.nomorGambar = PRESET_ELEVATE_197KVA.kop.nomorGambar;
    const presetWithSurvey: SchematicData = {
      ...PRESET_ELEVATE_197KVA,
      surveyData: defaultSurvey,
    };
    setSchematic(presetWithSurvey);
    setSurveyData(defaultSurvey);
  };

  const handleLoadPreset13Tiang = () => {
    const defaultSurvey = getDefaultSurveyData(PRESET_13_TIANG_600M.kop);
    defaultSurvey.kop.namaPekerjaan = PRESET_13_TIANG_600M.kop.namaPekerjaan;
    defaultSurvey.kop.nomorGambar = PRESET_13_TIANG_600M.kop.nomorGambar;
    const presetWithSurvey: SchematicData = {
      ...PRESET_13_TIANG_600M,
      surveyData: defaultSurvey,
      surveyForm: defaultSurvey,
    };
    setSchematic(presetWithSurvey);
    setSurveyData(defaultSurvey);
  };

  const handleLoadPreset29Tiang = () => {
    const defaultSurvey = getDefaultSurveyData(PRESET_29_TIANG_DIAGONAL.kop);
    defaultSurvey.kop.namaPekerjaan = PRESET_29_TIANG_DIAGONAL.kop.namaPekerjaan;
    defaultSurvey.kop.nomorGambar = PRESET_29_TIANG_DIAGONAL.kop.nomorGambar;
    const presetWithSurvey: SchematicData = {
      ...PRESET_29_TIANG_DIAGONAL,
      surveyData: defaultSurvey,
      surveyForm: defaultSurvey,
    };
    setSchematic(presetWithSurvey);
    setSurveyData(defaultSurvey);
  };

  // Reset kanvas
  const handleResetCanvas = () => {
    if (confirm("Kosongkan kanvas skematik? Tindakan ini tidak dapat dibatalkan.")) {
      const resetKop = { ...DEFAULT_KOP };
      const resetSurvey = getDefaultSurveyData(resetKop);
      setSchematic({
        kop: resetKop,
        nodes: [],
        edges: [],
        obstacles: [],
        surveyData: resetSurvey,
      });
      setSurveyData(resetSurvey);
    }
  };

  // Handler Buka Modal Sinkron dari Peta
  const handleOpenSyncModal = async () => {
    let payload: SparkMapSyncPayload | null = null;

    try {
      if (typeof window !== "undefined") {
        const raw = localStorage.getItem("spark_map_sync_state");
        if (raw) {
          payload = JSON.parse(raw);
        }
      }
    } catch (e) {
      console.warn("Gagal membaca spark_map_sync_state:", e);
    }

    // Jika projectId ada dan local state belum punya layer, coba ambil dari API project
    if ((!payload || (!payload.savedLayers?.length && !payload.draftLayer?.poles?.length)) && projectId) {
      try {
        const res = await fetch(`/api/projects/${projectId}`);
        if (res.ok) {
          const proj = await res.json();
          if (proj.data?.savedLayers) {
            payload = {
              projectId,
              projectName: proj.name || "Project Peta",
              savedLayers: proj.data.savedLayers || [],
              junctions: proj.data.junctions || [],
              connections: proj.data.connections || [],
              mapNotes: proj.data.mapNotes || [],
              standaloneBoxApps: proj.data.standaloneBoxApps || [],
              draftLayer: null,
              updatedAt: Date.now(),
            };
          }
        }
      } catch (e) {
        console.warn("Gagal memuat project dari API:", e);
      }
    }

    const hasSaved = Boolean(payload?.savedLayers && payload.savedLayers.length > 0);
    const hasDraft = Boolean(payload?.draftLayer && payload.draftLayer.poles && payload.draftLayer.poles.length > 0);

    if (!payload || (!hasSaved && !hasDraft)) {
      alert("Tidak ditemukan data aset pada peta untuk disinkronkan. Silakan gambar tiang atau kabel di Mode Peta terlebih dahulu.");
      return;
    }

    if (!payload.roads || payload.roads.length === 0) {
      const layersForRoads = [
        ...(payload.savedLayers || []),
        ...(payload.draftLayer?.poles?.length ? [payload.draftLayer] : []),
      ];
      const fetchedRoads = await fetchOsmRoadsForLayers(layersForRoads, 5500);
      if (fetchedRoads.length > 0) {
        payload = { ...payload, roads: fetchedRoads };
      }
    }

    setMapSyncData(payload);
    setIsSyncModalOpen(true);
  };

  // Handler Terapkan Sinkronisasi (dengan 1 langkah Undo/Redo)
  const handleApplySync = (newSchematic: SchematicData, summaryMsg: string) => {
    if (canvasRef.current) {
      canvasRef.current.pushHistoryState(schematic);
    }
    const mapLayers = [
      ...(mapSyncData?.savedLayers || []),
      ...(mapSyncData?.draftLayer?.poles?.length ? [mapSyncData.draftLayer] : []),
    ];
    const nextCoord =
      extractTitikPengambilanCoord(
        newSchematic.nodes || [],
        mapLayers,
        mapSyncData?.junctions || [],
        mapSyncData?.connections || []
      ) || suggestedAutoMeta.titikKoordinat;
    const nextAutoMeta: AutoSurveyMetadata = {
      namaPekerjaan:
        suggestedAutoMeta.namaPekerjaan ||
        (!isPlaceholderJobName(mapSyncData?.projectName) ? mapSyncData?.projectName : ""),
      titikKoordinat: nextCoord,
      nomorGambar: suggestedAutoMeta.nomorGambar || formatNomorGambarDefault(1),
    };
    setSuggestedAutoMeta(nextAutoMeta);
    const merged = applyAutoSurveyMetadata(
      newSchematic.surveyData || surveyData,
      newSchematic.kop,
      nextAutoMeta
    );
    setSurveyData(merged.surveyData);
    setSchematic({
      ...newSchematic,
      kop: merged.kop,
      surveyData: merged.surveyData,
    });
    try {
      localStorage.setItem(syncTsKey, String(Date.now()));
    } catch {
      // ignore storage quota
    }
    setSyncToast(summaryMsg);
    setTimeout(() => {
      setSyncToast(null);
    }, 4500);
  };

  // Export Survey & Schematic Modal Handler (Export otomatis menyesuaikan bounding seluruh gambar)
  const handleOpenExportSurvey = () => {
    setIsSurveyExportModalOpen(true);
  };

  // Export PDF legacy fallback
  const handleExportPdf = async () => {
    handleOpenExportSurvey();
  };

  // Export PNG legacy fallback
  const handleExportPng = async () => {
    handleOpenExportSurvey();
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-slate-900 text-slate-100 overflow-hidden select-none">
      {/* ─── Topbar Navigation ─── */}
      <header className="h-14 bg-slate-950 border-b border-slate-800 flex items-center justify-between px-4 z-20 flex-shrink-0 shadow-md">
        {/* Brand & Title */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center font-black text-slate-950 text-base shadow-sm">
              ⚡
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm tracking-tight text-white">SPARK</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/40 uppercase tracking-wide">
                  Mode Skematik
                </span>
              </div>
              <p className="text-[11px] text-slate-400 font-medium">Standard Single Line Diagram & Kop PLN</p>
            </div>
          </div>

          <div className="hidden xl:flex items-center gap-2 pl-4 border-l border-slate-800">
            <input
              type="text"
              value={schematic.kop.namaPekerjaan}
              onChange={(e) => handleUpdateKop({ namaPekerjaan: e.target.value })}
              className="bg-slate-900 hover:bg-slate-850 border border-slate-700/80 rounded-lg px-3 py-1 text-xs text-slate-200 font-semibold focus:border-amber-400 outline-none w-52 transition"
              title="Nama Pekerjaan (tersimpan di Kop)"
              placeholder="Nama Pekerjaan / Proyek..."
            />
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {/* Tombol Sinkron dari Peta */}
          <button
            onClick={handleOpenSyncModal}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            title="Ambil dan sinkronkan hasil gambar aset dari Peta ke Skematik"
          >
            <span>🔄</span>
            <span className="hidden md:inline">Sinkron Peta</span>
          </button>

          {/* Dropdown Contoh & Reset Kanvas (merapikan tombol preset debug) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExampleMenuOpen(v => !v)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-200 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 transition flex items-center gap-1 cursor-pointer"
              title="Muat contoh gambar skematik atau bersihkan kanvas"
            >
              <span>📋</span>
              <span className="hidden lg:inline">Contoh</span>
              <span className="text-[10px] text-slate-400">▾</span>
            </button>
            {exampleMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setExampleMenuOpen(false)} />
                <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-1.5 z-40 flex flex-col gap-1 text-xs">
                  <button
                    onClick={() => { handleLoadPresetElevate(); setExampleMenuOpen(false); }}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-slate-200 hover:bg-slate-800 hover:text-amber-300 font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <span>📋</span>
                    <span>Preset PB 197 kVA</span>
                  </button>
                  <button
                    id="btn-preset-13-tiang"
                    onClick={() => { handleLoadPreset13Tiang(); setExampleMenuOpen(false); }}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-amber-300 hover:bg-slate-800 font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <span>⚡</span>
                    <span>Contoh 13 Tiang (600m)</span>
                  </button>
                  <button
                    id="btn-preset-29-tiang"
                    onClick={() => { handleLoadPreset29Tiang(); setExampleMenuOpen(false); }}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-cyan-300 hover:bg-slate-800 font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <span>⚡</span>
                    <span>Contoh 29 Tiang Diagonal</span>
                  </button>
                  <div className="h-px bg-slate-800 my-0.5" />
                  <button
                    onClick={() => { handleResetCanvas(); setExampleMenuOpen(false); }}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-red-400 hover:bg-red-950/60 font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <span>🗑️</span>
                    <span>Bersihkan Kanvas</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Panel Isian Data Gambar Survei */}
          <button
            onClick={() => setIsSurveyDataModalOpen(true)}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/40 transition flex items-center gap-1.5 cursor-pointer shadow-xs"
            title="Isi Data Kop, JTM, Gardu, JTR, Pengukuran & Dokumentasi"
          >
            <span>📝</span>
            <span className="hidden sm:inline">Data Survei</span>
          </button>

          {/* Toggle RAB Panel */}
          <button
            onClick={() => setIsRabOpen(!isRabOpen)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs ${
              isRabOpen
                ? "bg-amber-400 text-slate-950 shadow-amber-400/20"
                : "bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            }`}
            title="Tampilkan / sembunyikan rincian RAB real-time"
          >
            <span>📊</span>
            <span className="hidden xl:inline">RAB</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
              isRabOpen ? "bg-slate-950 text-amber-400" : "bg-emerald-950 text-emerald-400 border border-emerald-800/50"
            }`}>
              {formatRupiah(rabSummary.grandTotal)}
            </span>
          </button>

          {/* Export RAB Excel Button */}
          <button
            onClick={() => setIsExportModalOpen(true)}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white transition flex items-center gap-1 cursor-pointer shadow-sm"
            title="Auto-fill ke template Excel KHS 2026"
          >
            <span>📥</span>
            <span className="hidden md:inline">Excel</span>
          </button>

          {/* Export Form Gambar Survei A2 / A4 Button */}
          <button
            id="btn-export-survey-modal"
            onClick={handleOpenExportSurvey}
            className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-500 text-white transition flex items-center gap-1.5 cursor-pointer shadow-sm"
            title="Export Gambar Kerja PDF / PNG (A4 & A2)"
          >
            <span>📄</span>
            <span>Export PDF</span>
          </button>

          {/* Simpan Data Skematik ke Database */}
          {projectId && (
            <button
              onClick={() => {
                if (dbSaveTimerRef.current) clearTimeout(dbSaveTimerRef.current);
                void persistSchematicToDb(latestSchematicRef.current);
              }}
              disabled={dbSaveState === "saving"}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer border ${
                dbSaveState === "saved"
                  ? "bg-emerald-950/70 text-emerald-300 border-emerald-700/60"
                  : dbSaveState === "error"
                  ? "bg-red-950/70 text-red-300 border-red-700/60"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
              }`}
              title="Simpan data Skematik & Kop Survei ke database proyek"
            >
              <span>💾</span>
              <span className="hidden lg:inline">
                {dbSaveState === "saving" ? "Menyimpan..." : dbSaveState === "saved" ? "Tersimpan" : "Simpan"}
              </span>
            </button>
          )}

          {/* Switch back to GIS Map Mode */}
          {onSwitchToMap && (
            <button
              onClick={async () => {
                if (projectId) {
                  if (dbSaveTimerRef.current) clearTimeout(dbSaveTimerRef.current);
                  if (JSON.stringify(latestSchematicRef.current) !== lastSavedDbJsonRef.current) {
                    await persistSchematicToDb(latestSchematicRef.current);
                  }
                }
                onSwitchToMap();
              }}
              className="ml-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white transition flex items-center gap-1.5 cursor-pointer shadow-sm"
              title="Kembali ke Mode Peta GIS"
            >
              <span>🗺️</span>
              <span className="hidden md:inline">Mode Peta</span>
            </button>
          )}
        </div>
      </header>

      {/* ─── Main Workspace Body ─── */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left: Canvas & Drawing Sheet Scroll Area */}
        <div className="flex-1 flex flex-col bg-slate-900 overflow-auto p-4 items-center justify-start">
          {/* Printable Container: A4 Landscape Proportion */}
          <div
            id="schematic-printable-area"
            ref={printAreaRef}
            className="w-full max-w-[1240px] bg-white text-slate-900 border-2 border-slate-800 rounded shadow-2xl flex flex-col my-auto transition-all"
            style={{
              minHeight: "780px",
            }}
          >
            {/* Top Area: Interactive 2D Canvas */}
            <div className="flex-1 min-h-[500px] relative border-b-2 border-slate-800 bg-slate-50/20">
              <SchematicErrorBoundary
                fallbackTitle="Terjadi Kendala pada Kanvas Skematik"
                onReset={handleResetCanvas}
              >
                <SchematicCanvas
                  ref={canvasRef}
                  schematic={schematic}
                  onChange={setSchematic}
                  isPrinting={isExportingPdf || isExportingPng}
                />
              </SchematicErrorBoundary>
            </div>

            {/* Bottom Area: Tabel Legenda & Kop Gambar PLN */}
            <div className="grid grid-cols-12 divide-x-2 divide-slate-800 bg-white">
              {/* Kolom Kiri: Tabel Legenda Auto-Fill */}
              <div className="col-span-6 p-2 flex flex-col justify-start">
                <TabelLegenda schematic={schematic} />
              </div>

              {/* Kolom Kanan: Kop Gambar PLN Resmi */}
              <div className="col-span-6 flex flex-col justify-end">
                <KopGambar
                  kop={schematic.kop}
                  onChange={handleUpdateKop}
                  isPrinting={isExportingPdf || isExportingPng}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: Collapsible Real-Time RAB Summary Panel */}
        {isRabOpen && (
          <aside className="w-96 lg:w-[420px] bg-slate-950 border-l border-slate-800 flex flex-col h-full shadow-2xl z-30 transition-all">
            <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-slate-900/90">
              <div className="flex items-center gap-2">
                <span className="text-base">📊</span>
                <span className="font-extrabold text-sm text-white">RAB Skematik Real-Time</span>
              </div>
              <button
                onClick={() => setIsRabOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded hover:bg-slate-800 text-xs cursor-pointer"
                title="Tutup Panel"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              <RabSummaryPanel
                rabSummary={rabSummary}
                onOpenExportModal={() => setIsExportModalOpen(true)}
              />
            </div>
          </aside>
        )}
      </div>

      {/* ─── Modal Export RAB Excel ─── */}
      <RabExportModal
        open={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        rabSummary={rabSummary}
        projectName={schematic.kop.namaPekerjaan || "Skematik_PLN"}
      />

      {/* ─── Modal Isian Data Gambar Survei UP3 Kupang ─── */}
      <SurveyDataModal
        open={isSurveyDataModalOpen}
        onClose={() => setIsSurveyDataModalOpen(false)}
        surveyData={surveyData}
        onChange={handleUpdateSurveyData}
        suggestedMeta={suggestedAutoMeta}
      />

      {/* ─── Modal Export Lembar Gambar Survei A2 ─── */}
      {isSurveyExportModalOpen && (
        <SurveyExportModal
          open={isSurveyExportModalOpen}
          onClose={() => setIsSurveyExportModalOpen(false)}
          schematic={schematic}
          surveyData={surveyData}
          onChangeSurveyData={handleUpdateSurveyData}
          onOpenDataModal={() => {
            setIsSurveyExportModalOpen(false);
            setIsSurveyDataModalOpen(true);
          }}
        />
      )}

      {/* ─── Modal Sinkron dari Peta ─── */}
      {isSyncModalOpen && mapSyncData && (
        <MapSyncModal
          open={isSyncModalOpen}
          onClose={() => setIsSyncModalOpen(false)}
          mapData={mapSyncData}
          currentSchematic={schematic}
          onApply={handleApplySync}
        />
      )}

      {/* ─── Toast Notifikasi Sinkronisasi Peta ─── */}
      {syncToast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-2xl font-bold text-xs flex items-center gap-3 animate-in fade-in slide-in-from-top-2 border border-amber-500/80">
          <span>🔄</span>
          <span>{syncToast}</span>
        </div>
      )}
    </div>
  );
}
