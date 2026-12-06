"use client";
import { useState, useEffect } from "react";

const TOMTOM_KEY = "MxrjvKJ4xSEs7YgXLwRdYEp4nFoGRJMB";

const iconMap: Record<string, string> = {
  cafe: "☕", restaurant: "🍽️", bar: "🍺", fast_food: "🍟", food_court: "🍱",
  shop: "🏪", supermarket: "🛒", mall: "🏬", warehouse: "🏭", industrial: "🏭",
  school: "🏫", university: "🎓", hospital: "🏥", clinic: "🏨",
  pharmacy: "💊", fuel: "⛽", parking: "🅿️", bank: "🏦", atm: "💳",
  mosque: "🕌", church: "⛪", temple: "🛕",
  road: "🛣️", bus_stop: "🚌", station: "🚉", airport: "✈️",
  natural: "🌿", park: "🌳", beach: "🏖️", tourism: "📸", hotel: "🏨",
  building: "🏢", residential: "🏘️", village: "🏡",
  town: "🏙️", city: "🌆", place: "📍",
};

export function parseSearchResult(r: any) {
  const mainName = r.name || (r.display_name || "").split(",")[0];
  const secondary = (r.display_name || "")
    .split(",")
    .slice(1, 4)
    .map((s: string) => s.trim())
    .filter(Boolean)
    .join(", ");
  const icon = iconMap[r.type] || iconMap[r.class] || "📍";
  return { mainName, secondary, icon };
}

/**
 * Ekstrak koordinat lintang/bujur dari input teks langsung atau URL Google Maps
 * (@lat,lng | ?q=lat,lng | !3dlat!4dlng | "lat, lng").
 */
export function parseCoordinateInput(raw: string): { lat: number; lng: number } | null {
  const text = (raw || "").trim();
  if (!text) return null;

  const isValidCoord = (lat: number, lng: number) =>
    Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

  // Format URL Google Maps: !3d-10.123!4d123.456
  const m3d4d = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (m3d4d) {
    const lat = parseFloat(m3d4d[1]);
    const lng = parseFloat(m3d4d[2]);
    if (isValidCoord(lat, lng)) return { lat, lng };
  }

  // Format URL Google Maps: @-10.123,123.456 atau ?q=-10.123,123.456 / ll=-10.123,123.456
  const mUrlAt = text.match(/(?:@|[?&](?:q|query|ll)=)(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)/i);
  if (mUrlAt) {
    const lat = parseFloat(mUrlAt[1]);
    const lng = parseFloat(mUrlAt[2]);
    if (isValidCoord(lat, lng)) return { lat, lng };
  }

  // Format teks langsung: "-10.1772, 123.6070" atau "-10.1772 123.6070"
  const mDirect = text.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (mDirect) {
    const lat = parseFloat(mDirect[1]);
    const lng = parseFloat(mDirect[2]);
    if (isValidCoord(lat, lng)) return { lat, lng };
  }

  return null;
}

export interface SearchPin {
  lat: number;
  lng: number;
  displayName: string;
  name: string;
  secondary?: string;
  type?: string;
}

