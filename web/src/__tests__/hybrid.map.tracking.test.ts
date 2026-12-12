import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HybridLocationProvider } from "@/services/map/HybridLocationProvider";
import type { ILocationProvider, AutocompletePrediction, Coordinates } from "@/services/map/LocationProvider";
import { GpsFilter } from "@/lib/gpsFilter";
import {
    isWithinLiberiaBounds,
    matchLiberiaLandmarks,
    findNearestLandmarkLabel,
} from "@/lib/liberiaLandmarks";
import { buildRouteCacheKey, buildSegmentedRoutes, haversineDistanceKm } from "@/lib/routing";
import { GET as geocodeRouteGet } from "@/app/api/map/geocode/route";

function makeGeolocationPosition(
    lat: number,
    lng: number,
    accuracy = 15,
    timestamp = Date.now(),
    speed: number | null = null,
    heading: number | null = null
): GeolocationPosition {
    return {
        coords: {
            latitude: lat,
            longitude: lng,
            accuracy,
            altitude: null,
            altitudeAccuracy: null,
            heading,
            speed,
            toJSON() {
                return this;
            },
        },
        timestamp,
        toJSON() {
            return this;
        },
    } as GeolocationPosition;
}

describe("Liberia Landmarks & Bounds", () => {
    it("validates coordinates within Liberia and rejects distant coordinates", () => {
        expect(isWithinLiberiaBounds(6.3156, -10.8074)).toBe(true); // Broad Street, Monrovia
        expect(isWithinLiberiaBounds(6.2339, -10.3623)).toBe(true); // RIA
        expect(isWithinLiberiaBounds(40.7128, -74.006)).toBe(false); // New York
        expect(isWithinLiberiaBounds(NaN, -10.8)).toBe(false);
    });

    it("matches Liberian landmarks by alias and keyword", () => {
        const airfield = matchLiberiaLandmarks("airfield");
        expect(airfield.length).toBeGreaterThan(0);
        expect(airfield[0].name).toContain("Spriggs Payne");

        const redlight = matchLiberiaLandmarks("Redlight");
        expect(redlight.length).toBeGreaterThan(0);
        expect(redlight[0].area).toBe("Red Light");
    });

    it("resolves nearest landmark label around Monrovia", () => {
        const nearSinkor = findNearestLandmarkLabel(6.298, -10.779);
        expect(nearSinkor).toContain("Sinkor");
    });
});

describe("HybridLocationProvider (Google Maps + OpenStreetMap fusion)", () => {
    const createMockProvider = (overrides: Partial<ILocationProvider>): ILocationProvider => ({
        autocomplete: vi.fn(async () => []),
        geocode: vi.fn(async () => null),
        reverseGeocode: vi.fn(async () => null),
        ...overrides,
    });

    it("merges OSM and Google autocomplete results and enriches missing coordinates", async () => {
        const osm = createMockProvider({
            autocomplete: async () => [
                {
                    placeId: "osm-1",
                    description: "Tubman Boulevard, Sinkor, Monrovia",
                    lat: 6.2983,
                    lng: -10.7797,
                    source: "OSM",
                },
                {
                    placeId: "osm-2",
                    description: "JFK Medical Center, Sinkor",
                    lat: 6.2942,
                    lng: -10.7712,
                    source: "OSM",
                },
            ],
        });
        const google = createMockProvider({
            autocomplete: async () => [
                {
                    placeId: "g-1",
                    description: "Tubman Boulevard, Sinkor, Liberia",
                    source: "Google",
                },
                {
                    placeId: "g-2",
                    description: "Broad Street, Central Monrovia, Liberia",
                    source: "Google",
                },
            ],
        });

        const hybrid = new HybridLocationProvider(google, osm);
        const results: AutocompletePrediction[] = await hybrid.autocomplete("Tubman");

        expect(results.map((r) => r.description)).toEqual([
            "Tubman Boulevard, Sinkor, Monrovia",
            "JFK Medical Center, Sinkor",
            "Broad Street, Central Monrovia, Liberia",
        ]);
        expect(results[0].lat).toBeCloseTo(6.2983, 4);
    });

    it("prefers street-level Liberia hits over generic country centroids and handles partial failures", async () => {
        const osm = createMockProvider({
            geocode: async (): Promise<Coordinates | null> => ({ lat: 6.2952, lng: -10.6908 }),
        });
        const google = createMockProvider({
            geocode: async (): Promise<Coordinates | null> => ({ lat: 6.4281, lng: -9.4295 }), // generic LR centroid
        });

        const hybrid = new HybridLocationProvider(google, osm);
        const coords = await hybrid.geocode("Red Light Market, Paynesville");
        expect(coords).toEqual({ lat: 6.2952, lng: -10.6908 });

        const failingGoogle = createMockProvider({
            geocode: async () => {
                throw new Error("Google quota exceeded");
            },
        });
        const resilientHybrid = new HybridLocationProvider(failingGoogle, osm);
        const fallbackCoords = await resilientHybrid.geocode("Red Light");
        expect(fallbackCoords).toEqual({ lat: 6.2952, lng: -10.6908 });
    });

    it("prefers OpenStreetMap street/neighborhood names over cryptic Google Plus Codes on reverseGeocode", async () => {
        const osm = createMockProvider({
            reverseGeocode: async () => "20th Street, Sinkor, Monrovia",
        });
        const google = createMockProvider({
            reverseGeocode: async () => "76XG+5C Monrovia, Liberia",
        });

        const hybrid = new HybridLocationProvider(google, osm);
        const label = await hybrid.reverseGeocode(6.2983, -10.7797);
        expect(label).toBe("20th Street, Sinkor, Monrovia");
    });
});

