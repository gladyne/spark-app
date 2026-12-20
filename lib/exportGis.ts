import JSZip from "jszip";
import type {
  BoxAppConfig,
  Connection,
  GarduConfig,
  JunctionInfo,
  MapAnnotation,
  MapNote,
  PoleData,
  SchoorConfig,
  StandaloneBoxApp,
} from "../types/spark";
import type { LayerDrawData } from "./exportPdf";
import { haversineMeters } from "./geo";
import { resolveTitikPengambilanKeys } from "./geoRoads";
import {
  computeGroundedIndices,
  isDualSutmSkutr,
  isStatusExisting,
  layerHasJtm,
  poleSupportsJtm,
  resolveHostJunctionDisplayCode,
} from "./computePoleData";
import { resolveJunctionSets } from "./networkGrouping";
import { formatGarduUpratingText } from "./assetStyles";
import { formatMapNoteSummaryLines, getNoteWorks } from "./rab/specialWorkRab";
import { getMapNoteWorkMeta } from "./mapNoteStyles";

export type GisExportFormat = "kml" | "kmz" | "geojson" | "shapefile";

export interface GisExportInput {
  projectTitle: string;
  layers: LayerDrawData[];
  connections?: Connection[];
  junctions?: JunctionInfo[];
  mapNotes?: MapNote[];
  mapAnnotations?: MapAnnotation[];
  standaloneBoxApps?: StandaloneBoxApp[];
  includeNotesAndAnnotations?: boolean;
}

export interface GisLineFeature {
  id: string;
  name: string;
  assetType: string;
  jenisJaringan: string;
  status: string;
  konduktor: string;
  ukuranMm2: number;
  poleCount: number;
  lengthM: number;
  layerName: string;
  colorHex: string;
  dashed: boolean;
  /** Array of [lng, lat] */
  coords: [number, number][];
}

export interface GisPointFeature {
  id: string;
  name: string;
  category: "tiang" | "gardu" | "box_app" | "catatan";
  assetType: string;
  jenisJaringan: string;
  status: string;
  konstruksi: string;
  material: string;
  tinggiM: number;
  kekuatanDan: number;
  schoor: string;
  grounding: string;
  garduInfo: string;
  boxAppInfo: string;
  kva: string;
  titikPengambilan: boolean;
  description: string;
  layerName: string;
  colorHex: string;
  /** [lng, lat] */
  coord: [number, number];
}

export interface GisPolygonFeature {
  id: string;
  name: string;
  assetType: string;
  colorHex: string;
  /** Closed ring of [lng, lat] */
  ring: [number, number][];
}

export interface GisPreparedDataset {
  projectTitle: string;
  lines: GisLineFeature[];
  poles: GisPointFeature[];
  gardus: GisPointFeature[];
  boxApps: GisPointFeature[];
  notes: GisPointFeature[];
  annotationLines: GisLineFeature[];
  annotationPolygons: GisPolygonFeature[];
}

const WGS84_PRJ =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

function sanitizeFilename(raw: string): string {
  return (
    (raw || "SPARK_GIS")
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60) || "SPARK_GIS"
  );
}

function isValidCoord(c: unknown): c is [number, number] {
  return (
    Array.isArray(c) &&
    c.length >= 2 &&
    Number.isFinite(c[0]) &&
    Number.isFinite(c[1]) &&
    Math.abs(c[0]) <= 90 &&
    Math.abs(c[1]) <= 180
  );
}

function resolveLineLengthM(coordsLatLng: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < coordsLatLng.length; i++) {
    total += haversineMeters(
      coordsLatLng[i - 1][0],
      coordsLatLng[i - 1][1],
      coordsLatLng[i][0],
      coordsLatLng[i][1]
    );
  }
  return Math.round(total);
}

function resolveLayerColorHex(jenisJaringan: string, statusJaringan: string): {
  colorHex: string;
  dashed: boolean;
} {
  const isExist = isStatusExisting(statusJaringan);
  if (isExist) {
    if (jenisJaringan === "SKUTM") return { colorHex: "#6d28d9", dashed: false };
    if (jenisJaringan === "SKTM") return { colorHex: "#7c2d12", dashed: false };
    if (jenisJaringan === "SKTR") return { colorHex: "#166534", dashed: false };
    return {
      colorHex: "#111827",
      dashed: jenisJaringan === "SKUTR" || jenisJaringan === "SR",
    };
  }
  if (jenisJaringan === "SR") return { colorHex: "#0891b2", dashed: true };
  if (jenisJaringan === "SKUTR") return { colorHex: "#2563eb", dashed: true };
  if (jenisJaringan === "SKUTM") return { colorHex: "#7c3aed", dashed: false };
  if (jenisJaringan === "SKTM") return { colorHex: "#b45309", dashed: false };
  if (jenisJaringan === "SKTR") return { colorHex: "#15803d", dashed: false };
  return { colorHex: "#2563eb", dashed: false };
}

function formatGarduSummary(g: GarduConfig): string {
  if (g.uprating?.enabled) {
    return formatGarduUpratingText(
      g.namaGardu,
      g.uprating.trafoLama || g.trafo,
      g.uprating.trafoBaru || g.trafo
    );
  }
  const baseLabel = g.namaGardu ? `${g.namaGardu} (${g.jenis})` : `Gardu ${g.jenis}`;
  return `${baseLabel} · ${g.status} · ${g.trafo}`;
}

function formatBoxAppSummary(b: BoxAppConfig): string {
  const kva = b.kva || "41.5";
  const status = b.status || "Baru";
  const dudukan = b.dudukan || "Tiang";
  if (status === "Perubahan Daya") {
    return `${b.label || "Box APP"} (${dudukan} · PD ${b.oldKva || "23"} -> ${kva} kVA)`;
  }
  return `${b.label || "Box APP"} (${dudukan} · ${status} · ${kva} kVA)`;
}

/**
 * Menyiapkan seluruh fitur vektor GIS (Jalur Kabel, Tiang, Gardu, Box APP, Catatan, Anotasi)
 * dari data layer peta SPARK dengan koordinat WGS84 [lng, lat].
 */
