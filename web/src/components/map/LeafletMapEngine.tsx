"use client";

import React, { useEffect, useRef, useState } from "react";
import type { MapMarker, MapProps } from "@/components/MapComponent";
import { renderVehicle3DMarkerHTML } from "@/components/map/Vehicle3DMarker";
import { fetchRoadRoute } from "@/lib/routing";

// ─── Smooth driver marker animation ───────────────────────────────────────
const ANIMATE_DURATION_MS = 1100;

function routeEndpointKey(origin: [number, number], dest: [number, number]): string {
    return `${origin[0].toFixed(4)},${origin[1].toFixed(4)}-${dest[0].toFixed(4)},${dest[1].toFixed(4)}`;
}

function animateMarker(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    marker: any,
    from: { lat: number; lng: number },
    to: { lat: number; lng: number }
) {
    if (marker._africabAnimRaf) {
        cancelAnimationFrame(marker._africabAnimRaf);
        marker._africabAnimRaf = null;
    }
    const start = performance.now();
    function step(now: number) {
        const t = Math.min((now - start) / ANIMATE_DURATION_MS, 1);
        const ease = 1 - Math.pow(1 - t, 3);
        const lat = from.lat + (to.lat - from.lat) * ease;
        const lng = from.lng + (to.lng - from.lng) * ease;
        try {
            marker.setLatLng([lat, lng]);
        } catch {
            marker._africabAnimRaf = null;
            return;
        }
        if (t < 1) {
            marker._africabAnimRaf = requestAnimationFrame(step);
        } else {
            marker._africabAnimRaf = null;
        }
    }
    marker._africabAnimRaf = requestAnimationFrame(step);
}

