import { NextRequest, NextResponse } from "next/server";
import { haversineMeters } from "../../../lib/geo";

const DEFAULT_TOMTOM_KEY = "MxrjvKJ4xSEs7YgXLwRdYEp4nFoGRJMB";

export interface GeocodeResultItem {
  lat: string;
  lon: string;
  display_name: string;
  name: string;
  address: { road?: string; city?: string };
  type: string;
  class: string;
  place_id: string;
  source: "tomtom" | "photon" | "nominatim";
}

function isInIndonesia(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -11.5 &&
    lat <= 6.5 &&
    lon >= 94.0 &&
    lon <= 142.0
  );
}

async function fetchTomTom(
  query: string,
  biasLat: number,
  biasLon: number
): Promise<GeocodeResultItem[]> {
  const apiKey = process.env.TOMTOM_API_KEY || DEFAULT_TOMTOM_KEY;
  // Gunakan lat/lon hanya sebagai prioritas jarak (tanpa radius=50000 agar pencarian lintas kota/provinsi tetap ditemukan)
  const url =
    `https://api.tomtom.com/search/2/search/${encodeURIComponent(query)}.json` +
    `?key=${encodeURIComponent(apiKey)}&limit=8&lat=${biasLat}&lon=${biasLon}` +
    `&language=id-ID&countrySet=ID&idxSet=POI,PAD,Str,Xstr,Geo,Addr`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(4500),
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data?.results)) return [];

  const items: GeocodeResultItem[] = [];
  for (const r of data.results) {
    const pos = r?.position || {};
    const latNum = Number(pos.lat);
    const lonNum = Number(pos.lon);
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) continue;

    const addr = r?.address || {};
    const poi = r?.poi || {};
    const name = String(poi.name || addr.streetName || addr.municipality || r.type || "").trim();
    if (!name) continue;

    const addrParts = [
      addr.streetName && addr.streetNumber
        ? `${addr.streetName} No. ${addr.streetNumber}`
        : addr.streetName,
      addr.municipalitySubdivision || addr.neighbourhood,
      addr.municipality,
      addr.countrySubdivision,
    ].filter(Boolean);

    const cat = String(poi.categories?.[0] || r.type || "place");
    items.push({
      lat: String(latNum),
      lon: String(lonNum),
      display_name: [name, ...addrParts].filter(Boolean).join(", "),
      name,
      address: { road: addr.streetName, city: addr.municipality },
      type: cat.toLowerCase().replace(/\s+/g, "_"),
      class: "tomtom",
      place_id: String(r.id || `tt_${latNum}_${lonNum}`),
      source: "tomtom",
    });
  }
  return items;
}

async function fetchPhoton(
  query: string,
  biasLat: number,
  biasLon: number
): Promise<GeocodeResultItem[]> {
  const url =
    `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8` +
    `&lat=${biasLat}&lon=${biasLon}`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(4500),
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data?.features)) return [];

  const items: GeocodeResultItem[] = [];
  for (const f of data.features) {
    const coords = f?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lonNum = Number(coords[0]);
    const latNum = Number(coords[1]);
    if (!isInIndonesia(latNum, lonNum)) continue;

    const p = f?.properties || {};
    const name = String(p.name || p.street || p.locality || p.city || p.state || "").trim();
    if (!name) continue;

    const addrParts = [
      p.street && p.housenumber ? `${p.street} No. ${p.housenumber}` : p.street,
      p.district || p.locality,
      p.city || p.county,
      p.state,
    ].filter((v) => v && v !== name);

    const osmVal = String(p.osm_value || p.type || "place");
    items.push({
      lat: String(latNum),
      lon: String(lonNum),
      display_name: [name, ...addrParts].filter(Boolean).join(", "),
      name,
      address: { road: p.street, city: p.city || p.county },
      type: osmVal.toLowerCase().replace(/\s+/g, "_"),
      class: String(p.osm_key || "photon"),
      place_id: `ph_${p.osm_id || `${latNum}_${lonNum}`}`,
      source: "photon",
    });
  }
  return items;
}

