"use client";

import React, { useEffect, useRef, useState } from "react";
import { APIProvider, Map as GoogleMap, AdvancedMarker, InfoWindow, useMap } from "@vis.gl/react-google-maps";
import { cn } from "@/lib/utils";
import type { MapMarker, MapRoute, MapProps } from "@/components/MapComponent";
import Vehicle3DMarker from "@/components/map/Vehicle3DMarker";
import { fetchRoadRoute } from "@/lib/routing";

function routeKey(origin: [number, number], dest: [number, number]): string {
    return `${origin[0].toFixed(4)},${origin[1].toFixed(4)}-${dest[0].toFixed(4)},${dest[1].toFixed(4)}`;
}

// ─── Smooth driver marker animation ────────────────────────────────────────
const ANIMATE_DURATION_MS = 1100;

function animateLatLng(
    setPos: (p: { lat: number; lng: number }) => void,
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
    rafRef: React.MutableRefObject<number | null>,
    currentRef: React.MutableRefObject<{ lat: number; lng: number }>
) {
    if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
    }
    const start = performance.now();
    function step(now: number) {
        const t = Math.min((now - start) / ANIMATE_DURATION_MS, 1);
        const ease = 1 - Math.pow(1 - t, 3);
        const nextPos = {
            lat: from.lat + (to.lat - from.lat) * ease,
            lng: from.lng + (to.lng - from.lng) * ease,
        };
        currentRef.current = nextPos;
        setPos(nextPos);
        if (t < 1) {
            rafRef.current = requestAnimationFrame(step);
        } else {
            rafRef.current = null;
        }
    }
    rafRef.current = requestAnimationFrame(step);
}

function AnimatedDriverMarker({
    marker,
    onMarkerClick,
    isActive,
    onClose,
}: {
    marker: MapMarker;
    onMarkerClick?: (m: MapMarker) => void;
    isActive: boolean;
    onClose: () => void;
}) {
    const [pos, setPos] = useState({ lat: marker.lat, lng: marker.lng });
    const prevRef = useRef({ lat: marker.lat, lng: marker.lng });
    const rafRef = useRef<number | null>(null);
    const isAssigned = marker.type === "ASSIGNED_DRIVER";

    useEffect(() => {
        const from = prevRef.current;
        const to = { lat: marker.lat, lng: marker.lng };
        if (Math.abs(from.lat - to.lat) > 0.00001 || Math.abs(from.lng - to.lng) > 0.00001) {
            animateLatLng(setPos, from, to, rafRef, prevRef);
        }
    }, [marker.lat, marker.lng]);

    useEffect(() => {
        return () => {
            if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        };
    }, []);

    return (
        <React.Fragment>
            <AdvancedMarker
                position={pos}
                onClick={() => {
                    if (onMarkerClick) onMarkerClick(marker);
                }}
            >
                <Vehicle3DMarker
                    type={marker.vehicleType}
                    heading={marker.heading || 0}
                    isAssigned={isAssigned}
                    etaText={marker.etaText}
                    rating={marker.rating}
                    driverName={marker.title}
                />
            </AdvancedMarker>

            {isActive && (
                <InfoWindow position={pos} onCloseClick={onClose}>
                    <div style={{ fontFamily: "system-ui,sans-serif", minWidth: "190px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #e2e8f0", paddingBottom: "6px", marginBottom: "6px" }}>
                            <b style={{ fontSize: "13px", color: "#0f172a" }}>{marker.title}</b>
                            {marker.rating && (
                                <span style={{ background: "#fef9c3", color: "#854d0e", fontSize: "10px", fontWeight: 800, padding: "2px 6px", borderRadius: "6px" }}>
                                    ★ {marker.rating.toFixed(1)}
                                </span>
                            )}
                        </div>
                        {marker.subtitle && <p style={{ fontSize: "11px", color: "#475569", margin: "2px 0" }}>{marker.subtitle}</p>}
                        {marker.licensePlate && <p style={{ fontSize: "10px", fontFamily: "monospace", color: "#64748b", margin: "3px 0" }}>🪪 {marker.licensePlate}</p>}
                        {(marker.distanceText || marker.etaText) && (
                            <div style={{ background: "#f0fdf4", color: "#166534", fontSize: "11px", fontWeight: 700, padding: "5px 8px", borderRadius: "8px", marginTop: "6px" }}>
                                {marker.distanceText || ""} {marker.etaText ? `• ETA ${marker.etaText}` : ""}
                            </div>
                        )}
                    </div>
                </InfoWindow>
            )}
        </React.Fragment>
    );
}