export function buildGisDataset(input: GisExportInput): GisPreparedDataset {
  const includeNotesAndAnnotations = input.includeNotesAndAnnotations ?? true;
  const junctions = input.junctions || [];
  const connections = input.connections || [];
  const layers = input.layers || [];

  const { suppressedKeys } = resolveJunctionSets(layers, junctions);
  const titikPengambilanKeys = resolveTitikPengambilanKeys(layers, junctions, connections);

  const lines: GisLineFeature[] = [];
  const poles: GisPointFeature[] = [];
  const gardus: GisPointFeature[] = [];
  const boxApps: GisPointFeature[] = [];
  const notes: GisPointFeature[] = [];
  const annotationLines: GisLineFeature[] = [];
  const annotationPolygons: GisPolygonFeature[] = [];

  layers.forEach((l, layerIdx) => {
    const rawLineLatLng = (l.line && l.line.length >= 2 ? l.line : l.poles).filter(isValidCoord);
    const { colorHex, dashed } = resolveLayerColorHex(l.jenisJaringan, l.statusJaringan);
    const condName =
      l.kabelTipe ||
      l.kondukturJenis ||
      (l.jenisJaringan.includes("SKUTR") || l.jenisJaringan === "SR"
        ? "LVTC"
        : l.jenisJaringan === "SKUTM"
        ? "MVTIC"
        : l.jenisJaringan === "SKTM"
        ? "NA2XSEYBY"
        : l.jenisJaringan === "SKTR"
        ? "NYFGbY"
        : "AAAC/S");
    const condSize =
      (isDualSutmSkutr(l.jenisJaringan) ? l.kondukturUkuranTr : undefined) ||
      l.kondukturUkuran ||
      70;

    if (rawLineLatLng.length >= 2) {
      lines.push({
        id: `line_${l.id}_${layerIdx + 1}`,
        name: l.label || `${l.jenisJaringan} #${layerIdx + 1}`,
        assetType: l.underbuildHost ? `underbuild_${l.jenisJaringan}` : "jalur_jaringan",
        jenisJaringan: l.jenisJaringan,
        status: l.statusJaringan,
        konduktor: condName,
        ukuranMm2: condSize,
        poleCount: l.poles.length,
        lengthM: resolveLineLengthM(rawLineLatLng),
        layerName: l.label || `Layer ${layerIdx + 1}`,
        colorHex,
        dashed,
        coords: rawLineLatLng.map((c) => [c[1], c[0]]),
      });
    }

    // Underbuild overlay meminjam tiang host, tidak menambah titik tiang baru
    if (l.underbuildHost) return;

    const isKT = l.jenisJaringan === "SKTM" || l.jenisJaringan === "SKTR";
    const fallbackGrounded = l.poleData ? null : computeGroundedIndices(l.poles, l.poleTypes);
    const isLayerExist = isStatusExisting(l.statusJaringan);
    const isArresterNet = layerHasJtm(l.jenisJaringan) || l.jenisJaringan === "SKUTM";

    l.poles.forEach((pos, idx) => {
      if (!isValidCoord(pos)) return;
      if (suppressedKeys.has(`${l.id}-${idx}`)) return;

      const sisip = l.sisipPoles?.[idx];
      const grd = l.gardus?.[idx];
      const box = l.boxApps?.[idx];
      const sch: SchoorConfig | undefined = l.schoors?.[idx];
      const pd: PoleData | undefined = l.poleData?.[idx];
      const poleIsExist = isLayerExist && !sisip;

      const effMaterial = sisip?.material ?? l.materialTiang ?? "Beton";
      const effTinggi = sisip?.tinggi ?? l.tinggiTiang ?? (layerHasJtm(l.jenisJaringan) ? 12 : 9);
      const effKekuatan = sisip?.kekuatan ?? 200;
      const effStatus = sisip ? "Sisip Baru" : isLayerExist ? "Existing" : l.statusJaringan;
      const isStartPoint = titikPengambilanKeys.has(`${l.id}-${idx}`);

      const rawShort =
        l.poleTypes?.[idx]?.short ||
        l.konstruksiOverrides?.[idx] ||
        (isKT ? (idx === 0 || idx === l.poles.length - 1 ? "TRM" : "JNT") : "A1");
      const konstruksi = resolveHostJunctionDisplayCode(l, idx, rawShort, layers, junctions);

      const isGroundedPole = !poleIsExist && !isKT && (pd ? pd.isGrounded : Boolean(fallbackGrounded?.has(idx)));
      const allowJtm = poleSupportsJtm(l.jenisJaringan, sisip);
      const groundingText = isGroundedPole
        ? isArresterNet && allowJtm
          ? "LA (Arrester)"
          : "Grounding / Arde"
        : "";
      const schoorText = sch ? sch.jenis : "";
      const garduText = grd ? formatGarduSummary(grd) : "";
      const boxText = box ? formatBoxAppSummary(box) : "";

      const poleLabel = grd
        ? `G.${idx + 1}${grd.namaGardu ? ` (${grd.namaGardu})` : ""}`
        : `T.${idx + 1}`;

      const poleColor = poleIsExist
        ? "#111827"
        : effMaterial.toLowerCase().includes("baja")
        ? "#64748b"
        : "#16a34a";

      const descParts = [
        `Layer: ${l.label}`,
        `Jenis: ${l.jenisJaringan} (${effStatus})`,
        `Konstruksi: ${konstruksi}`,
        !isKT ? `Tiang: ${effMaterial} ${effTinggi}m / ${effKekuatan} daN` : `Tipe: ${konstruksi}`,
        schoorText ? `Schoor: ${schoorText}` : "",
        groundingText ? `Pembumian: ${groundingText}` : "",
        garduText ? `Gardu: ${garduText}` : "",
        boxText ? `Box APP: ${boxText}` : "",
        isStartPoint ? "Titik Pengambilan (Start)" : "",
      ].filter(Boolean);

      poles.push({
        id: `pole_${l.id}_${idx + 1}`,
        name: poleLabel,
        category: "tiang",
        assetType: isKT ? (idx === 0 || idx === l.poles.length - 1 ? "terminasi" : "jointing") : "tiang",
        jenisJaringan: l.jenisJaringan,
        status: effStatus,
        konstruksi,
        material: isKT ? "-" : effMaterial,
        tinggiM: isKT ? 0 : effTinggi,
        kekuatanDan: isKT ? 0 : effKekuatan,
        schoor: schoorText,
        grounding: groundingText,
        garduInfo: garduText,
        boxAppInfo: boxText,
        kva: grd?.trafo || box?.kva || "",
        titikPengambilan: isStartPoint,
        description: descParts.join(" | "),
        layerName: l.label,
        colorHex: poleColor,
        coord: [pos[1], pos[0]],
      });

      if (grd) {
        gardus.push({
          id: `gardu_${l.id}_${idx + 1}`,
          name: grd.namaGardu ? `${grd.namaGardu} (${grd.jenis})` : `Gardu ${grd.jenis} T.${idx + 1}`,
          category: "gardu",
          assetType: "gardu",
          jenisJaringan: l.jenisJaringan,
          status: grd.status || effStatus,
          konstruksi,
          material: effMaterial,
          tinggiM: effTinggi,
          kekuatanDan: effKekuatan,
          schoor: schoorText,
          grounding: groundingText,
          garduInfo: garduText,
          boxAppInfo: boxText,
          kva: grd.uprating?.enabled ? grd.uprating.trafoBaru : grd.trafo,
          titikPengambilan: isStartPoint,
          description: `${garduText} · Layer: ${l.label}`,
          layerName: l.label,
          colorHex: grd.status === "Existing" ? "#475569" : "#9333ea",
          coord: [pos[1], pos[0]],
        });
      }

      if (box) {
        boxApps.push({
          id: `boxapp_${l.id}_${idx + 1}`,
          name: box.label || `Box APP T.${idx + 1}`,
          category: "box_app",
          assetType: "box_app",
          jenisJaringan: l.jenisJaringan,
          status: box.status || "Baru",
          konstruksi,
          material: effMaterial,
          tinggiM: effTinggi,
          kekuatanDan: effKekuatan,
          schoor: "",
          grounding: "",
          garduInfo: "",
          boxAppInfo: formatBoxAppSummary(box),
          kva: box.kva || "41.5",
          titikPengambilan: false,
          description: `${formatBoxAppSummary(box)} · Layer: ${l.label}`,
          layerName: l.label,
          colorHex: "#0284c7",
          coord: [pos[1], pos[0]],
        });
      }
    });
  });

  // Standalone Box APP (Tembok / Mandiri)
  (input.standaloneBoxApps || []).forEach((sb, idx) => {
    if (!Number.isFinite(sb.lat) || !Number.isFinite(sb.lng)) return;
    const summary = formatBoxAppSummary(sb.config);
    boxApps.push({
      id: `boxapp_standalone_${idx + 1}`,
      name: sb.config.label || `Box APP Mandiri #${idx + 1}`,
      category: "box_app",
      assetType: "box_app",
      jenisJaringan: "JTR",
      status: sb.config.status || "Baru",
      konstruksi: sb.config.dudukan || "Tembok",
      material: "-",
      tinggiM: 0,
      kekuatanDan: 0,
      schoor: "",
      grounding: "",
      garduInfo: "",
      boxAppInfo: summary,
      kva: sb.config.kva || "41.5",
      titikPengambilan: false,
      description: summary,
      layerName: "Box APP Mandiri",
      colorHex: "#0284c7",
      coord: [sb.lng, sb.lat],
    });
  });

  if (includeNotesAndAnnotations) {
    (input.mapNotes || []).forEach((note, idx) => {
      if (!Number.isFinite(note.lat) || !Number.isFinite(note.lng)) return;
      const works = getNoteWorks(note);
      const workTag = works.map((w) => getMapNoteWorkMeta(w).shortTag).join(" + ");
      const rabLines = formatMapNoteSummaryLines(note);
      notes.push({
        id: `note_${idx + 1}`,
        name: workTag ? `${workTag}${note.targetLabel ? ` · ${note.targetLabel}` : ""}` : `Catatan #${idx + 1}`,
        category: "catatan",
        assetType: workTag ? "pekerjaan_khusus" : "catatan",
        jenisJaringan: workTag || "Catatan",
        status: "Catatan",
        konstruksi: "",
        material: "",
        tinggiM: 0,
        kekuatanDan: 0,
        schoor: "",
        grounding: "",
        garduInfo: note.targetLabel || "",
        boxAppInfo: "",
        kva: "",
        titikPengambilan: false,
        description: [note.text, ...rabLines].filter(Boolean).join(" | "),
        layerName: "Catatan Gambar",
        colorHex: "#d97706",
        coord: [note.lng, note.lat],
      });
    });

    (input.mapAnnotations || []).forEach((ann, idx) => {
      const validPts = (ann.points || []).filter(isValidCoord);
      if (validPts.length < 2) return;
      if (ann.kind === "rect") {
        const [p1, p2] = validPts;
        const minLat = Math.min(p1[0], p2[0]);
        const maxLat = Math.max(p1[0], p2[0]);
        const minLng = Math.min(p1[1], p2[1]);
        const maxLng = Math.max(p1[1], p2[1]);
        annotationPolygons.push({
          id: `ann_poly_${idx + 1}`,
          name: ann.label || `Kotak #${idx + 1}`,
          assetType: "anotasi_kotak",
          colorHex: ann.color || "#0284c7",
          ring: [
            [minLng, minLat],
            [maxLng, minLat],
            [maxLng, maxLat],
            [minLng, maxLat],
            [minLng, minLat],
          ],
        });
      } else if (ann.kind === "ellipse") {
        const [p1, p2] = validPts;
        const cLat = (p1[0] + p2[0]) / 2;
        const cLng = (p1[1] + p2[1]) / 2;
        const rLat = Math.abs(p2[0] - p1[0]) / 2;
        const rLng = Math.abs(p2[1] - p1[1]) / 2;
        const ring: [number, number][] = [];
        for (let s = 0; s <= 24; s++) {
          const ang = (s / 24) * Math.PI * 2;
          ring.push([cLng + Math.cos(ang) * rLng, cLat + Math.sin(ang) * rLat]);
        }
        annotationPolygons.push({
          id: `ann_poly_${idx + 1}`,
          name: ann.label || `Elips #${idx + 1}`,
          assetType: "anotasi_elips",
          colorHex: ann.color || "#0284c7",
          ring,
        });
      } else {
        annotationLines.push({
          id: `ann_line_${idx + 1}`,
          name: ann.label || `${ann.kind === "fence" ? "Pagar" : "Garis/Panah"} #${idx + 1}`,
          assetType: `anotasi_${ann.kind}`,
          jenisJaringan: ann.kind,
          status: "Simbol Peta",
          konduktor: "",
          ukuranMm2: 0,
          poleCount: 0,
          lengthM: resolveLineLengthM(validPts),
          layerName: "Simbol Peta",
          colorHex: ann.color || "#0284c7",
          dashed: Boolean(ann.dashed),
          coords: validPts.map((c) => [c[1], c[0]]),
        });
      }
    });
  }

  return {
    projectTitle: input.projectTitle || "SPARK_GIS",
    lines,
    poles,
    gardus,
    boxApps,
    notes,
    annotationLines,
    annotationPolygons,
  };
}

