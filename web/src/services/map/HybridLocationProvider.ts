import { ILocationProvider, AutocompletePrediction, Coordinates } from "./LocationProvider";
import { isWithinLiberiaBounds } from "@/lib/liberiaLandmarks";

/**
 * HybridLocationProvider — Fuses Google Maps + OpenStreetMap (plus optional Mapbox)
 *
 * Queries Google Maps and OpenStreetMap concurrently so Liberian streets,
 * landmarks, and GPS coordinates resolve with maximum coverage and accuracy.
 */
export class HybridLocationProvider implements ILocationProvider {
    private providers: ILocationProvider[];

    constructor(
        private googleProvider: ILocationProvider | null,
        private osmProvider: ILocationProvider,
        private mapboxProvider: ILocationProvider | null = null
    ) {
        this.providers = [osmProvider, googleProvider, mapboxProvider].filter(
            (p): p is ILocationProvider => Boolean(p)
        );
    }

    async autocomplete(query: string): Promise<AutocompletePrediction[]> {
        if (!query || query.trim().length < 2) return [];

        const settled = await Promise.allSettled(
            this.providers.map((provider) => provider.autocomplete(query))
        );

        const merged: AutocompletePrediction[] = [];
        const seenDescriptions = new Set<string>();

        for (const result of settled) {
            if (result.status !== "fulfilled" || !Array.isArray(result.value)) continue;
            for (const item of result.value) {
                const normalized = item.description.trim().toLowerCase().replace(/\s+/g, " ");
                const firstSegment = normalized.split(",")[0]?.trim() || normalized;
                if (seenDescriptions.has(normalized) || seenDescriptions.has(firstSegment)) {
                    // Upgrade existing prediction with pre-resolved coordinates if missing
                    if (item.lat && item.lng) {
                        const existing = merged.find(
                            (m) => m.description.toLowerCase().split(",")[0]?.trim() === firstSegment
                        );
                        if (existing && !existing.lat) {
                            existing.lat = item.lat;
                            existing.lng = item.lng;
                        }
                    }
                    continue;
                }
                seenDescriptions.add(normalized);
                seenDescriptions.add(firstSegment);
                merged.push(item);
            }
        }

        return merged.slice(0, 8);
    }

    async geocode(address: string): Promise<Coordinates | null> {
        if (!address || address.trim().length < 2) return null;

        // Query Google + OSM concurrently; prefer verified Liberia-bounded street hits
        const [osmRes, googleRes, mapboxRes] = await Promise.allSettled([
            this.osmProvider.geocode(address),
            this.googleProvider ? this.googleProvider.geocode(address) : Promise.resolve(null),
            this.mapboxProvider ? this.mapboxProvider.geocode(address) : Promise.resolve(null),
        ]);

        const candidates: Coordinates[] = [];
        if (googleRes.status === "fulfilled" && googleRes.value && isWithinLiberiaBounds(googleRes.value.lat, googleRes.value.lng)) {
            candidates.push(googleRes.value);
        }
        if (osmRes.status === "fulfilled" && osmRes.value && isWithinLiberiaBounds(osmRes.value.lat, osmRes.value.lng)) {
            candidates.push(osmRes.value);
        }
        if (mapboxRes.status === "fulfilled" && mapboxRes.value && isWithinLiberiaBounds(mapboxRes.value.lat, mapboxRes.value.lng)) {
            candidates.push(mapboxRes.value);
        }

        if (candidates.length > 0) {
            // Avoid generic country centroid (~6.4281, -9.4295) when another street-level candidate exists
            const streetMatch = candidates.find(
                (c) => Math.abs(c.lat - 6.4281) > 0.05 || Math.abs(c.lng - -9.4295) > 0.05
            );
            return streetMatch || candidates[0];
        }

        // Fall back to any fulfilled coordinates even outside LR if explicit international query
        for (const r of [googleRes, osmRes, mapboxRes]) {
            if (r.status === "fulfilled" && r.value) return r.value;
        }
        return null;
    }

    async reverseGeocode(lat: number, lng: number): Promise<string | null> {
        const [osmRes, googleRes] = await Promise.allSettled([
            this.osmProvider.reverseGeocode(lat, lng),
            this.googleProvider ? this.googleProvider.reverseGeocode(lat, lng) : Promise.resolve(null),
        ]);

        const osmName = osmRes.status === "fulfilled" ? osmRes.value : null;
        const googleName = googleRes.status === "fulfilled" ? googleRes.value : null;

        // Avoid unhelpful Google Plus Codes (e.g., "868Q+2R") when OpenStreetMap gives a real street/area name
        const isGooglePlusCode = Boolean(googleName && /^[A-Z0-9]{4,8}\+[A-Z0-9]{2,4}/i.test(googleName.trim()));
        if (googleName && !isGooglePlusCode && googleName.length > 4) {
            return osmName && !osmName.startsWith("Near ") ? `${osmName}` : googleName;
        }
        return osmName || googleName || null;
    }
}