async function fetchNominatim(query: string): Promise<GeocodeResultItem[]> {
  const url =
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}` +
    `&format=jsonv2&addressdetails=1&countrycodes=id&limit=8&accept-language=id`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(4500),
    headers: {
      "User-Agent": "SPARK-PLN-Kupang/1.0 (https://github.com/gladyne/spark-app)",
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data)) return [];

  const items: GeocodeResultItem[] = [];
  for (const r of data) {
    const latNum = Number(r?.lat);
    const lonNum = Number(r?.lon);
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) continue;

    const addr = r?.address || {};
    const displayName = String(r?.display_name || "").trim();
    const name = String(r?.name || displayName.split(",")[0] || "").trim();
    if (!name) continue;

    items.push({
      lat: String(latNum),
      lon: String(lonNum),
      display_name: displayName || name,
      name,
      address: { road: addr.road, city: addr.city || addr.town || addr.county },
      type: String(r?.type || r?.category || "place").toLowerCase().replace(/\s+/g, "_"),
      class: String(r?.category || r?.class || "nominatim"),
      place_id: `nom_${r?.place_id || `${latNum}_${lonNum}`}`,
      source: "nominatim",
    });
  }
  return items;
}

async function queryAllProviders(
  query: string,
  biasLat: number,
  biasLon: number
): Promise<{ items: GeocodeResultItem[]; anyProviderOk: boolean }> {
  const settled = await Promise.allSettled([
    fetchTomTom(query, biasLat, biasLon),
    fetchPhoton(query, biasLat, biasLon),
    fetchNominatim(query),
  ]);

  let anyProviderOk = false;
  const combined: GeocodeResultItem[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled") {
      anyProviderOk = true;
      combined.push(...res.value);
    }
  }
  return { items: combined, anyProviderOk };
}

function deduplicateAndRank(
  items: GeocodeResultItem[],
  query: string,
  biasLat: number,
  biasLon: number
): GeocodeResultItem[] {
  const qLower = query.trim().toLowerCase();
  const tokens = qLower.split(/\s+/).filter((t) => t.length >= 2);

  const scored = items.map((item) => {
    const nameLower = item.name.toLowerCase();
    const fullLower = item.display_name.toLowerCase();

    let score = 0;
    if (nameLower === qLower) score += 120;
    else if (nameLower.startsWith(qLower)) score += 90;
    else if (fullLower.includes(qLower)) score += 60;

    let tokenHits = 0;
    for (const tok of tokens) {
      if (nameLower.includes(tok)) tokenHits += 2;
      else if (fullLower.includes(tok)) tokenHits += 1;
    }
    score += tokenHits * 15;

    // Bonus ringan untuk kedekatan dengan tampilan peta sekarang
    const distKm =
      haversineMeters(biasLat, biasLon, Number(item.lat), Number(item.lon)) / 1000;
    if (distKm < 25) score += 25;
    else if (distKm < 100) score += 12;

    if (item.source === "tomtom") score += 4;
    else if (item.source === "nominatim") score += 3;

    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const deduped: GeocodeResultItem[] = [];
  for (const { item } of scored) {
    const latA = Number(item.lat);
    const lonA = Number(item.lon);
    const isDup = deduped.some((existing) => {
      const dist = haversineMeters(latA, lonA, Number(existing.lat), Number(existing.lon));
      return dist < 80;
    });
    if (!isDup) {
      deduped.push(item);
      if (deduped.length >= 8) break;
    }
  }

  return deduped;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawQ = (searchParams.get("q") || "").trim();
  if (rawQ.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const latParam = Number(searchParams.get("lat"));
  const lonParam = Number(searchParams.get("lon"));
  const biasLat = Number.isFinite(latParam) ? latParam : -10.1772;
  const biasLon = Number.isFinite(lonParam) ? lonParam : 123.607;

  let { items, anyProviderOk } = await queryAllProviders(rawQ, biasLat, biasLon);

  // Fallback jika query terlalu spesifik (mis. "Gudang BULOG A" -> coba "Gudang BULOG")
  if (items.length === 0) {
    const words = rawQ.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      const last = words[words.length - 1];
      const shouldDropLast = last.length <= 2 || words.length >= 3;
      if (shouldDropLast) {
        const relaxedQuery = words.slice(0, -1).join(" ");
        if (relaxedQuery.length >= 2) {
          const retry = await queryAllProviders(relaxedQuery, biasLat, biasLon);
          items = retry.items;
          anyProviderOk = anyProviderOk || retry.anyProviderOk;
        }
      }
    }
  }

  if (!anyProviderOk && items.length === 0) {
    return NextResponse.json(
      { error: "Layanan pencarian lokasi tidak dapat dihubungi.", results: [] },
      { status: 502 }
    );
  }

  const results = deduplicateAndRank(items, rawQ, biasLat, biasLon);
  return NextResponse.json({ results });
}