// ─── 1. GeoJSON Export (.geojson) ─────────────────────────────────────────────

export function buildGeoJsonString(dataset: GisPreparedDataset): string {
  const features: Array<{
    type: "Feature";
    geometry:
      | { type: "Point"; coordinates: [number, number] }
      | { type: "LineString"; coordinates: [number, number][] }
      | { type: "Polygon"; coordinates: [number, number][][] };
    properties: Record<string, string | number | boolean>;
  }> = [];

  dataset.lines.forEach((ln) => {
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: ln.coords },
      properties: {
        id: ln.id,
        name: ln.name,
        asset_type: ln.assetType,
        jenis_jaringan: ln.jenisJaringan,
        status: ln.status,
        konduktor: ln.konduktor,
        ukuran_mm2: ln.ukuranMm2,
        jumlah_tiang: ln.poleCount,
        panjang_m: ln.lengthM,
        panjang_km: Number((ln.lengthM / 1000).toFixed(3)),
        layer: ln.layerName,
        stroke: ln.colorHex,
      },
    });
  });

  const pushPointFeatures = (pts: GisPointFeature[]) => {
    pts.forEach((pt) => {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: pt.coord },
        properties: {
          id: pt.id,
          name: pt.name,
          category: pt.category,
          asset_type: pt.assetType,
          jenis_jaringan: pt.jenisJaringan,
          status: pt.status,
          konstruksi: pt.konstruksi,
          material: pt.material,
          tinggi_m: pt.tinggiM,
          kekuatan_dan: pt.kekuatanDan,
          schoor: pt.schoor,
          grounding: pt.grounding,
          gardu: pt.garduInfo,
          box_app: pt.boxAppInfo,
          kva: pt.kva,
          titik_pengambilan: pt.titikPengambilan,
          layer: pt.layerName,
          description: pt.description,
          lat: Number(pt.coord[1].toFixed(7)),
          lng: Number(pt.coord[0].toFixed(7)),
          "marker-color": pt.colorHex,
        },
      });
    });
  };

  pushPointFeatures(dataset.poles);
  pushPointFeatures(dataset.gardus);
  pushPointFeatures(dataset.boxApps);
  pushPointFeatures(dataset.notes);

  dataset.annotationLines.forEach((ln) => {
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: ln.coords },
      properties: {
        id: ln.id,
        name: ln.name,
        asset_type: ln.assetType,
        panjang_m: ln.lengthM,
        layer: ln.layerName,
        stroke: ln.colorHex,
      },
    });
  });

  dataset.annotationPolygons.forEach((pg) => {
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: [pg.ring] },
      properties: {
        id: pg.id,
        name: pg.name,
        asset_type: pg.assetType,
        stroke: pg.colorHex,
      },
    });
  });

  return JSON.stringify(
    {
      type: "FeatureCollection",
      name: dataset.projectTitle,
      metadata: {
        generator: "SPARK PLN",
        crs: "EPSG:4326",
        exportedAt: new Date().toISOString(),
      },
      features,
    },
    null,
    2
  );
}

