import { ILocationProvider, AutocompletePrediction, Coordinates } from "./LocationProvider";
import { findNearestLandmarkLabel, isWithinLiberiaBounds, matchLiberiaLandmarks } from "@/lib/liberiaLandmarks";

export class OSMProvider implements ILocationProvider {
    async autocomplete(query: string): Promise<AutocompletePrediction[]> {
        if (!query || query.trim().length < 2) return [];
        try {
            if (typeof window !== "undefined") {
                const apiRes = await fetch(
                    `/api/map/geocode?action=autocomplete&q=${encodeURIComponent(query.trim())}`
                );
                if (apiRes.ok) {
                    const data = await apiRes.json();
                    if (Array.isArray(data?.predictions) && data.predictions.length > 0) {
                        return data.predictions;
                    }
                }
            }

            const qWithCountry = query.toLowerCase().includes("liberia") ? query : `${query}, Liberia`;
            const res = await fetch(
                `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=lr&q=${encodeURIComponent(qWithCountry)}&limit=5`,
                { headers: { Accept: "application/json" } }
            );
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data) && data.length > 0) {
                    return data.map((item: any) => ({
                        description: String(item.display_name || "").split(",").slice(0, 3).join(",").trim(),
                        placeId: `osm_${item.place_id}`,
                        lat: parseFloat(item.lat),
                        lng: parseFloat(item.lon),
                        source: "OSM" as const,
                    }));
                }
            }
        } catch (error) {
            console.warn("OSM Autocomplete fallback to Liberia landmarks:", error);
        }

        return matchLiberiaLandmarks(query, 5).map((lm) => ({
            description: lm.name,
            placeId: lm.id,
            lat: lm.lat,
            lng: lm.lng,
            source: "Liberia" as const,
        }));
    }

    async geocode(address: string): Promise<Coordinates | null> {
        if (!address || address.trim().length < 2) return null;
        try {
            if (typeof window !== "undefined") {
                const apiRes = await fetch(
                    `/api/map/geocode?action=geocode&q=${encodeURIComponent(address.trim())}`
                );
                if (apiRes.ok) {
                    const data = await apiRes.json();
                    if (data?.coords?.lat && data?.coords?.lng) {
                        return { lat: Number(data.coords.lat), lng: Number(data.coords.lng) };
                    }
                }
            }

            const qWithCountry = address.toLowerCase().includes("liberia") ? address : `${address}, Liberia`;
            const res = await fetch(
                `https://nominatim.openstreetmap.org/search?format=json&countrycodes=lr&q=${encodeURIComponent(qWithCountry)}&limit=1`,
                { headers: { Accept: "application/json" } }
            );
            if (res.ok) {
                const data = await res.json();
                if (Array.isArray(data) && data.length > 0) {
                    const lat = parseFloat(data[0].lat);
                    const lng = parseFloat(data[0].lon);
                    if (isWithinLiberiaBounds(lat, lng)) {
                        return { lat, lng };
                    }
                }
            }
        } catch (error) {
            console.warn("OSM Geocoding fallback:", error);
        }

        const localMatch = matchLiberiaLandmarks(address, 1)[0];
        return localMatch ? { lat: localMatch.lat, lng: localMatch.lng } : null;
    }

    async reverseGeocode(lat: number, lng: number): Promise<string | null> {
        try {
            if (typeof window !== "undefined") {
                const apiRes = await fetch(
                    `/api/map/geocode?action=reverse&lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
                );
                if (apiRes.ok) {
                    const data = await apiRes.json();
                    if (data?.address) return data.address;
                }
            }

            const res = await fetch(
                `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
                { headers: { Accept: "application/json" } }
            );
            if (res.ok) {
                const data = await res.json();
                const addr = data?.address;
                if (addr) {
                    const parts = [
                        addr.road || addr.amenity || addr.neighbourhood,
                        addr.suburb || addr.quarter || addr.city || addr.town,
                    ].filter(Boolean);
                    if (parts.length > 0) return Array.from(new Set(parts)).join(", ");
                }
                if (data?.display_name) {
                    return String(data.display_name).split(",").slice(0, 3).join(",").trim();
                }
            }
        } catch {}

        return findNearestLandmarkLabel(lat, lng);
    }
}