export default function LeafletMapEngine({
    center = [6.3156, -10.8074],
    zoom = 14,
    markers = [],
    routes = [],
    onRouteCalculated,
    onMarkerClick,
    fullScreen = false,
    className = "",
}: MapProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mapRef = useRef<any>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const leafletRef = useRef<any>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const staticMarkersRef = useRef<any[]>([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const routeLayersRef = useRef<any[]>([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const driverMarkersRef = useRef<Map<string, any>>(new Map());
    const [ready, setReady] = useState(false);
    const [followLive, setFollowLive] = useState(true);
    const followLiveRef = useRef(true);
    const lastStageFitKeyRef = useRef<string>("");
    const prevRouteKeysRef = useRef<string>("");
    const userMovedRef = useRef(false);

    useEffect(() => {
        followLiveRef.current = followLive;
    }, [followLive]);

    // 1. Bootstrap Leaflet + Authentic OpenStreetMap Tiles with CARTO failover
    useEffect(() => {
        if (typeof window === "undefined") return;

        import("leaflet").then((L) => {
            if (!containerRef.current || mapRef.current) return;
            leafletRef.current = L;

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            delete (L.Icon.Default.prototype as any)._getIconUrl;
            L.Icon.Default.mergeOptions({
                iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
                iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
                shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
            });

            const map = L.map(containerRef.current!, {
                center: [center[0], center[1]],
                zoom,
                zoomControl: false,
                attributionControl: false,
            });

            // OpenStreetMap primary tiles (richest street & landmark coverage across Liberia)
            let switchedToBackup = false;
            const osmLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
                attribution: "© OpenStreetMap contributors",
                maxZoom: 19,
            }).addTo(map);

            osmLayer.on("tileerror", () => {
                if (switchedToBackup || !mapRef.current) return;
                switchedToBackup = true;
                try {
                    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
                        attribution: "© OpenStreetMap © CARTO",
                        maxZoom: 19,
                        subdomains: "abcd",
                    }).addTo(map);
                } catch {}
            });

            L.control.zoom({ position: "topright" }).addTo(map);

            map.on("dragstart", () => {
                userMovedRef.current = true;
                setFollowLive(false);
            });

            mapRef.current = map;
            setReady(true);

            setTimeout(() => { map.invalidateSize(); }, 100);
            setTimeout(() => { map.invalidateSize(); }, 500);
        });

        return () => {
            if (mapRef.current) {
                mapRef.current.remove();
                mapRef.current = null;
                driverMarkersRef.current.clear();
                staticMarkersRef.current = [];
                routeLayersRef.current = [];
                setReady(false);
            }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 2. Smoothly follow center change when not manually dragged away
    useEffect(() => {
        if (!mapRef.current || !ready || !followLiveRef.current) return;
        const currentCenter = mapRef.current.getCenter();
        const dist = Math.abs(currentCenter.lat - center[0]) + Math.abs(currentCenter.lng - center[1]);
        if (dist > 0.00025) {
            mapRef.current.panTo([center[0], center[1]], { animate: true, duration: 0.7 });
        }
    }, [center, ready]);

    // 3. Render & smoothly animate markers
    useEffect(() => {
        if (!mapRef.current || !ready || !leafletRef.current) return;
        const L = leafletRef.current;

        staticMarkersRef.current.forEach((layer) => {
            try { mapRef.current?.removeLayer(layer); } catch {}
        });
        staticMarkersRef.current = [];

        const bounds: [number, number][] = [];
        const driverMarkerIds = new Set(
            markers
                .filter((m) => m.type === "ASSIGNED_DRIVER" || m.type === "AVAILABLE_DRIVER" || m.type === "BUSY_DRIVER")
                .map((m) => m.id)
        );

        driverMarkersRef.current.forEach((leafletMarker, id) => {
            if (!driverMarkerIds.has(id)) {
                try { mapRef.current?.removeLayer(leafletMarker); } catch {}
                driverMarkersRef.current.delete(id);
            }
        });

        markers.forEach((m: MapMarker) => {
            if (!Number.isFinite(m.lat) || !Number.isFinite(m.lng)) return;
            bounds.push([m.lat, m.lng]);

            const isDriver = m.type === "ASSIGNED_DRIVER" || m.type === "AVAILABLE_DRIVER" || m.type === "BUSY_DRIVER";
            let iconHtml = "";
            let anchor: [number, number] = [17, 32];

            if (m.type === "MY_LOCATION") {
                anchor = [11, 11];
                iconHtml = `
                    <div style="position:relative;width:22px;height:22px;">
                        <div style="position:absolute;inset:0;border-radius:9999px;background:rgba(37,99,235,0.28);animation:ping 1.5s cubic-bezier(0,0,0.2,1) infinite;"></div>
                        <div style="position:absolute;inset:4px;border-radius:9999px;background:#2563eb;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(37,99,235,0.55);"></div>
                    </div>`;
            } else if (m.type === "PICKUP") {
                anchor = [12, 12];
                const etaPill = m.etaText ? `
                    <div style="position:absolute;top:-30px;left:50%;transform:translateX(-50%);background:#ffffff;color:#0f172a;font-size:11px;font-weight:900;padding:3px 8px;border-radius:9999px;box-shadow:0 4px 12px rgba(0,0,0,0.25);white-space:nowrap;display:flex;align-items:center;gap:4px;border:1px solid rgba(0,0,0,0.08);z-index:100;">
                        <span style="display:inline-block;width:6px;height:6px;border-radius:9999px;background:#22c55e;"></span>
                        ${m.etaText}
                    </div>` : "";
                iconHtml = `
                    <div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;cursor:pointer;">
                        ${etaPill}
                        <div style="width:22px;height:22px;border-radius:9999px;background:#000;border:2.5px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;">
                            <div style="width:8px;height:8px;border-radius:9999px;background:#fff;"></div>
                        </div>
                    </div>`;
            } else if (m.type === "DESTINATION") {
                anchor = [12, 12];
                iconHtml = `
                    <div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;cursor:pointer;">
                        <div style="width:22px;height:22px;border-radius:6px;background:#dc2626;border:2.5px solid #fff;box-shadow:0 4px 10px rgba(220,38,38,0.4);display:flex;align-items:center;justify-content:center;">
                            <div style="width:7px;height:7px;border-radius:1px;background:#fff;"></div>
                        </div>
                    </div>`;
            } else if (m.type === "STOP") {
                anchor = [12, 12];
                iconHtml = `
                    <div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;cursor:pointer;">
                        <div style="width:22px;height:22px;border-radius:9999px;background:#f59e0b;border:2.5px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:900;font-family:system-ui,sans-serif;">
                            ${m.order || "•"}
                        </div>
                    </div>`;
            } else if (isDriver) {
                anchor = [17, 32];
                iconHtml = renderVehicle3DMarkerHTML({
                    type: m.vehicleType,
                    heading: m.heading || 0,
                    isAssigned: m.type === "ASSIGNED_DRIVER",
                    etaText: m.etaText,
                    rating: m.rating,
                    driverName: m.title,
                });
            }

            const popupContent = `
                <div style="font-family:system-ui,sans-serif;min-width:190px">
                    <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #e2e8f0;padding-bottom:6px;margin-bottom:6px">
                        <b style="font-size:13px;color:#0f172a">${m.title}</b>
                        ${m.rating ? `<span style="background:#fef9c3;color:#854d0e;font-size:10px;font-weight:800;padding:2px 6px;border-radius:6px">★ ${m.rating.toFixed(1)}</span>` : ""}
                    </div>
                    ${m.subtitle ? `<p style="font-size:11px;color:#475569;margin:2px 0">${m.subtitle}</p>` : ""}
                    ${m.licensePlate ? `<p style="font-size:10px;font-family:monospace;color:#64748b;margin:3px 0">🪪 ${m.licensePlate}</p>` : ""}
                    ${m.distanceText || m.etaText ? `<div style="background:#f0fdf4;color:#166534;font-size:11px;font-weight:700;padding:5px 8px;border-radius:8px;margin-top:6px">${m.distanceText || ""} ${m.etaText ? `• ETA ${m.etaText}` : ""}</div>` : ""}
                </div>`;

            if (isDriver) {
                const iconSig = `${m.type}|${m.vehicleType || ""}|${Math.round(m.heading || 0)}|${m.etaText || ""}|${m.distanceText || ""}|${m.title}`;
                const existing = driverMarkersRef.current.get(m.id);
                if (existing) {
                    const prevLatLng = existing.getLatLng();
                    const from = { lat: prevLatLng.lat, lng: prevLatLng.lng };
                    const to = { lat: m.lat, lng: m.lng };
                    if (Math.abs(from.lat - to.lat) > 0.00001 || Math.abs(from.lng - to.lng) > 0.00001) {
                        animateMarker(existing, from, to);
                    }
                    if (existing._africabIconSig !== iconSig) {
                        existing._africabIconSig = iconSig;
                        const newIcon = L.divIcon({ html: iconHtml, className: "", iconAnchor: anchor });
                        existing.setIcon(newIcon);
                        existing.setPopupContent(popupContent);
                    }
                } else {
                    const divIcon = L.divIcon({ html: iconHtml, className: "", iconAnchor: anchor });
                    const marker = L.marker([m.lat, m.lng], { icon: divIcon });
                    (marker as any)._africabIconSig = iconSig;
                    marker.bindPopup(popupContent, { maxWidth: 240, closeButton: true });
                    marker.on("click", () => { if (onMarkerClick) onMarkerClick(m); });
                    marker.addTo(mapRef.current);
                    driverMarkersRef.current.set(m.id, marker);
                }
            } else {
                const divIcon = L.divIcon({ html: iconHtml, className: "", iconAnchor: anchor });
                const marker = L.marker([m.lat, m.lng], { icon: divIcon });
                marker.bindPopup(popupContent, { maxWidth: 240, closeButton: true });
                marker.on("click", () => { if (onMarkerClick) onMarkerClick(m); });
                marker.addTo(mapRef.current);
                staticMarkersRef.current.push(marker);
            }
        });

        // Smart auto-fit only when the structural trip stage/endpoints change (not on every GPS tick)
        const stageKey =
            routes.map((r) => r.id).join("|") +
            "::" +
            markers.filter((m) => !m.type.includes("DRIVER")).map((m) => `${m.id}:${m.lat.toFixed(3)},${m.lng.toFixed(3)}`).join("|") +
            "::" +
            (markers.some((m) => m.type === "ASSIGNED_DRIVER") ? "hasAssigned" : "pool");

        if (bounds.length > 1 && stageKey !== lastStageFitKeyRef.current) {
            lastStageFitKeyRef.current = stageKey;
            userMovedRef.current = false;
            setFollowLive(true);
            try {
                mapRef.current.fitBounds(bounds, { padding: [55, 55], maxZoom: 16 });
            } catch {}
        } else if (followLiveRef.current) {
            const assignedDriver = markers.find((m) => m.type === "ASSIGNED_DRIVER");
            if (assignedDriver) {
                try {
                    const viewBounds = mapRef.current.getBounds();
                    if (viewBounds && !viewBounds.pad(-0.12).contains([assignedDriver.lat, assignedDriver.lng])) {
                        mapRef.current.panTo([assignedDriver.lat, assignedDriver.lng], { animate: true, duration: 0.75 });
                    }
                } catch {}
            }
        }
    }, [markers, routes, ready, onMarkerClick]);

    // 4. Road-following OSRM route drawing (flicker-free & quantized to prevent 2s rebuild flashes)
    useEffect(() => {
        if (!mapRef.current || !ready || !leafletRef.current) return;
        const L = leafletRef.current;

        if (!routes || routes.length === 0) {
            routeLayersRef.current.forEach((layer) => {
                try { mapRef.current?.removeLayer(layer); } catch {}
            });
            routeLayersRef.current = [];
            prevRouteKeysRef.current = "";
            return;
        }

        const newKey = routes
            .map((r) => `${r.id}:${routeEndpointKey(r.origin, r.destination)}:${r.color || ""}:${Boolean(r.dashed || r.dashArray)}`)
            .join("|");
        if (newKey === prevRouteKeysRef.current && routeLayersRef.current.length > 0) return;
        prevRouteKeysRef.current = newKey;

        let cancelled = false;

        (async () => {
            let primaryDistKm = 0;
            let primaryMinutes = 0;
            const nextLayers: any[] = [];

            for (let idx = 0; idx < routes.length; idx++) {
                const route = routes[idx];
                if (!route.origin || !route.destination) continue;
                const result = await fetchRoadRoute(route.origin, route.destination);
                if (cancelled || !mapRef.current) {
                    nextLayers.forEach((layer) => { try { mapRef.current?.removeLayer(layer); } catch {} });
                    return;
                }

                const poly = L.polyline(result.coords, {
                    color: route.color || "#0f172a",
                    weight: route.dashed || route.dashArray ? 4 : 5,
                    opacity: route.dashed || route.dashArray ? 0.65 : 0.92,
                    dashArray: route.dashArray || (route.dashed ? "8, 8" : undefined),
                    lineJoin: "round",
                    lineCap: "round",
                });
                nextLayers.push(poly);

                if (idx === 0) {
                    primaryDistKm = result.distanceKm;
                    primaryMinutes = result.durationMinutes;
                }
            }

            if (cancelled || !mapRef.current) return;

            const oldLayers = routeLayersRef.current;
            nextLayers.forEach((layer) => layer.addTo(mapRef.current));
            oldLayers.forEach((layer) => {
                try { mapRef.current?.removeLayer(layer); } catch {}
            });
            routeLayersRef.current = nextLayers;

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
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [routes, ready]);

    const handleRecenter = () => {
        if (!mapRef.current) return;
        setFollowLive(true);
        userMovedRef.current = false;
        const pts: [number, number][] = markers
            .filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lng))
            .map((m) => [m.lat, m.lng]);
        if (pts.length > 1) {
            try {
                mapRef.current.fitBounds(pts, { padding: [55, 55], maxZoom: 16 });
            } catch {}
        } else if (pts.length === 1) {
            mapRef.current.setView(pts[0], zoom, { animate: true });
        } else {
            mapRef.current.setView([center[0], center[1]], zoom, { animate: true });
        }
    };

    return (
        <div
            className={`relative overflow-hidden ${
                fullScreen ? "fixed inset-0 z-0 h-screen w-screen" : "h-full w-full rounded-3xl"
            } ${className}`}
        >
            <div ref={containerRef} className="h-full w-full" />
            {!followLive && (
                <button
                    type="button"
                    onClick={handleRecenter}
                    className="absolute bottom-3 right-3 z-20 px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase tracking-wider shadow-lg border border-white/15 cursor-pointer"
                >
                    Re-center Live
                </button>
            )}
        </div>
    );
}