// ─── 2. KML / KMZ Export (.kml & .kmz) ────────────────────────────────────────

function escXml(str: string): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function hexToKmlColor(hex: string, alphaHex = "ff"): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 6) {
    const r = clean.slice(0, 2);
    const g = clean.slice(2, 4);
    const b = clean.slice(4, 6);
    return `${alphaHex}${b}${g}${r}`.toLowerCase();
  }
  return `${alphaHex}eb6325`;
}

function buildHtmlDescriptionTable(rows: Array<[string, string]>): string {
  const trs = rows
    .filter(([, v]) => Boolean(v && v.trim()))
    .map(
      ([k, v]) =>
        `<tr><td style="padding:2px 6px;font-weight:bold;color:#334155;">${escXml(k)}</td><td style="padding:2px 6px;color:#0f172a;">${escXml(v)}</td></tr>`
    )
    .join("");
  return `<![CDATA[<table border="1" cellspacing="0" cellpadding="2" style="border-collapse:collapse;font-family:sans-serif;font-size:12px;">${trs}</table>]]>`;
}

function buildExtendedDataXml(attrs: Record<string, string | number | boolean>): string {
  const items = Object.entries(attrs)
    .filter(([, val]) => val !== "" && val !== undefined && val !== null)
    .map(
      ([key, val]) =>
        `<Data name="${escXml(key)}"><value>${escXml(String(val))}</value></Data>`
    )
    .join("");
  return items ? `<ExtendedData>${items}</ExtendedData>` : "";
}

