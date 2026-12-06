import { NextRequest, NextResponse } from "next/server";
import type { GeoRoadSegment } from "../../../lib/geoRoads";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.openstreetmap.fr/api/interpreter",
];

const SERVER_CACHE = new Map<string, { ts: number; roads: GeoRoadSegment[] }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;

const HIGHWAY_REGEX =
  "^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track)$";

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

  // Tolak BBox terlalu luas agar Overpass tetap cepat (< 1 detik)
  if (north - south > 0.05 || east - west > 0.05) {
    return NextResponse.json({ error: "Bounding box too large" }, { status: 400 });
  }

  const cacheKey = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
  const hit = SERVER_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
    return NextResponse.json({ roads: hit.roads, cached: true });
  }

  const query = `[out:json][timeout:6];(way["highway"~"${HIGHWAY_REGEX}"](${south},${west},${north},${east}););out geom;`;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "SPARK-PLN-Distributor-Planner/1.0",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) continue;
      const json = await res.json();
      const elements = Array.isArray(json?.elements) ? json.elements : [];

      const roads: GeoRoadSegment[] = [];
      for (const el of elements) {
        if (el?.type !== "way" || !Array.isArray(el?.geometry) || el.geometry.length < 2) {
          continue;
        }
        const pts: [number, number][] = [];
        for (const g of el.geometry) {
          const lat = Number(g?.lat);
          const lng = Number(g?.lon);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            pts.push([lat, lng]);
          }
        }
        if (pts.length < 2) continue;

        const tags = el.tags || {};
        const { kind, widthM } = classifyHighway(tags.highway);
        const name = typeof tags.name === "string" && tags.name.trim()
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

      if (SERVER_CACHE.size >= MAX_CACHE_ENTRIES) {
        const firstKey = SERVER_CACHE.keys().next().value;
        if (firstKey) SERVER_CACHE.delete(firstKey);
      }
      SERVER_CACHE.set(cacheKey, { ts: Date.now(), roads });

      return NextResponse.json({ roads, endpoint });
    } catch {
      // Coba mirror Overpass berikutnya
    }
  }

  // Fallback aman offline — pemanggil akan menyintesis koridor jalan dari offset rute
  return NextResponse.json({ roads: [], fallbackOffline: true });
}
