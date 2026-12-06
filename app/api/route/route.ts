import { NextRequest, NextResponse } from "next/server";
import { haversineMeters } from "../../../lib/geo";

interface RouteEndpoint {
  label: string;
  buildUrl: (sLng: number, sLat: number, eLng: number, eLat: number) => string;
}

const ROUTE_PROVIDERS: RouteEndpoint[] = [
  {
    label: "osrm-driving",
    buildUrl: (sLng, sLat, eLng, eLat) =>
      `https://router.project-osrm.org/route/v1/driving/${sLng},${sLat};${eLng},${eLat}?overview=full&geometries=geojson`,
  },
  {
    label: "osmde-car",
    buildUrl: (sLng, sLat, eLng, eLat) =>
      `https://routing.openstreetmap.de/routed-car/route/v1/driving/${sLng},${sLat};${eLng},${eLat}?overview=full&geometries=geojson`,
  },
  {
    label: "osmde-foot",
    buildUrl: (sLng, sLat, eLng, eLat) =>
      `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${sLng},${sLat};${eLng},${eLat}?overview=full&geometries=geojson`,
  },
  {
    label: "osrm-foot",
    buildUrl: (sLng, sLat, eLng, eLat) =>
      `https://router.project-osrm.org/route/v1/foot/${sLng},${sLat};${eLng},${eLat}?overview=full&geometries=geojson`,
  },
];

function cleanLineCoords(rawCoords: unknown): [number, number][] {
  if (!Array.isArray(rawCoords)) return [];
  const cleaned: [number, number][] = [];
  for (const pt of rawCoords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (cleaned.length > 0) {
      const prev = cleaned[cleaned.length - 1];
      if (haversineMeters(prev[1], prev[0], lat, lng) < 0.5) continue;
    }
    cleaned.push([lng, lat]);
  }
  return cleaned;
}

function attachClickedEndpoints(
  coords: [number, number][],
  sLng: number,
  sLat: number,
  eLng: number,
  eLat: number
): [number, number][] {
  if (coords.length < 2) return [[sLng, sLat], [eLng, eLat]];
  const out = [...coords];
  const first = out[0];
  if (haversineMeters(sLat, sLng, first[1], first[0]) > 12) {
    out.unshift([sLng, sLat]);
  }
  const last = out[out.length - 1];
  if (haversineMeters(eLat, eLng, last[1], last[0]) > 12) {
    out.push([eLng, eLat]);
  }
  return out;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const start = searchParams.get("start");
  const end = searchParams.get("end");

  if (!start || !end) {
    return NextResponse.json({ error: "Missing start or end" }, { status: 400 });
  }

  const [startLng, startLat] = start.split(",").map(Number);
  const [endLng, endLat] = end.split(",").map(Number);

  if (
    !Number.isFinite(startLng) ||
    !Number.isFinite(startLat) ||
    !Number.isFinite(endLng) ||
    !Number.isFinite(endLat)
  ) {
    return NextResponse.json({ error: "Invalid start or end coordinates" }, { status: 400 });
  }

  const directDist = haversineMeters(startLat, startLng, endLat, endLng);
  if (directDist < 1) {
    return NextResponse.json({
      features: [{ geometry: { type: "LineString", coordinates: [[startLng, startLat], [endLng, endLat]] } }],
      fallbackDirect: true,
    });
  }

  for (const provider of ROUTE_PROVIDERS) {
    try {
      const url = provider.buildUrl(startLng, startLat, endLng, endLat);
      const res = await fetch(url, {
        signal: AbortSignal.timeout(4500),
        headers: {
          "User-Agent": "SPARK-PLN-Kupang/1.0",
          Accept: "application/json",
        },
        cache: "no-store",
      });
      if (!res.ok) continue;
      const data = await res.json();
      const rawCoords = data?.routes?.[0]?.geometry?.coordinates;
      const cleaned = cleanLineCoords(rawCoords);
      if (data?.code === "Ok" && cleaned.length >= 2) {
        const finalCoords = attachClickedEndpoints(cleaned, startLng, startLat, endLng, endLat);
        return NextResponse.json({
          provider: provider.label,
          features: [{ geometry: { type: "LineString", coordinates: finalCoords } }],
        });
      }
    } catch (e) {
      console.warn(`[route/${provider.label}] failed:`, e);
    }
  }

  // Fallback aman ke garis lurus bila seluruh server OSRM gagal / titik terisolasi dari peta jalan
  return NextResponse.json({
    fallbackDirect: true,
    features: [{ geometry: { type: "LineString", coordinates: [[startLng, startLat], [endLng, endLat]] } }],
  });
}