export function buildKmlString(dataset: GisPreparedDataset): string {
  const styleMap = new Map<string, string>();
  const styleXml: string[] = [];

  const ensureLineStyle = (colorHex: string, width = 3): string => {
    const id = `line_${colorHex.replace("#", "")}_${width}`;
    if (!styleMap.has(id)) {
      styleMap.set(id, id);
      styleXml.push(
        `<Style id="${id}"><LineStyle><color>${hexToKmlColor(colorHex)}</color><width>${width}</width></LineStyle></Style>`
      );
    }
    return `#${id}`;
  };

  const ensurePointStyle = (colorHex: string, iconKind: "pole" | "gardu" | "box" | "note"): string => {
    const id = `pt_${iconKind}_${colorHex.replace("#", "")}`;
    if (!styleMap.has(id)) {
      styleMap.set(id, id);
      const href =
        iconKind === "gardu"
          ? "http://maps.google.com/mapfiles/kml/shapes/triangle.png"
          : iconKind === "box"
          ? "http://maps.google.com/mapfiles/kml/shapes/square.png"
          : iconKind === "note"
          ? "http://maps.google.com/mapfiles/kml/shapes/info-i.png"
          : "http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png";
      const scale = iconKind === "gardu" ? "1.0" : iconKind === "pole" ? "0.8" : "0.9";
      styleXml.push(
        `<Style id="${id}"><IconStyle><color>${hexToKmlColor(colorHex)}</color><scale>${scale}</scale><Icon><href>${href}</href></Icon></IconStyle><LabelStyle><scale>0.75</scale></LabelStyle></Style>`
      );
    }
    return `#${id}`;
  };

  const ensurePolyStyle = (colorHex: string): string => {
    const id = `poly_${colorHex.replace("#", "")}`;
    if (!styleMap.has(id)) {
      styleMap.set(id, id);
      styleXml.push(
        `<Style id="${id}"><LineStyle><color>${hexToKmlColor(colorHex)}</color><width>2</width></LineStyle><PolyStyle><color>${hexToKmlColor(colorHex, "33")}</color></PolyStyle></Style>`
      );
    }
    return `#${id}`;
  };

  const linePlacemarks = dataset.lines
    .map((ln) => {
      const styleUrl = ensureLineStyle(ln.colorHex, ln.jenisJaringan.includes("SUTM") ? 4 : 3);
      const coordStr = ln.coords.map(([lng, lat]) => `${lng.toFixed(7)},${lat.toFixed(7)},0`).join(" ");
      return `<Placemark><name>${escXml(ln.name)}</name><styleUrl>${styleUrl}</styleUrl><description>${buildHtmlDescriptionTable([
        ["Layer", ln.layerName],
        ["Jenis Jaringan", ln.jenisJaringan],
        ["Status", ln.status],
        ["Konduktor", `${ln.konduktor} ${ln.ukuranMm2} mm2`],
        ["Jumlah Tiang", String(ln.poleCount)],
        ["Panjang", `${ln.lengthM} m (${(ln.lengthM / 1000).toFixed(3)} km)`],
      ])}</description>${buildExtendedDataXml({
        id: ln.id,
        asset_type: ln.assetType,
        jenis: ln.jenisJaringan,
        status: ln.status,
        konduktor: ln.konduktor,
        ukuran_mm2: ln.ukuranMm2,
        panjang_m: ln.lengthM,
      })}<LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString></Placemark>`;
    })
    .join("\n");

  const renderPointPlacemark = (
    pt: GisPointFeature,
    iconKind: "pole" | "gardu" | "box" | "note"
  ) => {
    const styleUrl = ensurePointStyle(pt.colorHex, iconKind);
    return `<Placemark><name>${escXml(pt.name)}</name><styleUrl>${styleUrl}</styleUrl><description>${buildHtmlDescriptionTable([
      ["Layer", pt.layerName],
      ["Tipe Aset", pt.assetType],
      ["Jenis Jaringan", pt.jenisJaringan],
      ["Status", pt.status],
      ["Konstruksi", pt.konstruksi],
      ["Material", pt.material !== "-" ? `${pt.material} ${pt.tinggiM}m / ${pt.kekuatanDan} daN` : "-"],
      ["Schoor", pt.schoor],
      ["Pembumian", pt.grounding],
      ["Gardu", pt.garduInfo],
      ["Box APP", pt.boxAppInfo],
      ["Titik Pengambilan", pt.titikPengambilan ? "Ya" : ""],
      ["Koordinat", `${pt.coord[1].toFixed(6)}, ${pt.coord[0].toFixed(6)}`],
    ])}</description>${buildExtendedDataXml({
      id: pt.id,
      asset_type: pt.assetType,
      jenis: pt.jenisJaringan,
      status: pt.status,
      konstruksi: pt.konstruksi,
      material: pt.material,
      tinggi_m: pt.tinggiM,
      kekuatan_dan: pt.kekuatanDan,
      schoor: pt.schoor,
      grounding: pt.grounding,
      gardu: pt.garduInfo,
      box_app: pt.boxAppInfo,
      kva: pt.kva,
      lat: pt.coord[1].toFixed(7),
      lng: pt.coord[0].toFixed(7),
    })}<Point><coordinates>${pt.coord[0].toFixed(7)},${pt.coord[1].toFixed(7)},0</coordinates></Point></Placemark>`;
  };

  const polePlacemarks = dataset.poles.map((p) => renderPointPlacemark(p, "pole")).join("\n");
  const garduPlacemarks = dataset.gardus.map((g) => renderPointPlacemark(g, "gardu")).join("\n");
  const boxPlacemarks = dataset.boxApps.map((b) => renderPointPlacemark(b, "box")).join("\n");
  const notePlacemarks = dataset.notes.map((n) => renderPointPlacemark(n, "note")).join("\n");

  const annLinePlacemarks = dataset.annotationLines
    .map((ln) => {
      const styleUrl = ensureLineStyle(ln.colorHex, 2);
      const coordStr = ln.coords.map(([lng, lat]) => `${lng.toFixed(7)},${lat.toFixed(7)},0`).join(" ");
      return `<Placemark><name>${escXml(ln.name)}</name><styleUrl>${styleUrl}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString></Placemark>`;
    })
    .join("\n");

  const annPolyPlacemarks = dataset.annotationPolygons
    .map((pg) => {
      const styleUrl = ensurePolyStyle(pg.colorHex);
      const coordStr = pg.ring.map(([lng, lat]) => `${lng.toFixed(7)},${lat.toFixed(7)},0`).join(" ");
      return `<Placemark><name>${escXml(pg.name)}</name><styleUrl>${styleUrl}</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>${coordStr}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
    })
    .join("\n");

  const folders: string[] = [];
  if (linePlacemarks) folders.push(`<Folder><name>Jalur Jaringan (Kabel)</name>${linePlacemarks}</Folder>`);
  if (polePlacemarks) folders.push(`<Folder><name>Tiang &amp; Konstruksi</name>${polePlacemarks}</Folder>`);
  if (garduPlacemarks) folders.push(`<Folder><name>Gardu Distribusi</name>${garduPlacemarks}</Folder>`);
  if (boxPlacemarks) folders.push(`<Folder><name>Box APP</name>${boxPlacemarks}</Folder>`);
  if (notePlacemarks || annLinePlacemarks || annPolyPlacemarks) {
    folders.push(
      `<Folder><name>Catatan &amp; Simbol Peta</name>${notePlacemarks}${annLinePlacemarks}${annPolyPlacemarks}</Folder>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escXml(dataset.projectTitle)}</name>
    <description>Diekspor dari SPARK PLN (Sistem Pemetaan Pintar Rencana Kelistrikan)</description>
    ${styleXml.join("\n    ")}
    ${folders.join("\n    ")}
  </Document>
</kml>`;
}

// ─── 3. ESRI Shapefile Writer (.shp, .shx, .dbf, .prj inside .zip) ──────────

interface DbfFieldSpec {
  name: string; // max 10 ASCII chars
  type: "C" | "N";
  length: number;
  decimals?: number;
}

const textEncoder = new TextEncoder();

function toSafeAscii(str: string): string {
  return String(str ?? "")
    .replace(/²/g, "2")
    .replace(/°/g, " deg")
    .replace(/→|->/g, "->")
    .replace(/[•·]/g, "-")
    .replace(/[^\x20-\x7E]/g, " ");
}

function buildDbfBuffer(
  fields: DbfFieldSpec[],
  rows: Array<Record<string, string | number>>
): Uint8Array {
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((acc, f) => acc + f.length, 0);
  const totalBytes = headerLength + rows.length * recordLength + 1;

  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const now = new Date();
  view.setUint8(0, 0x03); // dBASE III
  view.setUint8(1, now.getFullYear() - 1900);
  view.setUint8(2, now.getMonth() + 1);
  view.setUint8(3, now.getDate());
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);

  let fieldDescOffset = 32;
  fields.forEach((f) => {
    const cleanName = f.name.slice(0, 10).toUpperCase();
    const encodedName = textEncoder.encode(cleanName);
    bytes.set(encodedName.slice(0, 11), fieldDescOffset);
    view.setUint8(fieldDescOffset + 11, f.type.charCodeAt(0));
    view.setUint8(fieldDescOffset + 16, f.length);
    view.setUint8(fieldDescOffset + 17, f.decimals ?? 0);
    fieldDescOffset += 32;
  });
  view.setUint8(fieldDescOffset, 0x0d);

  let rowOffset = headerLength;
  rows.forEach((row) => {
    view.setUint8(rowOffset, 0x20); // valid record flag
    let colOffset = rowOffset + 1;
    fields.forEach((f) => {
      bytes.fill(0x20, colOffset, colOffset + f.length);
      const raw = row[f.name];
      if (f.type === "N") {
        const num = typeof raw === "number" && Number.isFinite(raw) ? raw : Number(raw || 0);
        const formatted = Number.isFinite(num)
          ? (f.decimals ? num.toFixed(f.decimals) : String(Math.round(num)))
          : "0";
        const trimmed = formatted.slice(0, f.length);
        const encoded = textEncoder.encode(trimmed);
        // Right-align numeric fields in dBASE
        const startPos = colOffset + Math.max(0, f.length - encoded.length);
        bytes.set(encoded.slice(0, f.length), startPos);
      } else {
        const str = toSafeAscii(String(raw ?? ""));
        const encoded = textEncoder.encode(str).slice(0, f.length);
        bytes.set(encoded, colOffset);
      }
      colOffset += f.length;
    });
    rowOffset += recordLength;
  });

  view.setUint8(totalBytes - 1, 0x1a); // EOF marker
  return bytes;
}

function writeShpHeader(
  view: DataView,
  fileLengthWords: number,
  shapeType: 1 | 3,
  bbox: { xmin: number; ymin: number; xmax: number; ymax: number }
) {
  view.setInt32(0, 9994, false); // Big-endian magic
  view.setInt32(24, fileLengthWords, false);
  view.setInt32(28, 1000, true); // Version
  view.setInt32(32, shapeType, true);
  view.setFloat64(36, bbox.xmin, true);
  view.setFloat64(44, bbox.ymin, true);
  view.setFloat64(52, bbox.xmax, true);
  view.setFloat64(60, bbox.ymax, true);
}

function buildPointShapefileSet(
  fields: DbfFieldSpec[],
  points: Array<{ coord: [number, number]; attrs: Record<string, string | number> }>
): { shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array; prj: string } {
  const recBytes = 28; // 8-byte header + 20-byte Point content
  const contentWords = 10;
  const shpLenBytes = 100 + points.length * recBytes;
  const shxLenBytes = 100 + points.length * 8;

  const shpBuf = new ArrayBuffer(shpLenBytes);
  const shpView = new DataView(shpBuf);
  const shxBuf = new ArrayBuffer(shxLenBytes);
  const shxView = new DataView(shxBuf);

  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;

  points.forEach((pt, idx) => {
    const [lng, lat] = pt.coord;
    if (lng < xmin) xmin = lng;
    if (lng > xmax) xmax = lng;
    if (lat < ymin) ymin = lat;
    if (lat > ymax) ymax = lat;

    const shpOffset = 100 + idx * recBytes;
    shpView.setInt32(shpOffset, idx + 1, false);
    shpView.setInt32(shpOffset + 4, contentWords, false);
    shpView.setInt32(shpOffset + 8, 1, true);
    shpView.setFloat64(shpOffset + 12, lng, true);
    shpView.setFloat64(shpOffset + 20, lat, true);

    const shxOffset = 100 + idx * 8;
    shxView.setInt32(shxOffset, shpOffset / 2, false);
    shxView.setInt32(shxOffset + 4, contentWords, false);
  });

  const bbox = points.length > 0 ? { xmin, ymin, xmax, ymax } : { xmin: 0, ymin: 0, xmax: 0, ymax: 0 };
  writeShpHeader(shpView, shpLenBytes / 2, 1, bbox);
  writeShpHeader(shxView, shxLenBytes / 2, 1, bbox);

  return {
    shp: new Uint8Array(shpBuf),
    shx: new Uint8Array(shxBuf),
    dbf: buildDbfBuffer(
      fields,
      points.map((p) => p.attrs)
    ),
    prj: WGS84_PRJ,
  };
}

function buildPolylineShapefileSet(
  fields: DbfFieldSpec[],
  lines: Array<{ coords: [number, number][]; attrs: Record<string, string | number> }>
): { shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array; prj: string } {
  const recInfos = lines.map((ln) => {
    const nPts = ln.coords.length;
    const contentBytes = 44 + 4 + nPts * 16; // shapeType(4) + box(32) + numParts(4) + numPoints(4) + parts[1](4) + points
    return {
      ln,
      contentBytes,
      contentWords: contentBytes / 2,
      totalBytes: 8 + contentBytes,
    };
  });

  const shpLenBytes = 100 + recInfos.reduce((a, r) => a + r.totalBytes, 0);
  const shxLenBytes = 100 + recInfos.length * 8;

  const shpBuf = new ArrayBuffer(shpLenBytes);
  const shpView = new DataView(shpBuf);
  const shxBuf = new ArrayBuffer(shxLenBytes);
  const shxView = new DataView(shxBuf);

  let gXmin = Infinity;
  let gYmin = Infinity;
  let gXmax = -Infinity;
  let gYmax = -Infinity;
  let cursor = 100;

  recInfos.forEach((rec, idx) => {
    const coords = rec.ln.coords;
    let xmin = Infinity;
    let ymin = Infinity;
    let xmax = -Infinity;
    let ymax = -Infinity;
    coords.forEach(([lng, lat]) => {
      if (lng < xmin) xmin = lng;
      if (lng > xmax) xmax = lng;
      if (lat < ymin) ymin = lat;
      if (lat > ymax) ymax = lat;
      if (lng < gXmin) gXmin = lng;
      if (lng > gXmax) gXmax = lng;
      if (lat < gYmin) gYmin = lat;
      if (lat > gYmax) gYmax = lat;
    });

    const shxOffset = 100 + idx * 8;
    shxView.setInt32(shxOffset, cursor / 2, false);
    shxView.setInt32(shxOffset + 4, rec.contentWords, false);

    shpView.setInt32(cursor, idx + 1, false);
    shpView.setInt32(cursor + 4, rec.contentWords, false);
    const cOff = cursor + 8;
    shpView.setInt32(cOff, 3, true); // PolyLine
    shpView.setFloat64(cOff + 4, xmin, true);
    shpView.setFloat64(cOff + 12, ymin, true);
    shpView.setFloat64(cOff + 20, xmax, true);
    shpView.setFloat64(cOff + 28, ymax, true);
    shpView.setInt32(cOff + 36, 1, true); // numParts
    shpView.setInt32(cOff + 40, coords.length, true); // numPoints
    shpView.setInt32(cOff + 44, 0, true); // parts[0]

    let ptOff = cOff + 48;
    coords.forEach(([lng, lat]) => {
      shpView.setFloat64(ptOff, lng, true);
      shpView.setFloat64(ptOff + 8, lat, true);
      ptOff += 16;
    });

    cursor += rec.totalBytes;
  });

  const bbox =
    recInfos.length > 0
      ? { xmin: gXmin, ymin: gYmin, xmax: gXmax, ymax: gYmax }
      : { xmin: 0, ymin: 0, xmax: 0, ymax: 0 };
  writeShpHeader(shpView, shpLenBytes / 2, 3, bbox);
  writeShpHeader(shxView, shxLenBytes / 2, 3, bbox);

  return {
    shp: new Uint8Array(shpBuf),
    shx: new Uint8Array(shxBuf),
    dbf: buildDbfBuffer(
      fields,
      lines.map((l) => l.attrs)
    ),
    prj: WGS84_PRJ,
  };
}

export async function buildShapefileZipBlob(dataset: GisPreparedDataset): Promise<Blob> {
  const zip = new JSZip();

  const addLayerToZip = (
    name: string,
    files: { shp: Uint8Array; shx: Uint8Array; dbf: Uint8Array; prj: string }
  ) => {
    zip.file(`${name}.shp`, files.shp);
    zip.file(`${name}.shx`, files.shx);
    zip.file(`${name}.dbf`, files.dbf);
    zip.file(`${name}.prj`, files.prj);
  };

  if (dataset.lines.length > 0) {
    const lineFields: DbfFieldSpec[] = [
      { name: "ID", type: "C", length: 32 },
      { name: "NAME", type: "C", length: 80 },
      { name: "ASSET_TYPE", type: "C", length: 24 },
      { name: "JENIS", type: "C", length: 32 },
      { name: "STATUS", type: "C", length: 20 },
      { name: "KONDUKTOR", type: "C", length: 24 },
      { name: "UKURAN_MM2", type: "N", length: 8, decimals: 0 },
      { name: "TIANG_CNT", type: "N", length: 8, decimals: 0 },
      { name: "PANJANG_M", type: "N", length: 10, decimals: 0 },
      { name: "LAYER", type: "C", length: 64 },
    ];
    addLayerToZip(
      "jalur_jaringan",
      buildPolylineShapefileSet(
        lineFields,
        dataset.lines.map((ln) => ({
          coords: ln.coords,
          attrs: {
            ID: ln.id,
            NAME: ln.name,
            ASSET_TYPE: ln.assetType,
            JENIS: ln.jenisJaringan,
            STATUS: ln.status,
            KONDUKTOR: ln.konduktor,
            UKURAN_MM2: ln.ukuranMm2,
            TIANG_CNT: ln.poleCount,
            PANJANG_M: ln.lengthM,
            LAYER: ln.layerName,
          },
        }))
      )
    );
  }

  if (dataset.poles.length > 0) {
    const poleFields: DbfFieldSpec[] = [
      { name: "ID", type: "C", length: 32 },
      { name: "NAME", type: "C", length: 48 },
      { name: "ASSET_TYPE", type: "C", length: 20 },
      { name: "JENIS", type: "C", length: 30 },
      { name: "STATUS", type: "C", length: 20 },
      { name: "KONSTRUKSI", type: "C", length: 28 },
      { name: "MATERIAL", type: "C", length: 12 },
      { name: "TINGGI_M", type: "N", length: 6, decimals: 0 },
      { name: "KEKUATAN", type: "N", length: 6, decimals: 0 },
      { name: "SCHOOR", type: "C", length: 16 },
      { name: "GROUNDING", type: "C", length: 20 },
      { name: "GARDU", type: "C", length: 48 },
      { name: "BOX_APP", type: "C", length: 48 },
      { name: "TITIK_AWAL", type: "C", length: 6 },
      { name: "LAYER", type: "C", length: 64 },
      { name: "LAT", type: "N", length: 13, decimals: 7 },
      { name: "LNG", type: "N", length: 13, decimals: 7 },
    ];
    addLayerToZip(
      "tiang_konstruksi",
      buildPointShapefileSet(
        poleFields,
        dataset.poles.map((pt) => ({
          coord: pt.coord,
          attrs: {
            ID: pt.id,
            NAME: pt.name,
            ASSET_TYPE: pt.assetType,
            JENIS: pt.jenisJaringan,
            STATUS: pt.status,
            KONSTRUKSI: pt.konstruksi,
            MATERIAL: pt.material,
            TINGGI_M: pt.tinggiM,
            KEKUATAN: pt.kekuatanDan,
            SCHOOR: pt.schoor,
            GROUNDING: pt.grounding,
            GARDU: pt.garduInfo,
            BOX_APP: pt.boxAppInfo,
            TITIK_AWAL: pt.titikPengambilan ? "YA" : "TIDAK",
            LAYER: pt.layerName,
            LAT: pt.coord[1],
            LNG: pt.coord[0],
          },
        }))
      )
    );
  }

  const specialPoints = [...dataset.gardus, ...dataset.boxApps, ...dataset.notes];
  if (specialPoints.length > 0) {
    const ptFields: DbfFieldSpec[] = [
      { name: "ID", type: "C", length: 32 },
      { name: "NAME", type: "C", length: 64 },
      { name: "ASSET_TYPE", type: "C", length: 24 },
      { name: "JENIS", type: "C", length: 30 },
      { name: "STATUS", type: "C", length: 20 },
      { name: "KVA", type: "C", length: 16 },
      { name: "DETAIL", type: "C", length: 120 },
      { name: "LAYER", type: "C", length: 48 },
      { name: "LAT", type: "N", length: 13, decimals: 7 },
      { name: "LNG", type: "N", length: 13, decimals: 7 },
    ];
    addLayerToZip(
      "gardu_app_catatan",
      buildPointShapefileSet(
        ptFields,
        specialPoints.map((pt) => ({
          coord: pt.coord,
          attrs: {
            ID: pt.id,
            NAME: pt.name,
            ASSET_TYPE: pt.assetType,
            JENIS: pt.jenisJaringan,
            STATUS: pt.status,
            KVA: pt.kva,
            DETAIL: pt.description,
            LAYER: pt.layerName,
            LAT: pt.coord[1],
            LNG: pt.coord[0],
          },
        }))
      )
    );
  }

  if (dataset.annotationLines.length > 0) {
    const annFields: DbfFieldSpec[] = [
      { name: "ID", type: "C", length: 32 },
      { name: "NAME", type: "C", length: 64 },
      { name: "ASSET_TYPE", type: "C", length: 24 },
      { name: "WARNA", type: "C", length: 12 },
      { name: "PANJANG_M", type: "N", length: 10, decimals: 0 },
    ];
    addLayerToZip(
      "simbol_garis",
      buildPolylineShapefileSet(
        annFields,
        dataset.annotationLines.map((ln) => ({
          coords: ln.coords,
          attrs: {
            ID: ln.id,
            NAME: ln.name,
            ASSET_TYPE: ln.assetType,
            WARNA: ln.colorHex,
            PANJANG_M: ln.lengthM,
          },
        }))
      )
    );
  }

  zip.file(
    "README_SPARK_GIS.txt",
    [
      `SPARK GIS Shapefile Export - ${dataset.projectTitle}`,
      `CRS: WGS 84 (EPSG:4326)`,
      `Tanggal Export: ${new Date().toISOString()}`,
      ``,
      `Layer yang disertakan:`,
      `- jalur_jaringan.*    : ${dataset.lines.length} jalur kabel`,
      `- tiang_konstruksi.*  : ${dataset.poles.length} titik tiang/terminasi`,
      `- gardu_app_catatan.* : ${specialPoints.length} titik gardu, Box APP, dan catatan`,
      `- simbol_garis.*      : ${dataset.annotationLines.length} garis/pagar simbol peta`,
    ].join("\n")
  );

  return zip.generateAsync({ type: "blob" });
}

// ─── Browser Download Helper ──────────────────────────────────────────────────

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportProjectGis(
  input: GisExportInput,
  format: GisExportFormat
): Promise<GisPreparedDataset> {
  const dataset = buildGisDataset(input);
  const safeTitle = sanitizeFilename(input.projectTitle);
  const dateStr = new Date().toISOString().slice(0, 10);

  if (format === "geojson") {
    const json = buildGeoJsonString(dataset);
    triggerBlobDownload(
      new Blob([json], { type: "application/geo+json;charset=utf-8" }),
      `GIS_${safeTitle}_${dateStr}.geojson`
    );
    return dataset;
  }

  if (format === "kml") {
    const kml = buildKmlString(dataset);
    triggerBlobDownload(
      new Blob([kml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8" }),
      `KML_${safeTitle}_${dateStr}.kml`
    );
    return dataset;
  }

  if (format === "kmz") {
    const kml = buildKmlString(dataset);
    const zip = new JSZip();
    zip.file("doc.kml", kml);
    const blob = await zip.generateAsync({ type: "blob" });
    triggerBlobDownload(blob, `KMZ_${safeTitle}_${dateStr}.kmz`);
    return dataset;
  }

  const shpZipBlob = await buildShapefileZipBlob(dataset);
  triggerBlobDownload(shpZipBlob, `SHP_GIS_${safeTitle}_${dateStr}.zip`);
  return dataset;
}