async function fetchDirectClientFallback(
  query: string,
  biasLat: number,
  biasLon: number,
  signal: AbortSignal
): Promise<any[]> {
  const tomtomUrl =
    `https://api.tomtom.com/search/2/search/${encodeURIComponent(query)}.json` +
    `?key=${TOMTOM_KEY}&limit=6&lat=${biasLat}&lon=${biasLon}&language=id-ID&countrySet=ID&idxSet=POI,PAD,Str,Xstr,Geo,Addr`;
  const photonUrl =
    `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6&lat=${biasLat}&lon=${biasLon}`;

  const [ttRes, phRes] = await Promise.allSettled([
    fetch(tomtomUrl, { signal }).then((r) => (r.ok ? r.json() : null)),
    fetch(photonUrl, { signal }).then((r) => (r.ok ? r.json() : null)),
  ]);

  const out: any[] = [];
  if (ttRes.status === "fulfilled" && Array.isArray(ttRes.value?.results)) {
    for (const r of ttRes.value.results) {
      const pos = r.position || {};
      const addr = r.address || {};
      const poi = r.poi || {};
      const name = poi.name || addr.streetName || addr.municipality || r.type;
      if (!pos.lat || !pos.lon || !name) continue;
      const addrParts = [
        addr.streetName && addr.streetNumber ? `${addr.streetName} No. ${addr.streetNumber}` : addr.streetName,
        addr.municipalitySubdivision || addr.neighbourhood,
        addr.municipality,
        addr.countrySubdivision,
      ].filter(Boolean);
      out.push({
        lat: String(pos.lat),
        lon: String(pos.lon),
        display_name: [name, ...addrParts].filter(Boolean).join(", "),
        name,
        address: { road: addr.streetName, city: addr.municipality },
        type: String(poi.categories?.[0] || r.type || "place").toLowerCase().replace(/\s+/g, "_"),
        class: "tomtom",
        place_id: r.id || `tt_${pos.lat}_${pos.lon}`,
      });
    }
  }

  if (phRes.status === "fulfilled" && Array.isArray(phRes.value?.features)) {
    for (const f of phRes.value.features) {
      const coords = f?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      const lonNum = Number(coords[0]);
      const latNum = Number(coords[1]);
      if (latNum < -11.5 || latNum > 6.5 || lonNum < 94 || lonNum > 142) continue;
      const p = f.properties || {};
      const name = p.name || p.street || p.locality || p.city || p.state;
      if (!name) continue;
      const addrParts = [p.street, p.district || p.locality, p.city || p.county, p.state].filter(
        (v) => v && v !== name
      );
      out.push({
        lat: String(latNum),
        lon: String(lonNum),
        display_name: [name, ...addrParts].filter(Boolean).join(", "),
        name,
        address: { road: p.street, city: p.city || p.county },
        type: String(p.osm_value || p.type || "place").toLowerCase().replace(/\s+/g, "_"),
        class: "photon",
        place_id: `ph_${p.osm_id || `${latNum}_${lonNum}`}`,
      });
    }
  }
  return out;
}