// ─── Inner map with smart bounds & OSRM road polylines ─────────────────────
function InnerGoogleMap({
    markers,
    routes,
    onRouteCalculated,
    onMarkerClick,
}: {
    markers: MapMarker[];
    routes: MapRoute[];
    onRouteCalculated?: MapProps["onRouteCalculated"];
    onMarkerClick?: MapProps["onMarkerClick"];
}) {
    const map = useMap();
    const [activeMarkerId, setActiveMarkerId] = useState<string | null>(null);
    const [followLive, setFollowLive] = useState(true);
    const polylinesRef = useRef<google.maps.Polyline[]>([]);
    const prevRouteKeysRef = useRef<string>("");
    const lastFitStageKeyRef = useRef<string>("");

    useEffect(() => {
        if (!map) return;
        const dragListener = map.addListener("dragstart", () => {
            setFollowLive(false);
        });
        return () => {
            dragListener.remove();
        };
    }, [map]);

    // Fit bounds cleanly when stage/endpoints change; avoid yanking zoom on every GPS tick
    useEffect(() => {
        if (!map || markers.length === 0) return;
        const stageKey =
            routes.map((r) => r.id).join("|") +
            "::" +
            markers.filter((m) => !m.type.includes("DRIVER")).map((m) => `${m.id}:${m.lat.toFixed(3)},${m.lng.toFixed(3)}`).join("|") +
            "::" +
            (markers.some((m) => m.type === "ASSIGNED_DRIVER") ? "hasAssigned" : "pool");

        if (stageKey === lastFitStageKeyRef.current) {
            if (followLive) {
                const primaryDriver = markers.find((m) => m.type === "ASSIGNED_DRIVER");
                if (primaryDriver) {
                    const currentBounds = map.getBounds();
                    if (!currentBounds || !currentBounds.contains({ lat: primaryDriver.lat, lng: primaryDriver.lng })) {
                        map.panTo({ lat: primaryDriver.lat, lng: primaryDriver.lng });
                    }
                }
            }
            return;
        }

        lastFitStageKeyRef.current = stageKey;
        const bounds = new google.maps.LatLngBounds();
        markers.forEach((m) => bounds.extend({ lat: m.lat, lng: m.lng }));
        if (markers.length === 1) {
            map.setCenter({ lat: markers[0].lat, lng: markers[0].lng });
        } else {
            map.fitBounds(bounds, 75);
        }
    }, [map, markers, routes, followLive]);

    // Route drawing (race-safe & cached via shared OSRM helper)
    useEffect(() => {
        if (!map) return;
        if (routes.length === 0) {
            polylinesRef.current.forEach((p) => p.setMap(null));
            polylinesRef.current = [];
            prevRouteKeysRef.current = "";
            return;
        }

        const newKey = routes.map((r) => `${r.id}:${routeKey(r.origin, r.destination)}:${Boolean(r.dashed)}`).join("|");
        if (newKey === prevRouteKeysRef.current) return;
        prevRouteKeysRef.current = newKey;

        let cancelled = false;
        polylinesRef.current.forEach((p) => p.setMap(null));
        polylinesRef.current = [];

        (async () => {
            let primaryDistKm = 0;
            let primaryMinutes = 0;

            for (let idx = 0; idx < routes.length; idx++) {
                const route = routes[idx];
                const result = await fetchRoadRoute(route.origin, route.destination);
                if (cancelled || !map) return;

                const path = result.coords.map(([lat, lng]) => ({ lat, lng }));
                const isDashed = Boolean(route.dashed || route.dashArray);

                const poly = new google.maps.Polyline({
                    path,
                    map,
                    strokeColor: route.color || "#0f172a",
                    strokeWeight: isDashed ? 3 : 5,
                    strokeOpacity: isDashed ? 0.55 : 0.92,
                    ...(isDashed
                        ? {
                              icons: [
                                  {
                                      icon: { path: "M 0,-1 0,1", strokeOpacity: 0.8, scale: 3 },
                                      offset: "0",
                                      repeat: "14px",
                                  },
                              ],
                          }
                        : {}),
                });
                polylinesRef.current.push(poly);

                if (idx === 0) {
                    primaryDistKm = result.distanceKm;
                    primaryMinutes = result.durationMinutes;
                }
            }

            if (!cancelled && onRouteCalculated && primaryDistKm > 0) {
                onRouteCalculated({
                    distance: `${primaryDistKm.toFixed(2)} km`,
                    eta: `${primaryMinutes} min`,
                    steps: [],
                });
            }
        })();

        return () => {
            cancelled = true;
            polylinesRef.current.forEach((p) => p.setMap(null));
            polylinesRef.current = [];
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [map, routes]);

    const driverMarkers = markers.filter(
        (m) => m.type === "ASSIGNED_DRIVER" || m.type === "AVAILABLE_DRIVER" || m.type === "BUSY_DRIVER"
    );
    const staticMarkers = markers.filter(
        (m) => m.type !== "ASSIGNED_DRIVER" && m.type !== "AVAILABLE_DRIVER" && m.type !== "BUSY_DRIVER"
    );

    const handleRecenter = () => {
        if (!map || markers.length === 0) return;
        setFollowLive(true);
        const bounds = new google.maps.LatLngBounds();
        markers.forEach((m) => bounds.extend({ lat: m.lat, lng: m.lng }));
        if (markers.length === 1) {
            map.setCenter({ lat: markers[0].lat, lng: markers[0].lng });
        } else {
            map.fitBounds(bounds, 75);
        }
    };

    return (
        <>
            {driverMarkers.map((m) => (
                <AnimatedDriverMarker
                    key={`driver-${m.id}`}
                    marker={m}
                    onMarkerClick={(mk) => {
                        setActiveMarkerId(mk.id);
                        if (onMarkerClick) onMarkerClick(mk);
                    }}
                    isActive={activeMarkerId === m.id}
                    onClose={() => setActiveMarkerId(null)}
                />
            ))}

            {staticMarkers.map((m) => {
                const isPickup = m.type === "PICKUP";
                const isMyLocation = m.type === "MY_LOCATION";

                return (
                    <React.Fragment key={`static-${m.type}-${m.id}`}>
                        <AdvancedMarker
                            position={{ lat: m.lat, lng: m.lng }}
                            onClick={() => {
                                setActiveMarkerId(m.id);
                                if (onMarkerClick) onMarkerClick(m);
                            }}
                        >
                            {isMyLocation ? (
                                <div className="relative w-5 h-5">
                                    <div className="absolute inset-0 rounded-full bg-blue-400 opacity-30 animate-ping" />
                                    <div className="absolute inset-[3px] rounded-full bg-blue-600 border-2 border-white shadow-md" />
                                </div>
                            ) : m.type === "STOP" ? (
                                <div className="relative flex flex-col items-center justify-center cursor-pointer group">
                                    <div className="w-6 h-6 rounded-full bg-amber-500 border-2 border-white shadow-xl flex items-center justify-center text-white font-black text-[11px] transition-transform group-hover:scale-110">
                                        {m.order || "•"}
                                    </div>
                                </div>
                            ) : isPickup ? (
                                <div className="relative flex flex-col items-center justify-center cursor-pointer group">
                                    {m.etaText && (
                                        <div className="absolute -top-7 bg-white text-slate-900 font-black text-[11px] px-2.5 py-0.5 rounded-full shadow-lg border border-slate-200 whitespace-nowrap flex items-center gap-1.5 z-30">
                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                            <span>{m.etaText}</span>
                                        </div>
                                    )}
                                    <div className="w-6 h-6 rounded-full bg-black border-2 border-white shadow-xl flex items-center justify-center transition-transform group-hover:scale-110">
                                        <div className="w-2.5 h-2.5 rounded-full bg-white" />
                                    </div>
                                </div>
                            ) : (
                                <div className="relative flex flex-col items-center justify-center cursor-pointer group">
                                    <div className="w-6 h-6 rounded-md bg-red-600 border-2 border-white shadow-xl flex items-center justify-center transition-transform group-hover:scale-110">
                                        <div className="w-2.5 h-2.5 rounded-xs bg-white" />
                                    </div>
                                </div>
                            )}
                        </AdvancedMarker>

                        {activeMarkerId === m.id && (
                            <InfoWindow
                                position={{ lat: m.lat, lng: m.lng }}
                                onCloseClick={() => setActiveMarkerId(null)}
                            >
                                <div style={{ fontFamily: "system-ui,sans-serif", minWidth: "190px" }}>
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #e2e8f0", paddingBottom: "6px", marginBottom: "6px" }}>
                                        <b style={{ fontSize: "13px", color: "#0f172a" }}>{m.title}</b>
                                    </div>
                                    {m.subtitle && <p style={{ fontSize: "11px", color: "#475569", margin: "2px 0" }}>{m.subtitle}</p>}
                                    {(m.distanceText || m.etaText) && (
                                        <div style={{ background: "#f0fdf4", color: "#166534", fontSize: "11px", fontWeight: 700, padding: "5px 8px", borderRadius: "8px", marginTop: "6px" }}>
                                            {m.distanceText || ""} {m.etaText ? `• ETA ${m.etaText}` : ""}
                                        </div>
                                    )}
                                </div>
                            </InfoWindow>
                        )}
                    </React.Fragment>
                );
            })}

            {!followLive && (
                <button
                    type="button"
                    onClick={handleRecenter}
                    className="absolute bottom-3 right-3 z-20 px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase tracking-wider shadow-lg border border-white/15 cursor-pointer"
                >
                    Re-center Live
                </button>
            )}
        </>
    );
}

// ─── GoogleMapEngine (exported) ───────────────────────────────────────────
export default function GoogleMapEngine({
    center = [6.3156, -10.8074],
    zoom = 14,
    markers = [],
    routes = [],
    onRouteCalculated,
    onMarkerClick,
    fullScreen = false,
    className = "",
}: MapProps) {
    const GOOGLE_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY!;
    const MAP_ID = process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

    return (
        <div
            className={cn(
                "relative overflow-hidden",
                fullScreen ? "fixed inset-0 z-0 h-screen w-screen" : "h-full w-full rounded-3xl",
                className
            )}
        >
            <APIProvider apiKey={GOOGLE_KEY} libraries={["places", "geometry"]}>
                <GoogleMap
                    defaultCenter={{ lat: center[0], lng: center[1] }}
                    defaultZoom={zoom}
                    mapId={MAP_ID}
                    gestureHandling="greedy"
                    disableDefaultUI={false}
                    zoomControl={true}
                    streetViewControl={false}
                    fullscreenControl={false}
                    mapTypeControl={true}
                    tilt={0}
                    heading={0}
                    style={{ width: "100%", height: "100%" }}
                >
                    <InnerGoogleMap
                        markers={markers}
                        routes={routes}
                        onRouteCalculated={onRouteCalculated}
                        onMarkerClick={onMarkerClick}
                    />
                </GoogleMap>
            </APIProvider>
        </div>
    );
}
