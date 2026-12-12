"use client";

import React, { useEffect, useState, useRef } from "react";
import {
    Search,
    MapPin,
    User,
    Navigation,
    Filter,
    RefreshCcw,
    AlertCircle,
    CheckCircle2,
    Activity,
    Compass,
    Clock,
    DollarSign,
    ChevronRight,
    Map as MapIcon,
    Car,
    Phone,
    ShieldAlert,
    Trash2,
    Maximize2,
    Minimize2,
    Crosshair,
    Radio
} from "lucide-react";
import { formatLRD, formatUSD } from "@/utils/currency";
import dynamic from 'next/dynamic';
import type { MapMarker } from "@/components/MapComponent";

const Map = dynamic(() => import('@/components/MapComponent'), {
    ssr: false,
    loading: () => <div className="h-full min-h-[480px] w-full bg-slate-100 animate-pulse flex items-center justify-center text-slate-500 font-bold text-sm">Loading Live Map...</div>
});

interface Ride {
    id: string;
    bookingReference?: string | null;
    driverId?: string;
    status: "PENDING" | "ASSIGNED" | "REQUESTED" | "ACCEPTED" | "EN_ROUTE" | "ARRIVED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "AWAITING_CONFIRMATION";
    originAddress: string;
    destAddress: string;
    fare: number;
    createdAt: string;
    cancelledBy?: string | null;
    cancellationReason?: string | null;
    driverCancellationRemark?: string | null;
    walletRefundAmount?: number | null;
    notes?: string | null;
    rider?: { name: string; email: string; phone?: string };
    guestName?: string;
    guestPhone?: string;
    driver?: {
        id?: string;
        userId?: string;
        licensePlate?: string | null;
        vehicleModel?: string | null;
        user: { id?: string; name: string; phone?: string };
    };
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
    vehicleType?: string;
    rideCategory?: string;
    sosAlert?: boolean;
}