export function useSearch(mapCenterRef: React.MutableRefObject<[number, number]>) {
  const [searchInput, setSearchInput] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [activeResultIdx, setActiveResultIdx] = useState(-1);
  const [flyTarget, setFlyTarget] = useState<[number, number] | null>(null);
  const [flyZoom, setFlyZoom] = useState<number>(16);
  const [searchPin, setSearchPin] = useState<SearchPin | null>(null);

  useEffect(() => {
    const trimmed = searchInput.trim();
    setSearchError(null);

    if (trimmed.length < 2) {
      setSearchResults([]);
      setActiveResultIdx(-1);
      setIsSearching(false);
      return;
    }

    const parsedCoord = parseCoordinateInput(trimmed);
    if (parsedCoord) {
      setIsSearching(false);
      setSearchResults([
        {
          lat: String(parsedCoord.lat),
          lon: String(parsedCoord.lng),
          display_name: `Koordinat GPS, ${parsedCoord.lat.toFixed(6)}, ${parsedCoord.lng.toFixed(6)}`,
          name: `Titik Koordinat (${parsedCoord.lat.toFixed(6)}, ${parsedCoord.lng.toFixed(6)})`,
          address: {},
          type: "place",
          class: "coordinate",
          place_id: `coord_${parsedCoord.lat}_${parsedCoord.lng}`,
        },
      ]);
      setActiveResultIdx(0);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearching(true);
      setSearchError(null);
      try {
        const [biasLat, biasLng] = mapCenterRef.current;
        const proxyUrl =
          `/api/geocode?q=${encodeURIComponent(trimmed)}&lat=${encodeURIComponent(String(biasLat))}` +
          `&lon=${encodeURIComponent(String(biasLng))}`;

        const res = await fetch(proxyUrl, { signal: controller.signal });
        if (res.ok) {
          const data = await res.json();
          if (!controller.signal.aborted) {
            setSearchResults(Array.isArray(data?.results) ? data.results : []);
            setActiveResultIdx(-1);
          }
          return;
        }

        // Fallback langsung dari browser jika API internal gagal/terbatas
        const fallbackResults = await fetchDirectClientFallback(trimmed, biasLat, biasLng, controller.signal);
        if (!controller.signal.aborted) {
          setSearchResults(fallbackResults);
          setActiveResultIdx(-1);
          if (fallbackResults.length === 0) {
            setSearchError("Gagal terhubung ke layanan pencarian lokasi.");
          }
        }
      } catch (err: any) {
        if (err?.name === "AbortError" || controller.signal.aborted) return;
        try {
          const [biasLat, biasLng] = mapCenterRef.current;
          const fallbackResults = await fetchDirectClientFallback(trimmed, biasLat, biasLng, controller.signal);
          if (!controller.signal.aborted) {
            setSearchResults(fallbackResults);
            setActiveResultIdx(-1);
            if (fallbackResults.length === 0) {
              setSearchError("Gagal terhubung ke layanan pencarian. Coba tempel koordinat atau link Google Maps.");
            }
          }
        } catch (err2: any) {
          if (err2?.name === "AbortError" || controller.signal.aborted) return;
          setSearchResults([]);
          setSearchError("Gagal terhubung ke layanan pencarian lokasi.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    }, 320);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput, mapCenterRef]);

  const handleSelectLocation = (lat: string | number, lon: string | number, displayName: string, resultType?: string) => {
    const latNum = parseFloat(String(lat));
    const lonNum = parseFloat(String(lon));
    if (!Number.isFinite(latNum) || !Number.isFinite(lonNum)) return;

    setFlyTarget([latNum, lonNum]);

    const parts = displayName.split(",");
    const mainName = parts[0]?.trim() || displayName;
    const secondary = parts.slice(1, 4).map((s: string) => s.trim()).filter(Boolean).join(", ");

    setSearchPin({
      lat: latNum,
      lng: lonNum,
      displayName,
      name: mainName,
      secondary,
      type: resultType,
    });

    setSearchInput(mainName);
    setSearchResults([]);
    setSearchFocused(false);
    setActiveResultIdx(-1);

    const t = (resultType || "").toLowerCase();
    if (t.includes("country")) setFlyZoom(6);
    else if (t.includes("state") || t.includes("province")) setFlyZoom(9);
    else if (t.includes("municipality") || t.includes("city")) setFlyZoom(12);
    else if (t.includes("neighbourhood") || t.includes("district")) setFlyZoom(14);
    else if (t.includes("street") || t.includes("road")) setFlyZoom(16);
    else setFlyZoom(18);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const parsedCoord = parseCoordinateInput(searchInput);
    if (e.key === "Enter" && parsedCoord) {
      e.preventDefault();
      handleSelectLocation(
        parsedCoord.lat,
        parsedCoord.lng,
        `Titik Koordinat, ${parsedCoord.lat.toFixed(6)}, ${parsedCoord.lng.toFixed(6)}`,
        "place"
      );
      return;
    }

    if (!searchResults.length) {
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveResultIdx((i) => Math.min(i + 1, searchResults.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveResultIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = activeResultIdx >= 0 ? searchResults[activeResultIdx] : searchResults[0];
      if (target) handleSelectLocation(target.lat, target.lon, target.display_name, target.type);
    } else if (e.key === "Escape") {
      setSearchResults([]);
      setSearchFocused(false);
    }
  };

  const clearSearchPin = () => {
    setSearchPin(null);
  };

  return {
    searchInput,
    setSearchInput,
    searchResults,
    isSearching,
    searchError,
    searchFocused,
    setSearchFocused,
    activeResultIdx,
    setActiveResultIdx,
    flyTarget,
    setFlyTarget,
    flyZoom,
    setFlyZoom,
    handleSelectLocation,
    handleSearchKeyDown,
    searchPin,
    setSearchPin,
    clearSearchPin,
  };
}