describe("GpsFilter live acquisition & bootstrap accuracy", () => {
    it("preserves strict 80m rejection when using default options", () => {
        const filter = new GpsFilter();
        expect(filter.process(makeGeolocationPosition(6.3156, -10.8074, 250))).toBeNull();
    });

    it("accepts A-GPS bootstrap fix with configured bootstrapMaxAccuracyMetres and rejects noisy post-lock jumps", () => {
        const filter = new GpsFilter({ maxAccuracyMetres: 150, bootstrapMaxAccuracyMetres: 500 });
        const now = Date.now();

        // Initial cell/Wi-Fi lock at 320m accuracy succeeds
        const boot = filter.process(makeGeolocationPosition(6.3156, -10.8074, 320, now));
        expect(boot).not.toBeNull();
        expect(boot!.lat).toBeCloseTo(6.3156, 4);

        // Subsequent coarse reading >150m is rejected once seeded
        expect(filter.process(makeGeolocationPosition(6.316, -10.808, 220, now + 1000))).toBeNull();

        // Accurate GPS satellite fix improves lock smoothly
        const refined = filter.process(makeGeolocationPosition(6.3158, -10.8071, 12, now + 2000));
        expect(refined).not.toBeNull();
        expect(refined!.accuracy).toBe(12);
    });
});

describe("Routing cache keys & haversine utilities", () => {
    it("computes deterministic cache keys, multi-stop legs, and Monrovia haversine distance", () => {
        const k1 = buildRouteCacheKey([6.3156, -10.8074], [6.2983, -10.7797]);
        const k2 = buildRouteCacheKey([6.315601, -10.807401], [6.298301, -10.779701]);
        expect(k1).toBe(k2);

        const distKm = haversineDistanceKm([6.3156, -10.8074], [6.2983, -10.7797]);
        expect(distKm).toBeGreaterThan(2.5);
        expect(distKm).toBeLessThan(5.0);

        const legs = buildSegmentedRoutes(
            "trip",
            [6.3156, -10.8074],
            [[6.3069, -10.7972]],
            [6.2983, -10.7797],
            "#2563eb"
        );
        expect(legs).toHaveLength(2);
        expect(legs[0].origin).toEqual([6.3156, -10.8074]);
        expect(legs[0].destination).toEqual([6.3069, -10.7972]);
        expect(legs[1].origin).toEqual([6.3069, -10.7972]);
        expect(legs[1].destination).toEqual([6.2983, -10.7797]);
    });
});

describe("GET /api/map/geocode", () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        global.fetch = vi.fn(async () => {
            throw new Error("Offline test sandbox");
        }) as any;
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    it("resolves Liberia landmark geocoding & autocomplete locally when upstream external APIs fail", async () => {
        const acReq = new Request("http://localhost/api/map/geocode?action=autocomplete&q=ELWA");
        const acRes = await geocodeRouteGet(acReq);
        const acJson = await acRes.json();
        expect(acRes.status).toBe(200);
        expect(acJson.predictions.length).toBeGreaterThan(0);
        expect(acJson.predictions[0].description).toContain("ELWA");

        const geoReq = new Request("http://localhost/api/map/geocode?action=geocode&q=Waterside");
        const geoRes = await geocodeRouteGet(geoReq);
        const geoJson = await geoRes.json();
        expect(geoRes.status).toBe(200);
        expect(geoJson.coords.lat).toBeCloseTo(6.3212, 3);

        const revReq = new Request("http://localhost/api/map/geocode?action=reverse&lat=6.3156&lng=-10.8074");
        const revRes = await geocodeRouteGet(revReq);
        const revJson = await revRes.json();
        expect(revRes.status).toBe(200);
        expect(revJson.address).toContain("Monrovia");
    });
});
