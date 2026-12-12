export interface RoadRouteResult {
    coords: Array<[number, number]>;
    distanceKm: number;
    durationMinutes: number;
    fromRoadNetwork: boolean;
}

const roadRouteCache = new Map<string, RoadRouteResult>();

export function buildRouteCacheKey(origin: [number, number], dest: [number, number]): string {
    return `${origin[0].toFixed(4)},${origin[1].toFixed(4)}-${dest[0].toFixed(4)},${dest[1].toFixed(4)}`;
}

export interface SegmentedMapRoute {
    id: string;
    origin: [number, number];
    destination: [number, number];
    color: string;
    dashed?: boolean;
}

/**
 * Splits a multi-stop journey (origin -> stop1 -> ... -> destination) into
 * contiguous leg segments compatible with all map engines (OSM/Google/Mapbox).
 */
export function buildSegmentedRoutes(
    idPrefix: string,
    origin: [number, number],
    stops: Array<[number, number]>,
    destination: [number, number],
    color: string,
    dashed = false
): SegmentedMapRoute[] {
    const validStops = stops.filter(
        (pt) => Array.isArray(pt) && pt.length === 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1])
    );
    const points: Array<[number, number]> = [origin, ...validStops, destination];
    const legs: SegmentedMapRoute[] = [];
    for (let i = 0; i < points.length - 1; i++) {
        legs.push({
            id: points.length === 2 ? idPrefix : `${idPrefix}-leg-${i + 1}`,
            origin: points[i],
            destination: points[i + 1],
            color,
            ...(dashed ? { dashed: true } : {}),
        });
    }
    return legs;
}

export function haversineDistanceKm(origin: [number, number], dest: [number, number]): number {
    const R = 6371;
    const dLat = ((dest[0] - origin[0]) * Math.PI) / 180;
    const dLng = ((dest[1] - origin[1]) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((origin[0] * Math.PI) / 180) *
            Math.cos((dest[0] * Math.PI) / 180) *
            Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Fetches full road-following driving geometry via OSRM (OpenStreetMap road network)
 * with bounded cache and clean straight-line Haversine fallback.
 */
export async function fetchRoadRoute(
    origin: [number, number],
    dest: [number, number]
): Promise<RoadRouteResult> {
    const key = buildRouteCacheKey(origin, dest);
    const cached = roadRouteCache.get(key);
    if (cached) return cached;

    try {
        const res = await fetch(
            `https://router.project-osrm.org/route/v1/driving/${origin[1]},${origin[0]};${dest[1]},${dest[0]}?overview=full&geometries=geojson`
        );
        if (res.ok) {
            const data = await res.json();
            const route = data?.routes?.[0];
            if (route?.geometry?.coordinates?.length > 1) {
                const coords: Array<[number, number]> = route.geometry.coordinates.map(
                    ([lng, lat]: [number, number]) => [lat, lng] as [number, number]
                );
                const distanceKm = Number(route.distance || 0) / 1000;
                const durationMinutes = Math.max(1, Math.ceil(Number(route.duration || 0) / 60 || (distanceKm / 28) * 60));
                const result: RoadRouteResult = {
                    coords,
                    distanceKm,
                    durationMinutes,
                    fromRoadNetwork: true,
                };
                if (roadRouteCache.size > 200) roadRouteCache.clear();
                roadRouteCache.set(key, result);
                return result;
            }
        }
    } catch {}

    const fallbackKm = haversineDistanceKm(origin, dest);
    return {
        coords: [origin, dest],
        distanceKm: fallbackKm,
        durationMinutes: Math.max(1, Math.ceil((fallbackKm / 28) * 60)),
        fromRoadNetwork: false,
    };
}