function getDistanceFromLatLonInKm(lat1: number, lon1: number, lat2: number, lon2: number) {
    if (!lat1 || !lon1 || !lat2 || !lon2) return null;
    const R = 6371; 
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * 
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

interface Driver {
    id: string;
    driverProfileId: string;
    name: string;
    email?: string;
    phone?: string | null;
    status: string;
    isOnline?: boolean;
    approvalStatus?: string;
    vehicle: string;
    vehicleType?: string;
    vehicleModel?: string;
    licensePlate?: string;
    rating: number;
    walletBalance?: number;
    walletCurrency?: string;
    currentLat?: number;
    currentLng?: number;
    distance?: number | null;
}

export default function DispatchPage() {
    const [rides, setRides] = useState<Ride[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [toasts, setToasts] = useState<{id: number, message: string}[]>([]);
    const previousRidesRef = useRef<Set<string>>(new Set());

    // State for modals and flow
    const [filter, setFilter] = useState("ALL");
    const [isManualModalOpen, setIsManualModalOpen] = useState(false);
    const [manualRide, setManualRide] = useState({ 
        name: "",
        phone: "", 
        pickup: "", 
        destination: "", 
        vehicleType: "SEDAN",
        fare: "",
        assignedDriverId: "",
        paymentMethod: "MOMO" 
    });
    const [isLiveMapOpen, setIsLiveMapOpen] = useState(false);
    const [userRole, setUserRole] = useState<string>("ADMIN");
    const [focusedDriverId, setFocusedDriverId] = useState<string | null>(null);
    const [focusedRideId, setFocusedRideId] = useState<string | null>(null);
    const [showOfflineOnMap, setShowOfflineOnMap] = useState<boolean>(true);
    const [driverSearch, setDriverSearch] = useState("");
    const [driverStatusFilter, setDriverStatusFilter] = useState<"ALL" | "ONLINE" | "OFFLINE">("ALL");
    const mapSectionRef = useRef<HTMLDivElement>(null);

    // Clearance Modal State
    const [isClearModalOpen, setIsClearModalOpen] = useState(false);
    const [clearActionType, setClearActionType] = useState("CLEAR_REQUESTS");
    const [clearFilter, setClearFilter] = useState("ALL");
    const [clearConfirmText, setClearConfirmText] = useState("");
    const [clearLoading, setClearLoading] = useState(false);

    // Assignment Logic
    const [drivers, setDrivers] = useState<Driver[]>([]);
    const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
    const [selectedRideForAssignment, setSelectedRideForAssignment] = useState<Ride | null>(null);

    // Fare Logic
    const [isFareModalOpen, setIsFareModalOpen] = useState(false);
    const [selectedRideForFare, setSelectedRideForFare] = useState<Ride | null>(null);
    const [manualFare, setManualFare] = useState("");

    const getHeaders = () => {
        const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
        return {
            "Content-Type": "application/json",
            "Cache-Control": "no-cache",
            "Pragma": "no-cache",
            ...(token ? { "Authorization": `Bearer ${token}` } : {})
        };
    };

    const playChime = () => {
        try {
            const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
            if (!AudioContext) return;
            const ctx = new AudioContext();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.setValueAtTime(880, ctx.currentTime);
            osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.1);
            gain.gain.setValueAtTime(0, ctx.currentTime);
            gain.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 0.05);
            gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.5);
        } catch(e) {}
    };

    const addToast = (msg: string) => {
        const id = Date.now();
        setToasts(prev => [...prev, {id, message: msg}]);
        setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 5000);
    };

    const fetchRides = async () => {
        try {
            const res = await fetch(`/api/rides?_t=${Date.now()}`, { cache: "no-store", headers: getHeaders() });
            const data = await res.json();
            if (res.ok && Array.isArray(data)) {
                setError(null);
                const newPending = data.filter((r: Ride) => r.status === "REQUESTED" || r.status === "ASSIGNED" || r.status === "PENDING");
                const currentRequestedIds = new Set(newPending.map((r: Ride) => r.id));

                let hasNew = false;
                if (previousRidesRef.current.size > 0) {
                    newPending.forEach((r: Ride) => {
                        if (!previousRidesRef.current.has(r.id)) hasNew = true;
                    });
                } else if (newPending.length > 0 && !loading) {
                    hasNew = true;
                }
                if (hasNew) {
                    playChime();
                    addToast("New ride requested!");
                }
                previousRidesRef.current = currentRequestedIds as any;
                setRides(data);
            } else {
                setError(data?.error || "Unable to fetch rides from server");
            }
        } catch (e) {
            setError("Failed to fetch rides");
        } finally {
            setLoading(false);
        }
    };

    const [stats, setStats] = useState<any>(null);
    const fetchStats = async () => {
        try {
            const res = await fetch("/api/admin/stats", { headers: getHeaders() });
            if (res.ok) {
                const data = await res.json();
                setStats(data);
            }
        } catch (e) {
            console.error("Failed to fetch statistics", e);
        }
    };

    const fetchDrivers = async (ride?: Ride) => {
        try {
            const res = await fetch(`/api/admin/drivers?_t=${Date.now()}`, { cache: "no-store", headers: getHeaders() });
            if (res.ok) {
                const data = await res.json();
                const targetRide = ride || selectedRideForAssignment;

                const mapped = (Array.isArray(data) ? data : []).map((d: any) => {
                    const dist = (targetRide?.originLat && targetRide?.originLng && d.currentLat && d.currentLng)
                        ? getDistanceFromLatLonInKm(
                            targetRide.originLat,
                            targetRide.originLng,
                            d.currentLat,
                            d.currentLng
                        )
                        : null;
                    return { ...d, distance: dist };
                });

                mapped.sort((a: any, b: any) => {
                    const aOnline = a.status === "ONLINE" || a.isOnline ? 0 : 1;
                    const bOnline = b.status === "ONLINE" || b.isOnline ? 0 : 1;
                    if (aOnline !== bOnline) return aOnline - bOnline;
                    if (a.distance === null && b.distance !== null) return 1;
                    if (b.distance === null && a.distance !== null) return -1;
                    if (a.distance !== null && b.distance !== null) return a.distance - b.distance;
                    return (a.name || "").localeCompare(b.name || "");
                });
                setDrivers(mapped);
            }
        } catch (e) {
            console.error("Failed to fetch drivers", e);
        }
    };

    useEffect(() => {
        const loadInitialData = async () => {
            await Promise.all([fetchRides(), fetchStats(), fetchDrivers()]);
        };
        loadInitialData();

        const userStr = localStorage.getItem("user");
        if (userStr) {
            const user = JSON.parse(userStr);
            setUserRole(user.role);
        }

        // Live SSE stream connection for instant dispatch dashboard updates
        let sse: EventSource | null = null;
        try {
            sse = new EventSource("/api/rides/stream");
            sse.onmessage = (event) => {
                try {
                    const payload = JSON.parse(event.data);
                    if (["RIDE_REQUESTED", "RIDE_CREATED", "RIDE_OFFER_RECEIVED", "RIDE_CANCELLED", "RIDE_ACCEPTED", "DRIVER_ASSIGNED", "DRIVER_ARRIVED", "RIDE_STARTED", "RIDE_COMPLETED", "RIDE_UPDATED", "WALLET_UPDATED", "DRIVER_ONLINE", "DRIVER_OFFLINE", "LOCATION_UPDATED"].includes(payload.type)) {
                        fetchRides();
                        fetchStats();
                        if (payload.type === "DRIVER_ONLINE" || payload.type === "DRIVER_OFFLINE" || payload.type === "LOCATION_UPDATED") {
                            fetchDrivers();
                        }
                    }
                } catch {}
            };
        } catch {}

        // Cross-tab instant synchronization via BroadcastChannel & focus recovery
        let dispatchChannel: BroadcastChannel | null = null;
        const syncAll = () => {
            fetchRides();
            fetchStats();
            fetchDrivers();
        };
        try {
            dispatchChannel = new BroadcastChannel("africab_dispatch");
            dispatchChannel.onmessage = () => {
                fetchRides();
                fetchStats();
            };
        } catch {}

        const onFocusOrVisible = () => {
            if (document.visibilityState === "visible") {
                syncAll();
            }
        };
        window.addEventListener("focus", syncAll);
        document.addEventListener("visibilitychange", onFocusOrVisible);

        const interval = setInterval(() => {
            fetchRides();
            fetchStats();
        }, 3000);

        return () => {
            clearInterval(interval);
            window.removeEventListener("focus", syncAll);
            document.removeEventListener("visibilitychange", onFocusOrVisible);
            if (dispatchChannel) dispatchChannel.close();
            if (sse) sse.close();
        };
    }, []);

    const openFareModal = (ride: Ride) => {
        setSelectedRideForFare(ride);
        setManualFare(ride.fare ? ride.fare.toString() : "");
        setIsFareModalOpen(true);
    };

    const handleSaveFare = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedRideForFare) return;
        try {
            const res = await fetch("/api/rides", {
                method: "PATCH",
                headers: getHeaders(),
                body: JSON.stringify({
                    id: selectedRideForFare.id,
                    fare: parseFloat(manualFare),
                    status: "AWAITING_CONFIRMATION"
                })
            });
            if (res.ok) {
                alert("Fare updated successfully!");
                setIsFareModalOpen(false);
                fetchRides();
            }
        } catch (error) {
            alert("Error updating fare");
        }
    };

    const openAssignModal = (ride: Ride) => {
        setSelectedRideForAssignment(ride);
        fetchDrivers(ride);
        setIsAssignModalOpen(true);
    };

    const handleAssignDriver = async (driverId: string) => {
        if (!selectedRideForAssignment) return;
        try {
            const res = await fetch("/api/rides", {
                method: "PATCH",
                headers: getHeaders(),
                body: JSON.stringify({
                    id: selectedRideForAssignment.id,
                    driverId: driverId,
                    status: "ASSIGNED"
                })
            });
            if (res.ok) {
                addToast("Driver assigned!");
                setIsAssignModalOpen(false);
                fetchRides();
                fetchStats();
                try {
                    const ch = new BroadcastChannel("africab_dispatch");
                    ch.postMessage({ type: "DRIVER_ASSIGNED", rideId: selectedRideForAssignment.id, driverId });
                    ch.close();
                } catch {}
            }
        } catch (error) {
            alert("Error assigning driver");
        }
    };

    // Keyboard shortcut (Ctrl+D or Cmd+D) for Rapid Phone Dispatch
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
                e.preventDefault();
                setIsManualModalOpen(prev => !prev);
            }
        };
        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, []);

    const handleManualBooking = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            const res = await fetch("/api/rides", {
                method: "POST",
                headers: getHeaders(),
                body: JSON.stringify({
                    guestName: manualRide.name || "Phone Caller",
                    guestPhone: manualRide.phone,
                    originAddress: manualRide.pickup,
                    destAddress: manualRide.destination,
                    vehicleType: manualRide.vehicleType,
                    fare: manualRide.fare ? parseFloat(manualRide.fare) : undefined,
                    paymentMethod: manualRide.paymentMethod,
                    driverId: manualRide.assignedDriverId || undefined,
                    status: manualRide.assignedDriverId ? "ACCEPTED" : "REQUESTED"
                })
            });
            if (res.ok) {
                const createdRide = await res.json();
                addToast(`📞 Phone Ride Dispatched: #${(createdRide.id || "").slice(-4)}`);
                setIsManualModalOpen(false);
                setManualRide({ name: "", phone: "", pickup: "", destination: "", vehicleType: "SEDAN", fare: "", assignedDriverId: "", paymentMethod: "MOMO" });
                fetchRides();
                fetchStats();
            } else {
                const err = await res.json();
                alert(err.error || "Error dispatching ride");
            }
        } catch (error) {
            alert("Error dispatching ride");
        }
    };

    const handleClearData = async (e: React.FormEvent) => {
        e.preventDefault();
        if (clearConfirmText.toLowerCase() !== "confirm") return;
        setClearLoading(true);
        try {
            const res = await fetch("/api/admin/clear-data", {
                method: "POST",
                headers: getHeaders(),
                body: JSON.stringify({
                    actionType: clearActionType,
                    filter: clearActionType === "CLEAR_REQUESTS" ? clearFilter : undefined
                }),
            });
            if (res.ok) {
                setIsClearModalOpen(false);
                setClearConfirmText("");
                fetchRides();
            }
        } finally {
            setClearLoading(false);
        }
    };

    const ACTIVE_RIDE_STATUSES = new Set([
        "PENDING",
        "ASSIGNED",
        "REQUESTED",
        "ACCEPTED",
        "EN_ROUTE",
        "ARRIVED",
        "IN_PROGRESS",
        "AWAITING_CONFIRMATION",
    ]);
    const ROUTE_RIDE_STATUSES = new Set([
        "ASSIGNED",
        "ACCEPTED",
        "EN_ROUTE",
        "ARRIVED",
        "IN_PROGRESS",
    ]);
    const PENDING_RIDE_STATUSES = new Set([
        "REQUESTED",
        "ASSIGNED",
        "PENDING",
    ]);

    const isDriverOnline = (drv: Driver) =>
        drv.status === "ONLINE" || drv.status === "AVAILABLE" || Boolean(drv.isOnline);

    const activeDriverIds = new Set<string>();
    rides.forEach(r => {
        if (ROUTE_RIDE_STATUSES.has(r.status)) {
            if (r.driverId) activeDriverIds.add(r.driverId);
            if (r.driver?.id) activeDriverIds.add(r.driver.id);
            if (r.driver?.userId) activeDriverIds.add(r.driver.userId);
            if (r.driver?.user?.id) activeDriverIds.add(r.driver.user.id);
        }
    });

    const isDriverBusy = (drv: Driver) =>
        drv.status === "BUSY" ||
        drv.status === "ON_TRIP" ||
        activeDriverIds.has(drv.id) ||
        activeDriverIds.has(drv.driverProfileId);

    const onlineDriversCount = drivers.filter(d => isDriverOnline(d) || isDriverBusy(d)).length;
    const driversWithGpsCount = drivers.filter(d => Boolean(d.currentLat && d.currentLng)).length;
    const pendingRidesCount = rides.filter(r => PENDING_RIDE_STATUSES.has(r.status)).length;
    const activeTripsCount = rides.filter(r => ["ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(r.status)).length;

    const filteredRides = [...rides]
        .filter(r => {
            if (filter === "REQUESTED") return PENDING_RIDE_STATUSES.has(r.status);
            if (filter === "ACTIVE") return ROUTE_RIDE_STATUSES.has(r.status) || r.status === "AWAITING_CONFIRMATION";
            if (filter === "COMPLETED") return r.status === "COMPLETED";
            if (filter === "CANCELLED") return r.status === "CANCELLED" || Boolean(r.cancelledBy) || Boolean(r.driverCancellationRemark);
            return true;
        })
        .sort((a, b) => (b.sosAlert ? 1 : 0) - (a.sosAlert ? 1 : 0));

    const filteredDrivers = drivers.filter(d => {
        const online = isDriverOnline(d) || isDriverBusy(d);
        if (driverStatusFilter === "ONLINE" && !online) return false;
        if (driverStatusFilter === "OFFLINE" && online) return false;
        const q = driverSearch.trim().toLowerCase();
        if (!q) return true;
        return (
            (d.name || "").toLowerCase().includes(q) ||
            (d.vehicle || "").toLowerCase().includes(q) ||
            (d.licensePlate || "").toLowerCase().includes(q) ||
            (d.phone || "").toLowerCase().includes(q) ||
            (d.email || "").toLowerCase().includes(q)
        );
    });

    const focusedDriver = focusedDriverId
        ? drivers.find(d => d.id === focusedDriverId || d.driverProfileId === focusedDriverId) || null
        : null;
    const focusedRide = focusedRideId
        ? rides.find(r => r.id === focusedRideId) || null
        : null;

    const handleFocusDriver = (driverId: string) => {
        setFocusedRideId(null);
        setFocusedDriverId(prev => (prev === driverId ? null : driverId));
        mapSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    const handleFocusRide = (rideId: string) => {
        setFocusedDriverId(null);
        setFocusedRideId(prev => (prev === rideId ? null : rideId));
        mapSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    };

    const handleClearFocus = () => {
        setFocusedDriverId(null);
        setFocusedRideId(null);
    };

    const visibleMapDrivers = drivers.filter(d => {
        if (!d.currentLat || !d.currentLng) return false;
        if (focusedDriverId) {
            return d.id === focusedDriverId || d.driverProfileId === focusedDriverId;
        }
        if (focusedRide) {
            return Boolean(
                focusedRide.driverId === d.id ||
                focusedRide.driverId === d.driverProfileId ||
                focusedRide.driver?.id === d.driverProfileId ||
                focusedRide.driver?.user?.id === d.id ||
                (focusedRide.driver?.user?.name && focusedRide.driver.user.name === d.name)
            );
        }
        if (!showOfflineOnMap) {
            return isDriverOnline(d) || isDriverBusy(d);
        }
        return true;
    });

    const visibleMapRides = rides.filter(r => {
        if (focusedRideId) return r.id === focusedRideId;
        if (focusedDriver) {
            return (
                ROUTE_RIDE_STATUSES.has(r.status) &&
                (r.driverId === focusedDriver.id ||
                    r.driverId === focusedDriver.driverProfileId ||
                    r.driver?.id === focusedDriver.driverProfileId ||
                    r.driver?.user?.id === focusedDriver.id ||
                    (r.driver?.user?.name && r.driver.user.name === focusedDriver.name))
            );
        }
        return ACTIVE_RIDE_STATUSES.has(r.status);
    });

    const mapMarkers: MapMarker[] = [
        ...visibleMapDrivers.map(d => {
            const online = isDriverOnline(d);
            const busy = isDriverBusy(d);
            return {
                id: d.id,
                lat: d.currentLat!,
                lng: d.currentLng!,
                title: d.name,
                subtitle: `${d.vehicle}${d.licensePlate ? ` (${d.licensePlate})` : ""} • ${busy ? "ON TRIP" : online ? "ONLINE" : "OFFLINE"}`,
                type: (busy ? "ASSIGNED_DRIVER" : online ? "AVAILABLE_DRIVER" : "BUSY_DRIVER") as MapMarker["type"],
                vehicleType: d.vehicleType || d.vehicle,
                licensePlate: d.licensePlate,
                rating: d.rating,
            };
        }),
        ...visibleMapRides
            .filter(r => Boolean(r.originLat && r.originLng))
            .map(r => ({
                id: `pickup-${r.id}`,
                lat: r.originLat!,
                lng: r.originLng!,
                title: r.rider?.name || r.guestName || "Guest",
                subtitle: `Pickup (${r.status.replace("_", " ")}): ${r.originAddress}`,
                type: "PICKUP" as MapMarker["type"],
            })),
        ...visibleMapRides
            .filter(r => Boolean(r.destLat && r.destLng))
            .map(r => ({
                id: `dest-${r.id}`,
                lat: r.destLat!,
                lng: r.destLng!,
                title: `Destination: ${r.rider?.name || r.guestName || "Guest"}`,
                subtitle: `Dropoff: ${r.destAddress}`,
                type: "DESTINATION" as MapMarker["type"],
            })),
    ];

    const mapRoutes = visibleMapRides
        .filter(r => ROUTE_RIDE_STATUSES.has(r.status) && r.originLat && r.originLng && r.destLat && r.destLng)
        .map(r => ({
            id: r.id,
            origin: [r.originLat!, r.originLng!] as [number, number],
            destination: [r.destLat!, r.destLng!] as [number, number],
            color: r.status === "IN_PROGRESS" ? "#0f172a" : "#4f46e5",
            dashArray: r.status === "ACCEPTED" || r.status === "EN_ROUTE" ? "10, 10" : undefined,
        }));

    const handleMarkerClick = (marker: MapMarker) => {
        if (marker.id.startsWith("pickup-") || marker.id.startsWith("dest-")) {
            const rideId = marker.id.replace(/^(pickup|dest)-/, "");
            setFocusedDriverId(null);
            setFocusedRideId(rideId);
            return;
        }
        setFocusedRideId(null);
        setFocusedDriverId(marker.id);
    };

    return (
        <div className="space-y-6">
            {/* Top Dispatch Header Bar */}
            <div className="bg-white p-5 sm:p-6 rounded-[2rem] border border-slate-200/90 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                    <div className="flex items-center gap-3 flex-wrap">
                        <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Real-Time Dispatch</h1>
                        <span className="inline-flex items-center gap-1.5 bg-red-50 text-red-600 border border-red-200 text-[10px] font-black px-3 py-1 rounded-full tracking-wider uppercase">
                            <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
                            LIVE TELEMETRY
                        </span>
                    </div>
                    <p className="text-slate-500 font-semibold text-sm mt-1">
                        Monitor live rides, driver positions, and active routes across Liberia without overlap.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                    <button
                        type="button"
                        onClick={() => {
                            fetchRides();
                            fetchStats();
                            fetchDrivers();
                        }}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-3 rounded-2xl font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2"
                    >
                        <RefreshCcw size={15} /> Refresh
                    </button>
                    {userRole === "SUPER_ADMIN" && (
                        <button
                            onClick={() => setIsClearModalOpen(true)}
                            className="bg-red-50 text-red-600 border border-red-200 px-5 py-3 rounded-2xl font-black text-xs uppercase tracking-wider hover:bg-red-600 hover:text-white transition-all shadow-sm flex items-center gap-2"
                        >
                            <ShieldAlert size={16} /> Data Mgmt
                        </button>
                    )}
                    <button
                        onClick={() => setIsManualModalOpen(true)}
                        className="bg-yellow-400 text-black px-5 py-3 rounded-2xl font-black text-xs uppercase tracking-wider hover:bg-yellow-300 transition-all shadow-md flex items-center gap-2"
                    >
                        <Phone size={16} /> Call to Dispatch
                    </button>
                </div>
            </div>

            {/* Visible Error Banner if API sync fails */}
            {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 px-5 py-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs font-bold">
                    <div className="flex items-center gap-2">
                        <AlertCircle size={16} className="text-red-600 shrink-0" />
                        <span>Dispatch sync issue: {error}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => { fetchRides(); fetchStats(); fetchDrivers(); }}
                        className="px-3.5 py-1.5 rounded-xl bg-red-600 text-white font-black uppercase tracking-wider text-[10px] hover:bg-red-700 transition-all"
                    >
                        Retry Sync
                    </button>
                </div>
            )}

            {/* Clean KPI Summary Strip (Never clips or overlaps map) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/90 shadow-sm flex flex-col justify-between gap-3">
                    <div className="flex justify-between items-center gap-2">
                        <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-100 flex items-center justify-center shrink-0">
                            <Activity size={20} className="text-red-600" />
                        </div>
                        <span className="text-[10px] font-black uppercase text-red-600 bg-red-50 px-2.5 py-1 rounded-full border border-red-100">
                            Active Queue
                        </span>
                    </div>
                    <div>
                        <h3 className="text-2xl xl:text-3xl font-black text-slate-900 tracking-tight tabular-nums">
                            {stats?.pendingRides ?? pendingRidesCount}
                        </h3>
                        <p className="text-xs font-black text-slate-500 uppercase tracking-wider mt-0.5">Pending Rides</p>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/90 shadow-sm flex flex-col justify-between gap-3">
                    <div className="flex justify-between items-center gap-2">
                        <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
                            <Compass size={20} className="text-blue-600" />
                        </div>
                        <span className="text-[10px] font-black uppercase text-blue-600 bg-blue-50 px-2.5 py-1 rounded-full border border-blue-100">
                            Live Grid
                        </span>
                    </div>
                    <div>
                        <h3 className="text-2xl xl:text-3xl font-black text-slate-900 tracking-tight tabular-nums">
                            {drivers.length > 0 ? onlineDriversCount : (stats?.activeDrivers || 0)}
                            <span className="text-sm font-bold text-slate-400 ml-1.5">/ {drivers.length}</span>
                        </h3>
                        <p className="text-xs font-black text-slate-500 uppercase tracking-wider mt-0.5">Drivers Online</p>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/90 shadow-sm flex flex-col justify-between gap-3">
                    <div className="flex justify-between items-center gap-2">
                        <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center shrink-0">
                            <Navigation size={20} className="text-indigo-600" />
                        </div>
                        <span className="text-[10px] font-black uppercase text-indigo-600 bg-indigo-50 px-2.5 py-1 rounded-full border border-indigo-100">
                            In Transit
                        </span>
                    </div>
                    <div>
                        <h3 className="text-2xl xl:text-3xl font-black text-slate-900 tracking-tight tabular-nums">
                            {activeTripsCount}
                        </h3>
                        <p className="text-xs font-black text-slate-500 uppercase tracking-wider mt-0.5">Active Trips</p>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-[1.75rem] border border-slate-200/90 shadow-sm flex flex-col justify-between gap-3">
                    <div className="flex justify-between items-center gap-2">
                        <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0">
                            <DollarSign size={20} className="text-emerald-600" />
                        </div>
                        <span className="text-[10px] font-black uppercase text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100">
                            Total Shift
                        </span>
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-2xl xl:text-3xl font-black text-emerald-700 tracking-tight tabular-nums truncate" title={formatUSD(stats?.totalRevenue || 0)}>
                            {formatUSD(stats?.totalRevenue || 0)}
                        </h3>
                        <p className="text-xs font-black text-slate-500 uppercase tracking-wider mt-0.5">Gross Revenue</p>
                    </div>
                </div>
            </div>

            {/* Primary Dispatch Workspace: Side-by-Side Queue + Dedicated Unobstructed Map */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                {/* Dedicated Live Map Panel (Ordered first when expanded so map leads clearly) */}
                <div
                    ref={mapSectionRef}
                    className={`${isLiveMapOpen ? "lg:col-span-12 order-1" : "lg:col-span-7 xl:col-span-8 lg:order-2"} bg-white rounded-[2rem] border border-slate-200/90 shadow-sm flex flex-col overflow-hidden`}
                >
                    {/* Map Toolbar & Legend (Kept cleanly outside the map viewport) */}
                    <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3 flex-wrap">
                            <div className="w-9 h-9 rounded-xl bg-slate-900 text-yellow-400 flex items-center justify-center shrink-0">
                                <MapIcon size={18} />
                            </div>
                            <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                    <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">Live Fleet &amp; Movement Map</h2>
                                    <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                        <Radio size={11} className="animate-pulse" />
                                        {driversWithGpsCount} GPS Active
                                    </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-[10px] font-black uppercase text-slate-500">
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-emerald-500" /> Available
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-indigo-600" /> On Trip
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-red-500" /> Offline / Busy
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full bg-black" /> Pickup
                                    </span>
                                    <span className="inline-flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-xs bg-slate-900" /> Dropoff
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {(focusedDriverId || focusedRideId) && (
                                <button
                                    type="button"
                                    onClick={handleClearFocus}
                                    className="px-3 py-1.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-[10px] font-black uppercase tracking-wider transition-all"
                                >
                                    Show All Fleet
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setShowOfflineOnMap(prev => !prev)}
                                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all ${
                                    showOfflineOnMap
                                        ? "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                                        : "bg-slate-900 text-white border-slate-900"
                                }`}
                            >
                                {showOfflineOnMap ? "All With GPS" : "Online Only"}
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsLiveMapOpen(prev => !prev)}
                                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all"
                            >
                                {isLiveMapOpen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                                {isLiveMapOpen ? "Standard View" : "Expand Map"}
                            </button>
                        </div>
                    </div>

                    {/* Completely Unobstructed Live Map Canvas */}
                    <div className={`relative w-full ${isLiveMapOpen ? "h-[680px]" : "h-[520px] lg:h-[580px]"} bg-slate-100`}>
                        <Map
                            fullScreen={false}
                            markers={mapMarkers}
                            routes={mapRoutes}
                            onMarkerClick={handleMarkerClick}
                            className="h-full w-full rounded-none"
                        />
                    </div>

                    {/* Slim Status Footer Below Map */}
                    <div className="px-5 py-2.5 bg-slate-50/90 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-600">
                        <div>
                            {focusedDriver ? (
                                <span className="text-slate-900">
                                    Tracking Driver: <strong className="font-black">{focusedDriver.name}</strong> ({focusedDriver.vehicle}{focusedDriver.licensePlate ? ` • ${focusedDriver.licensePlate}` : ""})
                                </span>
                            ) : focusedRide ? (
                                <span className="text-slate-900">
                                    Tracking Ride: <strong className="font-black">{focusedRide.originAddress}</strong> &rarr; <strong className="font-black">{focusedRide.destAddress}</strong>
                                </span>
                            ) : driversWithGpsCount === 0 && visibleMapRides.length === 0 ? (
                                <span>Centered on Monrovia, Liberia &bull; Live vehicle markers appear automatically when drivers broadcast GPS coordinates.</span>
                            ) : (
                                <span>Showing {visibleMapDrivers.length} vehicle markers and {mapRoutes.length} active routes &bull; Click any marker on the map to inspect.</span>
                            )}
                        </div>
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Auto-Sync 4s
                        </span>
                    </div>
                </div>

                {/* Incoming & Active Dispatch Queue */}
                <div className={`${isLiveMapOpen ? "lg:col-span-12 order-2 h-[420px]" : "lg:col-span-5 xl:col-span-4 lg:order-1 h-[620px] lg:h-auto lg:max-h-[680px]"} bg-white rounded-[2rem] border border-slate-200/90 shadow-sm flex flex-col overflow-hidden`}>
                    <div className="p-5 border-b border-slate-100 bg-slate-50/70 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                            <div>
                                <h2 className="text-lg font-black text-slate-900 tracking-tight">Incoming Requests</h2>
                                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                                    {filteredRides.length} {filter === "ALL" ? "total" : filter.toLowerCase()} &bull; {pendingRidesCount} pending
                                </p>
                            </div>
                            <span className="bg-red-600 text-white text-[10px] font-black px-3 py-1 rounded-full animate-pulse tracking-wider">
                                LIVE
                            </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 bg-slate-200/70 p-1 rounded-xl">
                            {(["ALL", "REQUESTED", "ACTIVE", "COMPLETED", "CANCELLED"] as const).map(tab => (
                                <button
                                    key={tab}
                                    type="button"
                                    onClick={() => setFilter(tab)}
                                    className={`py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                        filter === tab
                                            ? "bg-white text-slate-900 shadow-sm"
                                            : "text-slate-500 hover:text-slate-900"
                                    }`}
                                >
                                    {tab === "REQUESTED" ? "Pending" : tab}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                        {filteredRides.length === 0 ? (
                            <div className="h-full min-h-[220px] rounded-[1.5rem] border-2 border-dashed border-slate-200 bg-slate-50/60 flex flex-col items-center justify-center text-center px-6 py-10">
                                <MapPin size={28} className="text-slate-300 mb-2" />
                                <p className="text-slate-600 font-black text-xs uppercase tracking-widest">No {filter === "ALL" ? "active" : filter.toLowerCase()} requests</p>
                                <p className="text-slate-400 text-xs font-medium mt-1">
                                    New app or telephone dispatch bookings will appear here immediately.
                                </p>
                            </div>
                        ) : filteredRides.map(ride => {
                            const hasCoords = Boolean((ride.originLat && ride.originLng) || (ride.destLat && ride.destLng));
                            const isFocused = focusedRideId === ride.id;
                            return (
                                <div
                                    key={ride.id}
                                    className={`p-4 rounded-[1.5rem] border-2 transition-all relative shadow-sm ${
                                        ride.sosAlert
                                            ? "border-red-600 bg-red-100/70 shadow-red-200 animate-pulse"
                                            : isFocused
                                            ? "border-slate-900 bg-yellow-50/50"
                                            : ride.status === "REQUESTED"
                                            ? "border-red-500 bg-red-50/30"
                                            : "border-slate-100 bg-white hover:border-slate-300"
                                    }`}
                                >
                                    <div className="flex justify-between items-start gap-2 mb-2.5">
                                        <div className="min-w-0">
                                            <p className="font-black text-slate-900 text-sm truncate">{ride.guestName || ride.rider?.name || "Guest"}</p>
                                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{ride.rider ? "APP USER" : "GUEST"}</p>
                                        </div>
                                        <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase border shrink-0 ${
                                            ride.sosAlert
                                                ? "bg-red-600 text-white border-red-700 animate-bounce"
                                                : "bg-slate-100 text-slate-700 border-slate-200"
                                        }`}>
                                            {ride.sosAlert ? "🚨 SOS ACTIVE" : ride.status.replace("_", " ")}
                                        </span>
                                    </div>

                                    <div className="space-y-1.5 mb-3 text-xs font-bold text-slate-700">
                                        <div className="flex items-center gap-2"><MapPin size={13} className="text-red-500 shrink-0" /> <span className="truncate">{ride.originAddress}</span></div>
                                        <div className="flex items-center gap-2"><Navigation size={13} className="text-slate-900 shrink-0" /> <span className="truncate">{ride.destAddress}</span></div>
                                        {ride.driver?.user?.name && (
                                            <div className="flex items-center gap-2 text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl border border-emerald-200/70">
                                                <Car size={13} className="shrink-0" />
                                                <span className="truncate">
                                                    {ride.driver.user.name}
                                                    {ride.driver.licensePlate ? ` • ${ride.driver.licensePlate}` : ""}
                                                </span>
                                            </div>
                                        )}
                                        {(ride.driverCancellationRemark || ride.walletRefundAmount) && (
                                            <div className="mt-1.5 p-2 rounded-xl bg-indigo-50 border border-indigo-200/80 text-[11px] space-y-1">
                                                {ride.driverCancellationRemark && (
                                                    <p className="text-indigo-950 font-semibold leading-snug">
                                                        <span className="font-black uppercase text-[9px] tracking-wider text-indigo-700 mr-1">Driver Remark:</span>
                                                        {ride.driverCancellationRemark}
                                                    </p>
                                                )}
                                                {Number(ride.walletRefundAmount || 0) > 0 && (
                                                    <p className="text-emerald-700 font-black text-[10px]">
                                                        Refunded +{Number(ride.walletRefundAmount).toFixed(0)} LRD to driver wallet
                                                    </p>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                                        <div className="font-black text-base text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl border border-emerald-200/60 tabular-nums">
                                            ${ride.fare?.toFixed(2) || "0.00"}
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            {hasCoords && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleFocusRide(ride.id)}
                                                    title="Focus route on Live Map"
                                                    className={`p-2 rounded-xl border transition-all ${
                                                        isFocused
                                                            ? "bg-slate-900 text-yellow-400 border-slate-900"
                                                            : "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200"
                                                    }`}
                                                >
                                                    <Crosshair size={13} />
                                                </button>
                                            )}
                                            {(ride.guestPhone || ride.rider?.phone) && (
                                                <a
                                                    href={`tel:${ride.guestPhone || ride.rider?.phone}`}
                                                    className="p-2 bg-red-100 hover:bg-red-200 text-red-700 rounded-xl"
                                                    title="Call passenger"
                                                >
                                                    <Phone size={13} />
                                                </a>
                                            )}
                                            {(ride.status === "REQUESTED" || ride.status === "ASSIGNED" || ride.status === "PENDING") && (
                                                <>
                                                    {!ride.fare ? (
                                                        <button onClick={() => openFareModal(ride)} className="px-3 py-1.5 bg-yellow-400 text-slate-950 rounded-xl font-black text-[11px] uppercase tracking-wider hover:bg-yellow-300 shadow-sm">Set Fare</button>
                                                    ) : (
                                                        <button onClick={() => openAssignModal(ride)} className="px-3 py-1.5 bg-slate-950 text-white rounded-xl font-black text-[11px] uppercase tracking-wider hover:bg-red-600 shadow-sm">
                                                            {ride.driver ? "Reassign" : "Assign"}
                                                        </button>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* Full-Width Fleet Drivers Directory (Cleanly below Map & Queue) */}
            <div className="bg-white p-6 rounded-[2rem] border border-slate-200/90 shadow-sm space-y-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div>
                        <h2 className="text-xl font-black text-slate-900 tracking-tight">Fleet Drivers Directory</h2>
                        <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mt-0.5">
                            {drivers.length} drivers registered &bull; {onlineDriversCount} online &bull; {driversWithGpsCount} reporting GPS
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        <div className="relative">
                            <Search size={14} className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                            <input
                                type="text"
                                value={driverSearch}
                                onChange={e => setDriverSearch(e.target.value)}
                                placeholder="Search driver, plate, vehicle..."
                                className="pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-slate-900 w-56"
                            />
                        </div>

                        <div className="inline-flex bg-slate-100 p-1 rounded-xl">
                            {(["ALL", "ONLINE", "OFFLINE"] as const).map(statusTab => (
                                <button
                                    key={statusTab}
                                    type="button"
                                    onClick={() => setDriverStatusFilter(statusTab)}
                                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                        driverStatusFilter === statusTab
                                            ? "bg-white text-slate-900 shadow-sm"
                                            : "text-slate-500 hover:text-slate-900"
                                    }`}
                                >
                                    {statusTab}
                                </button>
                            ))}
                        </div>

                        <button
                            type="button"
                            onClick={() => fetchDrivers()}
                            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all"
                        >
                            <RefreshCcw size={12} /> Sync Drivers
                        </button>
                    </div>
                </div>

                {filteredDrivers.length === 0 ? (
                    <div className="min-h-[120px] bg-slate-50 rounded-[1.5rem] border-2 border-dashed border-slate-200 flex items-center justify-center p-6 text-center">
                        <p className="text-xs font-bold text-slate-500">
                            {drivers.length === 0 ? "No drivers loaded yet. Click Sync Drivers to refresh." : "No drivers match the current filter."}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {filteredDrivers.map((drv) => {
                            const online = isDriverOnline(drv);
                            const busy = isDriverBusy(drv);
                            const hasGps = Boolean(drv.currentLat && drv.currentLng);
                            const isFocused = focusedDriverId === drv.id || focusedDriverId === drv.driverProfileId;
                            return (
                                <div
                                    key={drv.id}
                                    className={`p-4 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                                        isFocused
                                            ? "bg-yellow-50/70 border-slate-900 shadow-sm"
                                            : "bg-slate-50/80 border-slate-200/80 hover:border-slate-300"
                                    }`}
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="relative w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center font-black text-xs shrink-0">
                                            {(drv.name || "D").charAt(0).toUpperCase()}
                                            <span
                                                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                                                    busy ? "bg-indigo-500" : online ? "bg-emerald-500" : "bg-slate-400"
                                                }`}
                                            />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <p className="text-sm font-black text-slate-900 truncate">{drv.name}</p>
                                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                                                    busy
                                                        ? "bg-indigo-100 text-indigo-700"
                                                        : online
                                                        ? "bg-emerald-100 text-emerald-700"
                                                        : "bg-slate-200 text-slate-600"
                                                }`}>
                                                    {busy ? "ON TRIP" : online ? "ONLINE" : "OFFLINE"}
                                                </span>
                                            </div>
                                            <p className="text-[11px] font-semibold text-slate-500 truncate mt-0.5">
                                                {drv.vehicle} &bull; {drv.licensePlate || "No Plate"}
                                            </p>
                                            <p className="text-[10px] font-medium text-slate-400 truncate">
                                                {drv.phone || drv.email || "No Contact"}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                                        <p className="text-xs font-black text-slate-900 tabular-nums">
                                            {Number(drv.walletBalance ?? 0).toFixed(0)} {drv.walletCurrency || "LRD"}
                                        </p>
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-[10px] font-bold text-amber-600">★ {Number(drv.rating ?? 5.0).toFixed(1)}</span>
                                            {hasGps ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleFocusDriver(drv.id)}
                                                    className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1 transition-all ${
                                                        isFocused
                                                            ? "bg-slate-900 text-yellow-400"
                                                            : "bg-white border border-slate-200 hover:border-slate-900 text-slate-700"
                                                    }`}
                                                    title="Locate driver on Live Map"
                                                >
                                                    <Crosshair size={11} /> Locate
                                                </button>
                                            ) : (
                                                <span className="text-[9px] font-bold uppercase text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">
                                                    No GPS
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Rapid Phone Call Dispatch Modal */}
            {isManualModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white rounded-[2rem] w-full max-w-xl shadow-2xl overflow-hidden border border-slate-200">
                        {/* Header */}
                        <div className="px-6 py-5 bg-gradient-to-r from-yellow-400 to-amber-400 text-slate-950 flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-black/10 rounded-xl">
                                    <Phone size={22} className="text-slate-950" />
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 className="text-lg font-black text-slate-950">Rapid Phone Dispatch</h3>
                                        <span className="text-[10px] font-black uppercase px-2 py-0.5 bg-black text-yellow-400 rounded-md">
                                            Ctrl + D
                                        </span>
                                    </div>
                                    <p className="text-xs font-bold text-slate-900/80">Telephone booking & instant driver assignment</p>
                                </div>
                            </div>
                            <button 
                                onClick={() => setIsManualModalOpen(false)} 
                                className="w-8 h-8 rounded-full bg-black/10 hover:bg-black/20 flex items-center justify-center font-black text-slate-950 transition-all"
                            >
                                ✕
                            </button>
                        </div>

                        <form onSubmit={handleManualBooking} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
                            {/* Caller Info */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                        Caller Name
                                    </label>
                                    <input 
                                        type="text" 
                                        placeholder="e.g. John Doe / Guest" 
                                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold focus:border-yellow-400 outline-none transition-all" 
                                        value={manualRide.name} 
                                        onChange={e => setManualRide({...manualRide, name: e.target.value})} 
                                    />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                        Phone Number *
                                    </label>
                                    <input 
                                        type="tel" 
                                        required 
                                        placeholder="+231..." 
                                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold focus:border-yellow-400 outline-none transition-all" 
                                        value={manualRide.phone} 
                                        onChange={e => setManualRide({...manualRide, phone: e.target.value})} 
                                    />
                                </div>
                            </div>

                            {/* Pickup & Destination */}
                            <div className="space-y-3">
                                <div>
                                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                        Pickup Location *
                                    </label>
                                    <input 
                                        type="text" 
                                        required 
                                        placeholder="e.g. Sinkor 12th Street, Mamba Point, Boulevard Palace" 
                                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold focus:border-yellow-400 outline-none transition-all" 
                                        value={manualRide.pickup} 
                                        onChange={e => setManualRide({...manualRide, pickup: e.target.value})} 
                                    />
                                </div>

                                <div>
                                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                        Drop-off Destination *
                                    </label>
                                    <input 
                                        type="text" 
                                        required 
                                        placeholder="e.g. Roberts International Airport (RIA), Paynesville Red Light" 
                                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold focus:border-yellow-400 outline-none transition-all" 
                                        value={manualRide.destination} 
                                        onChange={e => setManualRide({...manualRide, destination: e.target.value})} 
                                    />
                                </div>

                                {/* Quick Monrovia Preset Buttons */}
                                <div className="flex flex-wrap gap-1.5 pt-1">
                                    {[
                                        { label: "✈️ RIA Airport", dest: "Roberts International Airport (RIA)", fare: "45" },
                                        { label: "🏢 Sinkor 12th St", dest: "Sinkor 12th Street, Monrovia", fare: "5" },
                                        { label: "🛒 Red Light", dest: "Paynesville Red Light Market", fare: "8" },
                                        { label: "🚢 Freeport", dest: "Freeport of Monrovia, Bushrod", fare: "7" },
                                        { label: "🏛️ Mamba Point", dest: "Mamba Point Embassy Zone", fare: "6" },
                                    ].map((preset, i) => (
                                        <button
                                            key={i}
                                            type="button"
                                            onClick={() => setManualRide({...manualRide, destination: preset.dest, fare: preset.fare})}
                                            className="px-2.5 py-1 bg-slate-100 hover:bg-yellow-100 text-slate-700 hover:text-slate-900 border border-slate-200 rounded-lg text-[11px] font-bold transition-all"
                                        >
                                            {preset.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Ride Tier & Optional Fare Override */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                                <div>
                                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                        Vehicle Class
                                    </label>
                                    <select 
                                        title="Vehicle Class"
                                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-yellow-400 transition-all"
                                        value={manualRide.vehicleType}
                                        onChange={e => setManualRide({...manualRide, vehicleType: e.target.value})}
                                    >
                                        <option value="SEDAN">Standard Sedan (Car)</option>
                                        <option value="COMFORT">Comfort Air-Con</option>
                                        <option value="VIP">VIP Executive SUV</option>
                                        <option value="VAN">Cargo / Delivery Van</option>
                                    </select>
                                </div>

                                <div>
                                    <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                        Agreed Fare (USD $) - Optional
                                    </label>
                                    <input 
                                        type="number" 
                                        step="0.5" 
                                        placeholder="Auto-calculated if blank" 
                                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:border-yellow-400 outline-none transition-all" 
                                        value={manualRide.fare} 
                                        onChange={e => setManualRide({...manualRide, fare: e.target.value})} 
                                    />
                                </div>
                            </div>

                            {/* Direct Driver Assignment (Optional) */}
                            <div>
                                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1">
                                    Direct Driver Assignment (Optional)
                                </label>
                                <select 
                                    title="Assign Driver"
                                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold outline-none focus:border-yellow-400 transition-all"
                                    value={manualRide.assignedDriverId}
                                    onChange={e => setManualRide({...manualRide, assignedDriverId: e.target.value})}
                                >
                                    <option value="">Auto-Dispatch to Nearest Driver</option>
                                    {drivers.filter(d => d.status === "ONLINE" || d.status === "AVAILABLE").map(d => (
                                        <option key={d.id} value={d.driverProfileId || d.id}>
                                            {d.name} ({d.vehicle}) {d.distance ? `• ${d.distance.toFixed(1)} km away` : ""}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Payment Method */}
                            <div>
                                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
                                    Payment Method
                                </label>
                                <div className="grid grid-cols-3 gap-2">
                                    {[
                                        { id: "MOMO", label: "📱 Mobile Money" },
                                        { id: "CASH", label: "💵 Cash (USD/LRD)" },
                                        { id: "CORPORATE", label: "🏢 Corporate Account" },
                                    ].map(method => (
                                        <button
                                            key={method.id}
                                            type="button"
                                            onClick={() => setManualRide({...manualRide, paymentMethod: method.id})}
                                            className={`p-2 rounded-xl border text-xs font-bold transition-all ${
                                                manualRide.paymentMethod === method.id 
                                                    ? 'border-yellow-500 bg-yellow-50 text-slate-950 font-black ring-2 ring-yellow-400/20' 
                                                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                                            }`}
                                        >
                                            {method.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Actions */}
                            <div className="pt-3 flex gap-2">
                                <button 
                                    type="button" 
                                    onClick={() => setIsManualModalOpen(false)} 
                                    className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs uppercase tracking-wider transition-all"
                                >
                                    Cancel
                                </button>
                                <button 
                                    type="submit" 
                                    className="flex-1 py-3 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-xl font-black text-xs uppercase tracking-wider transition-all shadow-md active:scale-95"
                                >
                                    ⚡ Dispatch Ride Immediately
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {isAssignModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                    <div className="bg-white rounded-[2rem] w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[80vh]">
                        <div className="p-6 border-b bg-gray-50 flex justify-between items-center">
                            <h3 className="font-black text-xl">Select Driver</h3>
                            <button onClick={() => setIsAssignModalOpen(false)} className="font-bold">✕</button>
                        </div>
                        <div className="p-4 overflow-y-auto space-y-2">
                            {drivers.length === 0 ? (
                                <p className="text-center text-sm font-bold text-gray-400 py-8">No drivers available.</p>
                            ) : drivers.map(d => (
                                <div key={d.id} onClick={() => handleAssignDriver(d.driverProfileId || d.id)} className="p-4 border rounded-2xl flex items-center justify-between cursor-pointer hover:border-black transition-all">
                                    <div className="flex items-center gap-4 min-w-0">
                                        <div className="w-10 h-10 bg-gray-200 rounded-full flex items-center justify-center font-bold text-sm shrink-0">{(d.name || "D").charAt(0).toUpperCase()}</div>
                                        <div className="min-w-0">
                                            <p className="font-bold truncate">{d.name} {d.phone ? `• ${d.phone}` : ""}</p>
                                            <p className="text-[10px] text-gray-500 uppercase font-black truncate">
                                                {d.status} • {d.vehicle} {d.licensePlate ? `(${d.licensePlate})` : ""}
                                                {d.distance !== null && d.distance !== undefined ? ` • ${d.distance.toFixed(1)} km` : ""}
                                            </p>
                                        </div>
                                    </div>
                                    <ChevronRight size={20} className="text-gray-300 shrink-0" />
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {isFareModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                    <div className="bg-white rounded-[2rem] w-full max-w-sm shadow-2xl p-8">
                        <h3 className="text-2xl font-black mb-4">Set Manual Fare</h3>
                        <form onSubmit={handleSaveFare} className="space-y-6">
                            <input type="number" title="Manual Fare" placeholder="Enter fare amount" step="0.01" required autoFocus className="w-full p-4 border-2 rounded-2xl text-2xl font-black outline-none focus:border-red-600" value={manualFare} onChange={e => setManualFare(e.target.value)} />
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setIsFareModalOpen(false)} className="flex-1 p-4 bg-gray-100 rounded-2xl font-bold">Cancel</button>
                                <button type="submit" className="flex-1 p-4 bg-black text-white rounded-2xl font-black">Confirm</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {isClearModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
                    <div className="bg-white rounded-2xl w-full max-w-md p-6">
                        <h3 className="text-xl font-bold mb-4 text-red-600 flex items-center gap-2"><ShieldAlert size={20} /> Admin Reset</h3>
                        <form onSubmit={handleClearData} className="space-y-4">
                            <select title="Admin Reset Action Type" className="w-full p-3 border rounded-xl font-bold" value={clearActionType} onChange={e => setClearActionType(e.target.value)}>
                                <option value="CLEAR_REQUESTS">Clear All Requests</option>
                                <option value="CLEAR_ALL_DRIVERS">Clear All Driver Requests &amp; History</option>
                                <option value="CLEAR_ALL">Wipe All Ride Requests &amp; History</option>
                            </select>
                            <input type="text" required placeholder="Type 'confirm' to execute" className="w-full p-3 border-2 border-red-50 rounded-xl focus:border-red-600" value={clearConfirmText} onChange={e => setClearConfirmText(e.target.value)} />
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setIsClearModalOpen(false)} className="flex-1 p-3 bg-gray-100 rounded-xl font-bold">Cancel</button>
                                <button type="submit" disabled={clearLoading} className="flex-1 p-3 bg-red-600 text-white rounded-xl font-bold">{clearLoading ? "Processing..." : "Execute Wipe"}</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Toasts */}
            <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2 pointer-events-none">
                {toasts.map(t => (
                    <div key={t.id} className="bg-white p-4 rounded-xl shadow-xl border flex items-center gap-3 animate-in fade-in slide-in-from-right-5 pointer-events-auto">
                        <div className="w-2 h-2 rounded-full bg-red-600 animate-ping" />
                        <span className="text-sm font-bold">{t.message}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}
