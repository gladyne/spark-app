import { NextRequest, NextResponse } from "next/server";
import type { GeoRoadSegment } from "../../../lib/geoRoads";

const OVERPASS_ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
];

const INCLUDED_HIGHWAYS = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "track",
  "road",
]);

const SERVER_CACHE = new Map<string, { ts: number; roads: GeoRoadSegment[] }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;

function classifyHighway(hw: string): { kind: "road" | "alley"; widthM: number } {
  const lower = (hw || "").toLowerCase();
  if (lower === "service" || lower === "track" || lower === "living_street") {
    return { kind: "alley", widthM: 2.4 };
  }
  if (lower === "motorway" || lower === "trunk" || lower === "primary") {
    return { kind: "road", widthM: 6.0 };
  }
  if (lower === "secondary" || lower === "tertiary") {
    return { kind: "road", widthM: 5.0 };
  }
  return { kind: "road", widthM: 4.0 };
}

function parseOsmElementsToRoads(elements: any[]): GeoRoadSegment[] {
  const nodeCoords = new Map<number, [number, number]>();
  for (const el of elements) {
    if (el?.type === "node" && typeof el.id === "number") {
      const lat = Number(el.lat);
      const lon = Number(el.lon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        nodeCoords.set(el.id, [lat, lon]);
      }
    }
  }

  const roads: GeoRoadSegment[] = [];
  for (const el of elements) {
    if (el?.type !== "way") continue;
    const hw = typeof el.tags?.highway === "string" ? el.tags.highway.toLowerCase() : "";
    if (!hw || !INCLUDED_HIGHWAYS.has(hw)) continue;

    let pts: [number, number][] = [];
    if (Array.isArray(el.geometry) && el.geometry.length >= 2) {
      pts = el.geometry
        .map((g: any) => [Number(g?.lat), Number(g?.lon)] as [number, number])
        .filter((p: [number, number]) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    } else if (Array.isArray(el.nodes) && el.nodes.length >= 2) {
      pts = el.nodes
        .map((nid: number) => nodeCoords.get(nid))
        .filter((p: [number, number] | undefined): p is [number, number] => Boolean(p));
    }

    if (pts.length < 2) continue;

    const tags = el.tags || {};
    const { kind, widthM } = classifyHighway(hw);
    const name =
      typeof tags.name === "string" && tags.name.trim()
        ? tags.name.trim()
        : typeof tags.ref === "string" && tags.ref.trim()
        ? tags.ref.trim()
        : undefined;

    roads.push({
      id: `osm_way_${el.id}`,
      kind,
      name,
      points: pts,
      widthM,
      source: "osm",
    });
  }

  return roads;
}

async function fetchFromOsmMapApi(
  south: number,
  west: number,
  north: number,
  east: number
): Promise<GeoRoadSegment[] | null> {
  // OSM API v0.6 ideal & cepat (<500ms) untuk bbox lingkungan <= 0.025°
  if (north - south > 0.028 || east - west > 0.028) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${west},${south},${east},${north}`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "PLN-SPARK-Planner/2.0",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const json = await res.json();
    const elements = Array.isArray(json?.elements) ? json.elements : [];
    return parseOsmElementsToRoads(elements);
  } catch {
    return null;
  }
}

async function fetchFromOverpassMirror(
  endpoint: string,
  south: number,
  west: number,
  north: number,
  east: number
): Promise<GeoRoadSegment[]> {
  // Tanpa regex ~ agar cepat dan tidak memicu rate-limit/timeout
  const query = `[out:json][timeout:6];way[highway](${south},${west},${north},${east});out geom;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`${endpoint}?data=${encodeURIComponent(query)}`, {
      headers: {
        Accept: "application/json,text/plain,*/*",
        "User-Agent": "PLN-SPARK-Planner/2.0",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text.trim().startsWith("{")) throw new Error("Non-JSON response");
    const json = JSON.parse(text);
    const elements = Array.isArray(json?.elements) ? json.elements : [];
    return parseOsmElementsToRoads(elements);
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const bboxParam = searchParams.get("bbox");

  if (!bboxParam) {
    return NextResponse.json({ error: "Missing bbox parameter (south,west,north,east)" }, { status: 400 });
  }

  const parts = bboxParam.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return NextResponse.json({ error: "Invalid bbox coordinates" }, { status: 400 });
  }

  const [south, west, north, east] = parts;
  if (south >= north || west >= east) {
    return NextResponse.json({ error: "Invalid bbox ordering" }, { status: 400 });
  }

  if (north - south > 0.05 || east - west > 0.05) {
    return NextResponse.json({ error: "Bounding box too large" }, { status: 400 });
  }

  const cacheKey = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
  const hit = SERVER_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return NextResponse.json({ roads: hit.roads, cached: true });
  }

  // 1. Prioritaskan OpenStreetMap REST v0.6 JSON (stabil & akurat tanpa rate-limit Overpass)
  const v06Roads = await fetchFromOsmMapApi(south, west, north, east);
  if (v06Roads !== null && v06Roads.length > 0) {
    if (SERVER_CACHE.size >= MAX_CACHE_ENTRIES) {
      const firstKey = SERVER_CACHE.keys().next().value;
      if (firstKey) SERVER_CACHE.delete(firstKey);
    }
    SERVER_CACHE.set(cacheKey, { ts: Date.now(), roads: v06Roads });
    return NextResponse.json({ roads: v06Roads, endpoint: "osm-v0.6" });
  }

  // 2. Fallback paralel ke Overpass mirrors jika area terlalu luas atau v0.6 kosong
  try {
    const roads = await Promise.any(
      OVERPASS_ENDPOINTS.map((ep) => fetchFromOverpassMirror(ep, south, west, north, east))
    );
    if (roads.length > 0) {
      if (SERVER_CACHE.size >= MAX_CACHE_ENTRIES) {
        const firstKey = SERVER_CACHE.keys().next().value;
        if (firstKey) SERVER_CACHE.delete(firstKey);
      }
      SERVER_CACHE.set(cacheKey, { ts: Date.now(), roads });
    }
    return NextResponse.json({ roads, endpoint: "overpass-race" });
  } catch {
    if (v06Roads !== null) {
      return NextResponse.json({ roads: v06Roads, endpoint: "osm-v0.6-empty" });
    }
    return NextResponse.json({ roads: [], fallbackOffline: true });
  }
}
