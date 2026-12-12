import { NextResponse } from "next/server";
import { memoryCache } from "@/lib/cache";
import {
    findNearestLandmarkLabel,
    isWithinLiberiaBounds,
    matchLiberiaLandmarks,
} from "@/lib/liberiaLandmarks";

export const dynamic = "force-dynamic";

const NOMINATIM_HEADERS = {
    Accept: "application/json",
    "Accept-Language": "en",
    "User-Agent": "AfriCab-Liberia-Platform/2.0 (hello@africab.com)",
};

function formatNominatimLabel(item: any): string {
    const addr = item?.address;
    if (addr) {
        const parts = [
            addr.road || addr.amenity || addr.shop || addr.building,
            addr.neighbourhood || addr.suburb || addr.quarter || addr.village,
            addr.city || addr.town || addr.county || addr.state,
        ].filter(Boolean);
        if (parts.length > 0) {
            return Array.from(new Set(parts)).join(", ");
        }
    }
    return String(item?.display_name || "").split(",").slice(0, 3).join(",").trim() || "Monrovia, Liberia";
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 4500): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

export async function GET(req: Request) {
    try {
        const { searchParams } = new URL(req.url);
        const action = searchParams.get("action") || "autocomplete";
        const query = (searchParams.get("q") || "").trim();
        const latParam = searchParams.get("lat");
        const lngParam = searchParams.get("lng");

        if (action === "reverse") {
            const lat = Number(latParam);
            const lng = Number(lngParam);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
                return NextResponse.json({ error: "Invalid lat/lng" }, { status: 400 });
            }

            const cacheKey = `rev_${lat.toFixed(4)}_${lng.toFixed(4)}`;
            const cached = memoryCache.get<{ address: string | null }>(cacheKey);
            if (cached) return NextResponse.json(cached);

            let osmAddress: string | null = null;
            try {
                const res = await fetchWithTimeout(
                    `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
                    { headers: NOMINATIM_HEADERS }
                );
                if (res.ok) {
                    const data = await res.json();
                    if (data?.address || data?.display_name) {
                        osmAddress = formatNominatimLabel(data);
                    }
                }
            } catch {}

            let googleAddress: string | null = null;
            const googleKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
            if (!osmAddress && googleKey) {
                try {
                    const gRes = await fetchWithTimeout(
                        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${googleKey}`,
                        {}
                    );
                    if (gRes.ok) {
                        const gData = await gRes.json();
                        googleAddress = gData?.results?.[0]?.formatted_address || null;
                    }
                } catch {}
            }

            const address = osmAddress || googleAddress || findNearestLandmarkLabel(lat, lng);
            const payload = { address };
            memoryCache.set(cacheKey, payload, 120);
            return NextResponse.json(payload);
        }

        if (query.length < 2) {
            return NextResponse.json({ predictions: [], coords: null });
        }

        const cacheKey = `geo_${action}_${query.toLowerCase()}`;
        const cached = memoryCache.get<any>(cacheKey);
        if (cached) return NextResponse.json(cached);

        const searchTerms = query.toLowerCase().includes("liberia") ? query : `${query}, Liberia`;
        const landmarkHits = matchLiberiaLandmarks(query, 5);

        const [osmRes, photonRes] = await Promise.allSettled([
            fetchWithTimeout(
                `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=lr&viewbox=-11.6,8.6,-7.3,4.3&q=${encodeURIComponent(searchTerms)}&limit=5`,
                { headers: NOMINATIM_HEADERS }
            ).then((r) => (r.ok ? r.json() : [])),
            fetchWithTimeout(
                `https://photon.komoot.io/api/?q=${encodeURIComponent(searchTerms)}&lat=6.3156&lon=-10.8074&limit=4`,
                { headers: { Accept: "application/json" } }
            ).then((r) => (r.ok ? r.json() : null)),
        ]);

        const osmPredictions: Array<{ description: string; placeId: string; lat: number; lng: number; source: "OSM" | "Liberia" }> = [];
        const seen = new Set<string>();

        if (osmRes.status === "fulfilled" && Array.isArray(osmRes.value)) {
            for (const item of osmRes.value) {
                const lat = parseFloat(item.lat);
                const lng = parseFloat(item.lon);
                if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
                const desc = formatNominatimLabel(item);
                const key = desc.toLowerCase();
                if (!seen.has(key)) {
                    seen.add(key);
                    osmPredictions.push({
                        description: desc,
                        placeId: `osm_${item.place_id}`,
                        lat,
                        lng,
                        source: "OSM",
                    });
                }
            }
        }

        if (photonRes.status === "fulfilled" && Array.isArray(photonRes.value?.features)) {
            for (const f of photonRes.value.features) {
                const coords = f?.geometry?.coordinates;
                if (!Array.isArray(coords) || coords.length < 2) continue;
                const lng = Number(coords[0]);
                const lat = Number(coords[1]);
                if (!isWithinLiberiaBounds(lat, lng)) continue;
                const p = f.properties || {};
                const desc = [p.name, p.street, p.district || p.city || p.state].filter(Boolean).join(", ");
                if (!desc) continue;
                const key = desc.toLowerCase();
                if (!seen.has(key)) {
                    seen.add(key);
                    osmPredictions.push({
                        description: desc,
                        placeId: `photon_${lat.toFixed(4)}_${lng.toFixed(4)}`,
                        lat,
                        lng,
                        source: "OSM",
                    });
                }
            }
        }

        for (const lm of landmarkHits) {
            const key = lm.name.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                osmPredictions.push({
                    description: lm.name,
                    placeId: lm.id,
                    lat: lm.lat,
                    lng: lm.lng,
                    source: "Liberia",
                });
            }
        }

        // Optional Google REST geocode fallback for geocode requests if OSM + landmarks missed
        let coords = osmPredictions[0] ? { lat: osmPredictions[0].lat, lng: osmPredictions[0].lng } : null;
        if (action === "geocode" && !coords && process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) {
            try {
                const gRes = await fetchWithTimeout(
                    `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(searchTerms)}&components=country:LR&key=${process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY}`,
                    {}
                );
                if (gRes.ok) {
                    const gData = await gRes.json();
                    const loc = gData?.results?.[0]?.geometry?.location;
                    if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
                        coords = { lat: Number(loc.lat), lng: Number(loc.lng) };
                    }
                }
            } catch {}
        }

        const payload = { predictions: osmPredictions.slice(0, 6), coords };
        memoryCache.set(cacheKey, payload, 120);
        return NextResponse.json(payload);
    } catch (error) {
        console.error("Geocode API error:", error);
        return NextResponse.json({ predictions: [], coords: null });
    }
}
