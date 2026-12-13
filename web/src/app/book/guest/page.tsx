"use client";

import React, { useState, Suspense, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
    Phone,
    MapPin,
    ArrowRight,
    Snowflake,
    Wifi,
    DollarSign,
    Loader2,
    Radio,
    Star,
    Compass,
    Activity,
    UserCheck,
    RefreshCw,
    Navigation,
    PhoneCall,
    Share2,
    X,
    Copy,
    CheckCircle2,
    Zap,
    Clock,
    Shield,
    LocateFixed,
    AlertCircle
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatDual } from "@/utils/currency";
import { NearbyDriverResult } from "@/lib/geo";
import type { MapMarker, MapRoute } from "@/components/MapComponent";
import ShareModal from "@/components/ShareModal";
import { MapProvider, useMapProvider } from "@/components/map/MapProvider";
import type { AutocompletePrediction } from "@/services/map/LocationProvider";
import { GpsFilter } from "@/lib/gpsFilter";
import { buildSegmentedRoutes, haversineDistanceKm } from "@/lib/routing";
import { normalizePaymentMethod } from "@/lib/payments";
import CustomerRideAlertBanner from "@/components/CustomerRideAlertBanner";
import { useCustomerRideAlerts } from "@/lib/customerRideAlerts";

// Lazy-load MapComponent
const MapComponent = dynamic(() => import("@/components/MapComponent"), {
    ssr: false,
    loading: () => (
        <div className="w-full h-full flex items-center justify-center bg-slate-100 rounded-3xl border border-slate-200">
            <div className="flex flex-col items-center gap-3 text-slate-500">
                <Loader2 size={28} className="animate-spin text-slate-900" />
                <span className="text-xs font-bold">Loading Live Map…</span>
            </div>
        </div>
    )
});

// Helper: Infer the ride experience category from a vehicle model string
function inferVehicleCategory(vehicleModel: string | null | undefined): "Regular" | "Comfort" | "VIP" {
    if (!vehicleModel) return "Regular";
    const m = vehicleModel.toLowerCase();
    if (
        m.includes("vip") || m.includes("luxury") || m.includes("rav4") ||
        m.includes("prado") || m.includes("land cruiser") || m.includes("suv") ||
        m.includes("7-seater") || m.includes("hilux") || m.includes("patrol")
    ) return "VIP";
    if (
        m.includes("comfort") || m.includes("ac") || m.includes("elantra") ||
        m.includes("camry") || m.includes("accord") || m.includes("civic") ||
        m.includes("hyundai") || m.includes("salon") || m.includes("yellow/black")
    ) return "Comfort";
    return "Regular";
}

// Helper: Normalize vehicle type strings
function normalizeVehicleType(vehicleType?: string | null, vehicleModel?: string | null): "Car" | "Bike" | "Tricycle" {
    const t = (vehicleType || "").toLowerCase();
    const m = (vehicleModel || "").toLowerCase();
    if (t.includes("bike") || t.includes("motor") || m.includes("yamaha") || m.includes("bike") || m.includes("crux") || m.includes("boxer") || m.includes("honda")) {
        return "Bike";
    }
    if (t.includes("tri") || t.includes("keke") || t.includes("bajaj") || t.includes("tvs") || m.includes("keke") || m.includes("tvs") || m.includes("bajaj") || m.includes("tri")) {
        return "Tricycle";
    }
    return "Car";
}

interface RideStatus {
    id?: string;
    status?: string;
    fare?: number;
    originAddress?: string;
    destAddress?: string;
    originLat?: number;
    originLng?: number;
    destLat?: number;
    destLng?: number;
    passengerName?: string;
    vehicleType?: string;
    rideCategory?: string;
    paymentMethod?: string;
    stops?: any[];
    driverId?: string;
    driver?: {
        id?: string;
        vehicleType?: string;
        vehicleModel?: string;
        vehicleColor?: string;
        licensePlate?: string;
        rating?: number;
        currentLat?: number;
        currentLng?: number;
        speed?: number;
        heading?: number;
        user?: {
            name?: string;
            phone?: string;
        };
    } | null;
}

function GuestBookingContent() {
    const searchParams = useSearchParams();
    const [step, setStep] = useState(searchParams.get("pickup") || searchParams.get("destination") ? 2 : 1);
    const [loading, setLoading] = useState(false);
    const [isRestoringRide, setIsRestoringRide] = useState(false);
    const [cancellingRide, setCancellingRide] = useState(false);
    const [requestError, setRequestError] = useState<string | null>(null);
    const [phone, setPhone] = useState("");
    const [session, setSession] = useState<string | null>(null);
    const [trip, setTrip] = useState({
        pickup: searchParams.get("pickup") || searchParams.get("origin") || "Current Location (Detecting GPS...)",
        destination: searchParams.get("destination") || "Redlight, Paynesville",
        payment: normalizePaymentMethod(searchParams.get("payment")),
        name: searchParams.get("name") || "",
        category: searchParams.get("category") || searchParams.get("tier") || "Regular",
        vehicleType: searchParams.get("vehicleType") || "Car"
    });
    const [attemptedStep3Submit, setAttemptedStep3Submit] = useState(false);
    const isStep3Complete = trip.pickup.trim() !== "" && trip.destination.trim() !== "" && trip.category !== "";

    // Geolocation & Permission State
    const { locationProvider } = useMapProvider();
    const [locationStatus, setLocationStatus] = useState<"idle" | "detecting" | "granted" | "denied" | "unavailable" | "timeout">("idle");
    const [locationLoading, setLocationLoading] = useState(false);
    const [locationErrorMessage, setLocationErrorMessage] = useState<string | null>(null);
    const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);
    const [customerPickupGps, setCustomerPickupGps] = useState<{ lat: number; lng: number } | null>(null);
    const [customerLiveCoords, setCustomerLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
    const [pickupSuggestions, setPickupSuggestions] = useState<AutocompletePrediction[]>([]);
    const [destSuggestions, setDestSuggestions] = useState<AutocompletePrediction[]>([]);
    const [showPickupDropdown, setShowPickupDropdown] = useState(false);
    const [showDestDropdown, setShowDestDropdown] = useState(false);

    // Nearby Driver State
    const [nearbyDrivers, setNearbyDrivers] = useState<NearbyDriverResult[]>([]);
    const [selectedDriver, setSelectedDriver] = useState<NearbyDriverResult | null>(null);
    const [isFetchingDrivers, setIsFetchingDrivers] = useState(false);
    const [searchRadiusKm, setSearchRadiusKm] = useState(10);
    const [vehicleFilter, setVehicleFilter] = useState("ALL");
    const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
    const [userCoordinates, setUserCoordinates] = useState<{ lat: number; lng: number }>({
        lat: 6.3156,
        lng: -10.8074
    });

    // Step 3 Live Tracking state
    const [rideId, setRideId] = useState<string | null>(null);
    const [driver, setDriver] = useState<RideStatus | null>(null);
    const [driverLiveCoords, setDriverLiveCoords] = useState<{ lat: number; lng: number; speed?: number; heading?: number } | null>(null);
    const [destCoords, setDestCoords] = useState<{ lat: number; lng: number } | null>(null);
    const [liveEta, setLiveEta] = useState<string | null>(null);
    const [liveDistance, setLiveDistance] = useState<string | null>(null);
    const [shareModalOpen, setShareModalOpen] = useState(false);
    const [shareCopied, setShareCopied] = useState(false);
    const shareTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const stepRef = useRef<number>(step);
    const driverRef = useRef<RideStatus | null>(driver);
    useEffect(() => { stepRef.current = step; }, [step]);
    useEffect(() => { driverRef.current = driver; }, [driver]);

    const guestAlerts = useCustomerRideAlerts({
        rideId: step === 3 ? rideId : null,
        status: driver?.status ?? null,
        paymentAwaitingPassenger: (driver as any)?.paymentAwaitingPassenger ?? false,
        cancelledAfterStart: (driver as any)?.cancelledAfterStart ?? false,
        driverCoords:
            driverLiveCoords ??
            (driver?.driver?.currentLat && driver?.driver?.currentLng
                ? { lat: Number(driver.driver.currentLat), lng: Number(driver.driver.currentLng) }
                : null),
        originCoords:
            driver?.originLat && driver?.originLng
                ? { lat: Number(driver.originLat), lng: Number(driver.originLng) }
                : userCoordinates,
        destCoords:
            driver?.destLat && driver?.destLng
                ? { lat: Number(driver.destLat), lng: Number(driver.destLng) }
                : destCoords,
        driverName: driver?.driver?.user?.name || null,
        vehicleLabel: driver?.driver
            ? `${driver.driver.vehicleColor || ""} ${driver.driver.vehicleModel || driver.driver.vehicleType || "Vehicle"}`.trim()
            : null,
        licensePlate: driver?.driver?.licensePlate || null,
        pickupAddress: driver?.originAddress || trip.pickup || null,
        destAddress: driver?.destAddress || trip.destination || null,
    });
    const guestPickupAlertRef = useRef(guestAlerts.triggerPickupArrivalAlert);
    const guestDropoffAlertRef = useRef(guestAlerts.triggerDropoffArrivalAlert);
    useEffect(() => {
        guestPickupAlertRef.current = guestAlerts.triggerPickupArrivalAlert;
        guestDropoffAlertRef.current = guestAlerts.triggerDropoffArrivalAlert;
    }, [guestAlerts.triggerPickupArrivalAlert, guestAlerts.triggerDropoffArrivalAlert]);

    // Dynamic Fare Calculation
    const basePrices = {
        Car: { Regular: 4.75, Comfort: 7.50, VIP: 15.00 },
        Bike: { Regular: 1.50, Comfort: 2.00, VIP: 3.50 },
        Tricycle: { Regular: 2.00, Comfort: 3.00, VIP: 4.50 }
    };

    const currentType = (trip.vehicleType || "Car") as keyof typeof basePrices;
    const currentTier = (trip.category || "Regular") as "Regular" | "Comfort" | "VIP";
    const fareEstimate = basePrices[currentType]?.[currentTier] || 4.75;

    // 1. High-Accuracy Customer GPS Acquisition, Continuous Watch & Reverse Geocoding
    const guestGpsFilterRef = useRef<GpsFilter>(new GpsFilter({
        maxAccuracyMetres: 150,
        bootstrapMaxAccuracyMetres: 500,
    }));
    const lastReverseAccuracyRef = useRef<number>(99999);
    const manualPickupEditedRef = useRef<boolean>(false);

    const resolvePickupLabelFromCoords = useCallback(async (lat: number, lng: number, forceLabel = false) => {
        try {
            const label = await locationProvider.reverseGeocode(lat, lng);
            if (!label || /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(label.trim())) return;
            setTrip((prev) => {
                if (stepRef.current === 3) return prev;
                const isAutoLabel = forceLabel ||
                    !manualPickupEditedRef.current ||
                    !prev.pickup ||
                    prev.pickup.includes("Current Location") ||
                    prev.pickup.includes("Detecting") ||
                    prev.pickup === "Old Road, Sinkor";
                if (isAutoLabel) {
                    return { ...prev, pickup: label };
                }
                return prev;
            });
        } catch {}
    }, [locationProvider]);

    const requestCurrentLocation = useCallback((isAuto = false) => {
        if (typeof window === "undefined" || !("geolocation" in navigator)) {
            setLocationStatus("unavailable");
            setLocationErrorMessage("Geolocation is not supported by your device or browser.");
            return;
        }

        if (!isAuto) {
            manualPickupEditedRef.current = false;
            setLocationStatus("detecting");
        }
        setLocationLoading(true);
        setLocationErrorMessage(null);

        const handleSuccess = (pos: GeolocationPosition) => {
            const coords = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude
            };
            const acc = Math.round(pos.coords.accuracy || 0);
            setLocationAccuracy(acc || null);
            setCustomerLiveCoords(coords);
            lastReverseAccuracyRef.current = pos.coords.accuracy || 99999;

            // Do not overwrite active ride pickup coordinates/address after refresh restoration
            if (isAuto && stepRef.current === 3) {
                setCustomerPickupGps(coords);
                setLocationStatus("granted");
                setLocationLoading(false);
                setLocationErrorMessage(null);
                return;
            }
            setUserCoordinates(coords);
            setCustomerPickupGps(coords);
            setLocationStatus("granted");
            setLocationLoading(false);
            setLocationErrorMessage(null);

            setTrip((prev) => {
                const isDefaultOrPlaceholder = !prev.pickup ||
                    prev.pickup === "Old Road, Sinkor" ||
                    prev.pickup.includes("Detecting") ||
                    !manualPickupEditedRef.current ||
                    isAuto;
                if (isDefaultOrPlaceholder) {
                    return { ...prev, pickup: "Current Location (GPS Locked)" };
                }
                return prev;
            });

            resolvePickupLabelFromCoords(coords.lat, coords.lng, !isAuto);
        };

        const finalizeLocationError = (err: GeolocationPositionError) => {
            if (err.code === err.PERMISSION_DENIED) {
                setLocationStatus("denied");
                setLocationErrorMessage("Location permission blocked. Please allow location access or type your pickup address.");
            } else if (err.code === err.POSITION_UNAVAILABLE) {
                setLocationStatus("unavailable");
                setLocationErrorMessage("GPS signal unavailable. Ensure location services are enabled on your device.");
            } else if (err.code === err.TIMEOUT) {
                setLocationStatus("timeout");
                setLocationErrorMessage("GPS request timed out. Enter pickup address or tap Locate Me.");
            } else {
                setLocationStatus("unavailable");
                setLocationErrorMessage("Could not detect GPS location.");
            }
        };

        const handleError = (err: GeolocationPositionError) => {
            if (err.code === err.TIMEOUT) {
                navigator.geolocation.getCurrentPosition(
                    handleSuccess,
                    (secondErr) => {
                        setLocationLoading(false);
                        finalizeLocationError(secondErr);
                    },
                    { enableHighAccuracy: false, timeout: 9000, maximumAge: 15000 }
                );
                return;
            }
            setLocationLoading(false);
            finalizeLocationError(err);
        };

        navigator.geolocation.getCurrentPosition(
            handleSuccess,
            handleError,
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    }, [resolvePickupLabelFromCoords]);

    useEffect(() => {
        requestCurrentLocation(true);
    }, [requestCurrentLocation]);

    // Continuous WhatsApp-style GPS watch for customer device & accuracy refinement
    useEffect(() => {
        if (typeof window === "undefined" || !("geolocation" in navigator)) return;
        const activeStatus = driver?.status;
        if (activeStatus === "COMPLETED" || activeStatus === "CANCELLED") return;

        guestGpsFilterRef.current.reset();
        const watchId = navigator.geolocation.watchPosition(
            (pos) => {
                const filtered = guestGpsFilterRef.current.process(pos);
                if (!filtered) return;
                const coords = { lat: filtered.lat, lng: filtered.lng };
                setCustomerLiveCoords(coords);
                setLocationAccuracy(Math.round(filtered.accuracy));
                setLocationStatus("granted");

                if (stepRef.current !== 3 && !manualPickupEditedRef.current) {
                    setUserCoordinates(coords);
                    setCustomerPickupGps(coords);
                    if (filtered.accuracy < lastReverseAccuracyRef.current * 0.6) {
                        lastReverseAccuracyRef.current = filtered.accuracy;
                        resolvePickupLabelFromCoords(coords.lat, coords.lng, false);
                    }
                }
            },
            () => {},
            { enableHighAccuracy: true, timeout: 12000, maximumAge: 2000 }
        );

        return () => navigator.geolocation.clearWatch(watchId);
    }, [driver?.status, resolvePickupLabelFromCoords]);

    // Hybrid OSM + Google Autocomplete for Pickup & Destination
    useEffect(() => {
        if (!showPickupDropdown) return;
        const q = trip.pickup.trim();
        if (q.length < 2 || q.toLowerCase().includes("current location") || q.toLowerCase().includes("detecting")) {
            setPickupSuggestions([]);
            return;
        }
        const timer = setTimeout(async () => {
            try {
                const results = await locationProvider.autocomplete(q);
                setPickupSuggestions(results);
            } catch {
                setPickupSuggestions([]);
            }
        }, 220);
        return () => clearTimeout(timer);
    }, [trip.pickup, showPickupDropdown, locationProvider]);

    useEffect(() => {
        if (!showDestDropdown) return;
        const q = trip.destination.trim();
        if (q.length < 2) {
            setDestSuggestions([]);
            return;
        }
        const timer = setTimeout(async () => {
            try {
                const results = await locationProvider.autocomplete(q);
                setDestSuggestions(results);
            } catch {
                setDestSuggestions([]);
            }
        }, 220);
        return () => clearTimeout(timer);
    }, [trip.destination, showDestDropdown, locationProvider]);

    // 1b. On mount: restore an active guest ride from localStorage so refresh keeps tracking screen
    useEffect(() => {
        if (typeof window === "undefined") return;
        let storedRideId: string | null = null;
        try { storedRideId = localStorage.getItem("guest_active_ride_id"); } catch {}
        if (!storedRideId || rideId) return; // already in state

        setIsRestoringRide(true);

        const applyRestoredRide = (data: RideStatus) => {
            setRideId(data.id || storedRideId);
            setDriver(data);
            setStep(3);
            setTrip(prev => ({
                ...prev,
                pickup: data.originAddress || prev.pickup,
                destination: data.destAddress || prev.destination,
                category: data.rideCategory || prev.category,
                vehicleType: data.vehicleType || prev.vehicleType,
                payment: normalizePaymentMethod(data.paymentMethod || prev.payment),
                name: data.passengerName || prev.name,
            }));
            if (data.originLat && data.originLng) {
                setUserCoordinates({ lat: Number(data.originLat), lng: Number(data.originLng) });
            }
            if (data.destLat && data.destLng) {
                setDestCoords({ lat: Number(data.destLat), lng: Number(data.destLng) });
            }
            if (data.driver?.currentLat && data.driver?.currentLng) {
                setDriverLiveCoords({
                    lat: Number(data.driver.currentLat),
                    lng: Number(data.driver.currentLng),
                    speed: data.driver.speed,
                    heading: data.driver.heading,
                });
            }
        };

        fetch(`/api/rides/${storedRideId}/public?_t=${Date.now()}`, {
            cache: "no-store",
            headers: { "Cache-Control": "no-cache" }
        })
            .then(async res => {
                if (res.status === 404) {
                    try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                    return;
                }
                if (!res.ok) {
                    // Keep storedRideId and enter step 3 so polling recovers after transient server error
                    setRideId(storedRideId);
                    setStep(3);
                    return;
                }
                const data = await res.json();
                if (data && data.id && !["CANCELLED", "COMPLETED"].includes(data.status || "")) {
                    applyRestoredRide(data);
                } else {
                    try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                }
            })
            .catch(() => {
                // Transient network error on reload — preserve rideId and let step 3 polling recover
                if (storedRideId) {
                    setRideId(storedRideId);
                    setStep(3);
                }
            })
            .finally(() => {
                setIsRestoringRide(false);
            });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const [manualRefreshTick, setManualRefreshTick] = useState(0);

    // 2. Fetch Nearby Drivers
    const fetchNearbyDrivers = useCallback(async () => {
        setIsFetchingDrivers(true);
        try {
            const params = new URLSearchParams({
                lat: userCoordinates.lat.toString(),
                lng: userCoordinates.lng.toString(),
                radius: searchRadiusKm.toString(),
                ...(vehicleFilter !== "ALL" ? { vehicleType: vehicleFilter } : {})
            });
            const res = await fetch(`/api/drivers/nearby?${params.toString()}`);
            if (res && res.ok) {
                const data = await res.json();
                if (data.drivers && Array.isArray(data.drivers)) {
                    setNearbyDrivers(data.drivers);
                    setLastRefreshed(new Date());
                }
            }
        } catch {
        } finally {
            setIsFetchingDrivers(false);
        }
    }, [userCoordinates, searchRadiusKm, vehicleFilter]);

    useEffect(() => {
        if (step !== 2) return;
        fetchNearbyDrivers();
        const interval = setInterval(fetchNearbyDrivers, 15000);
        return () => clearInterval(interval);
    }, [fetchNearbyDrivers, manualRefreshTick, step]);

    useEffect(() => {
        const urlName = searchParams.get("name");
        const urlPickup = searchParams.get("pickup") || searchParams.get("origin");
        const urlDest = searchParams.get("destination");
        const urlCategory = searchParams.get("category") || searchParams.get("tier");

        if (urlName && !trip.name) setTrip(prev => ({ ...prev, name: urlName }));
        if (urlPickup && !trip.pickup) setTrip(prev => ({ ...prev, pickup: urlPickup }));
        if (urlDest && !trip.destination) setTrip(prev => ({ ...prev, destination: urlDest }));
        if (urlCategory && trip.category === "Regular") setTrip(prev => ({ ...prev, category: urlCategory }));
    }, [searchParams]);

    // Live Stream for active ride in step 3 (SSE + 3-second polling fallback)
    useEffect(() => {
        if (step !== 3 || !rideId) return;

        // SSE listener
        let eventSource: EventSource | null = null;
        try {
            eventSource = new EventSource("/api/rides/stream");
            eventSource.onmessage = (event) => {
                try {
                    const parsed = JSON.parse(event.data);
                    const { type, data } = parsed;

                    if (type === "LOCATION_UPDATED" && data) {
                        const currentDriver = driverRef.current;
                        if (
                            parsed.rideId === rideId ||
                            data.activeRideId === rideId ||
                            currentDriver?.driver?.id === data.driverId ||
                            currentDriver?.driverId === data.driverId
                        ) {
                            setDriverLiveCoords({
                                lat: Number(data.lat),
                                lng: Number(data.lng),
                                speed: data.speed,
                                heading: data.heading
                            });
                        }
                    }

                    if (type === "DESTINATION_CHANGED" || type === "ROUTE_UPDATED") {
                        if (data && (data.rideId === rideId || parsed.rideId === rideId)) {
                            if (data.ride) {
                                setDriver(data.ride);
                            }
                            if (data.newDestAddress) {
                                setTrip(prev => ({ ...prev, destination: data.newDestAddress }));
                            }
                            if (data.newDestLat && data.newDestLng) {
                                setDestCoords({ lat: Number(data.newDestLat), lng: Number(data.newDestLng) });
                            }
                        }
                    }

                    if (type === "PAYMENT_REQUESTED" && data && (data.rideId === rideId || parsed.rideId === rideId)) {
                        if (data.cancellationType !== "AFTER_START") {
                            guestDropoffAlertRef.current?.(data.rideId || parsed.rideId || rideId);
                        }
                        setDriver((prev) => prev ? { ...prev, paymentAwaitingPassenger: true, fare: data.fare || prev.fare } as RideStatus : prev);
                    }

                    if (["RIDE_ACCEPTED", "DRIVER_ARRIVED", "RIDE_UPDATED", "DRIVER_ASSIGNED", "RIDE_STARTED", "RIDE_CANCELLED", "RIDE_COMPLETED"].includes(type)) {
                        if (data && (data.id === rideId || parsed.rideId === rideId)) {
                            if (type === "DRIVER_ARRIVED" || data.status === "ARRIVED") {
                                guestPickupAlertRef.current?.(data.id || parsed.rideId || rideId);
                            } else if ((type === "RIDE_COMPLETED" || data.status === "COMPLETED") && !data.cancelledAfterStart) {
                                guestDropoffAlertRef.current?.(data.id || parsed.rideId || rideId);
                            }
                            setDriver(data);
                            if (data.originAddress || data.destAddress) {
                                setTrip(prev => ({
                                    ...prev,
                                    pickup: data.originAddress || prev.pickup,
                                    destination: data.destAddress || prev.destination,
                                }));
                            }
                            // Clear localStorage if ride is finished
                            if (data.status === "CANCELLED" || data.status === "COMPLETED") {
                                try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                            }
                            // Update live coords from driver location if present
                            if (data.driver?.currentLat && data.driver?.currentLng) {
                                setDriverLiveCoords({
                                    lat: Number(data.driver.currentLat),
                                    lng: Number(data.driver.currentLng),
                                    speed: data.driver.speed,
                                    heading: data.driver.heading
                                });
                            }
                        }
                    }
                } catch {}
            };
        } catch {}

        // 3-second polling fallback — hits the public endpoint (no auth required)
        const syncRideStatus = async () => {
            if (!rideId) return;
            try {
                const res = await fetch(`/api/rides/${rideId}/public?_t=${Date.now()}`, {
                    cache: "no-store",
                    headers: { "Cache-Control": "no-cache" }
                });
                if (res.status === 404) {
                    try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                    return;
                }
                if (res.ok) {
                    const data = await res.json();
                    setDriver((prev: RideStatus | null) => {
                        if (
                            !prev ||
                            prev.status !== data.status ||
                            prev.fare !== data.fare ||
                            prev.destAddress !== data.destAddress ||
                            prev.driver?.id !== data.driver?.id ||
                            (prev as any).paymentAwaitingPassenger !== data.paymentAwaitingPassenger ||
                            (data.stops?.length ?? 0) !== (prev.stops?.length ?? 0)
                        ) {
                            return { ...prev, ...data };
                        }
                        return prev;
                    });
                    if (data.originAddress || data.destAddress) {
                        setTrip(prev => ({
                            ...prev,
                            pickup: data.originAddress || prev.pickup,
                            destination: data.destAddress || prev.destination,
                        }));
                    }
                    if (data.originLat && data.originLng) {
                        setUserCoordinates({ lat: Number(data.originLat), lng: Number(data.originLng) });
                    }
                    if (data.destLat && data.destLng) {
                        setDestCoords({ lat: Number(data.destLat), lng: Number(data.destLng) });
                    }
                    // Clear persistence when ride is finished so next session starts fresh
                    if (data.status === "CANCELLED" || data.status === "COMPLETED") {
                        try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                    }
                    if (data.driver?.currentLat && data.driver?.currentLng) {
                        setDriverLiveCoords({
                            lat: Number(data.driver.currentLat),
                            lng: Number(data.driver.currentLng),
                            speed: data.driver.speed,
                            heading: data.driver.heading
                        });
                    }
                }
            } catch {}
        };

        syncRideStatus();
        const pollInterval = setInterval(syncRideStatus, 3000);

        // Fast 2-second live GPS poll for smooth WhatsApp-style driver movement on Vercel
        const pollLiveDriver = async () => {
            if (!rideId) return;
            try {
                const res = await fetch(`/api/driver/live?rideId=${rideId}&_t=${Date.now()}`, { cache: "no-store" });
                if (!res.ok) return;
                const payload = await res.json();
                if (payload?.driver?.lat && payload?.driver?.lng) {
                    setDriverLiveCoords({
                        lat: Number(payload.driver.lat),
                        lng: Number(payload.driver.lng),
                        speed: Number(payload.driver.speed ?? 0),
                        heading: Number(payload.driver.heading ?? 0),
                    });
                }
            } catch {}
        };
        pollLiveDriver();
        const liveGpsInterval = setInterval(pollLiveDriver, 2000);

        return () => {
            if (eventSource) eventSource.close();
            clearInterval(pollInterval);
            clearInterval(liveGpsInterval);
        };
    }, [step, rideId]);

    // Compute live ETA & Distance to active target (pickup before start, destination when IN_PROGRESS)
    useEffect(() => {
        if (step !== 3 || !driverLiveCoords) {
            setLiveEta(null);
            setLiveDistance(null);
            return;
        }
        const inProgress = driver?.status === "IN_PROGRESS";
        const targetLat = inProgress
            ? (Number(driver?.destLat) || destCoords?.lat)
            : (Number(driver?.originLat) || userCoordinates.lat);
        const targetLng = inProgress
            ? (Number(driver?.destLng) || destCoords?.lng)
            : (Number(driver?.originLng) || userCoordinates.lng);

        if (!targetLat || !targetLng) return;
        const km = haversineDistanceKm([driverLiveCoords.lat, driverLiveCoords.lng], [targetLat, targetLng]);
        const mins = Math.max(1, Math.round((km / 28) * 60));
        setLiveDistance(km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);
        setLiveEta(`${mins} min`);
    }, [step, driverLiveCoords, driver?.status, driver?.originLat, driver?.originLng, driver?.destLat, driver?.destLng, destCoords, userCoordinates.lat, userCoordinates.lng]);

    const handleContinue = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const res = await fetch("/api/auth/guest-login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ phone, name: trip.name })
            });
            const data = await res.json();
            if (res.ok) {
                setSession(data.sessionId);
                setStep(2);
            } else {
                alert(data.error || "Failed to start booking session");
            }
        } catch (e) {
            setSession("GUEST-DEMO-SESSION");
            setStep(2);
        } finally {
            setLoading(false);
        }
    };

    const handleRequestRide = async (e: React.FormEvent) => {
        e.preventDefault();
        setAttemptedStep3Submit(true);

        if (!isStep3Complete) return;

        setLoading(true);
        try {
            let originLat = userCoordinates.lat;
            let originLng = userCoordinates.lng;

            if (customerPickupGps) {
                originLat = customerPickupGps.lat;
                originLng = customerPickupGps.lng;
            } else if (
                !trip.pickup.toLowerCase().includes("current") &&
                !trip.pickup.toLowerCase().includes("location") &&
                !trip.pickup.toLowerCase().includes("gps")
            ) {
                const geocodedPickup = await locationProvider.geocode(trip.pickup);
                if (geocodedPickup) {
                    originLat = geocodedPickup.lat;
                    originLng = geocodedPickup.lng;
                    setCustomerPickupGps(geocodedPickup);
                }
            }

            const resolvedDest = destCoords || (await locationProvider.geocode(trip.destination)) || { lat: 6.3000, lng: -10.7900 };
            setDestCoords(resolvedDest);

            const res = await fetch("/api/rides/guest", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    sessionId: session || undefined,
                    phone: phone || undefined,
                    pickup: trip.pickup,
                    destination: trip.destination,
                    rideCategory: trip.category,
                    vehicleType: trip.vehicleType,
                    payment: trip.payment,
                    guestName: trip.name || "Guest Customer",
                    driverId: selectedDriver ? selectedDriver.id : undefined,
                    fare: fareEstimate,
                    originLat: Number(originLat),
                    originLng: Number(originLng),
                    destLat: Number(resolvedDest.lat),
                    destLng: Number(resolvedDest.lng)
                })
            });

            if (res.ok) {
                const ride = await res.json();
                setRequestError(null);
                if (ride.sessionId) {
                    setSession(ride.sessionId);
                }
                setRideId(ride.id);
                setDriver(ride);
                try { if (ride.id) localStorage.setItem("guest_active_ride_id", ride.id); } catch {}
                try {
                    const ch = new BroadcastChannel("africab_dispatch");
                    ch.postMessage({ type: "RIDE_REQUESTED", rideId: ride.id, driverId: ride.driverId });
                    ch.close();
                } catch {}
                setStep(3);
            } else {
                const errData = await res.json().catch(() => ({}));
                setRequestError(errData.details || errData.error || "Unable to submit ride request. Please verify details and try again.");
            }
        } catch (err: any) {
            setRequestError(err?.message || "Network error submitting ride request. Please check your connection and try again.");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-white text-slate-900 flex flex-col font-sans selection:bg-slate-900 selection:text-white">
            {/* Top Navigation Bar */}
            <header className="border-b border-slate-100 bg-white/95 backdrop-blur-md sticky top-0 z-50 shadow-sm">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between">
                    <Link href="/" className="flex items-center gap-3 group">
                        <div className="relative w-11 h-11 flex items-center justify-center rounded-2xl bg-amber-400 p-1 shadow-sm group-hover:scale-105 transition-transform overflow-hidden">
                            <Image
                                src="/africab-logo.png"
                                alt="AfriCab Logo"
                                width={44}
                                height={44}
                                className="w-full h-full object-contain"
                                priority
                            />
                        </div>
                        <div>
                            <span className="font-black text-lg text-slate-950 tracking-tight flex items-center gap-1.5">
                                AfriCab <span className="text-[10px] uppercase font-bold tracking-widest text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">Live</span>
                            </span>
                            <p className="text-[10px] text-slate-500 font-medium">Anytime, anywhere</p>
                        </div>
                    </Link>

                    {/* Step indicator */}
                    <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1.5 bg-slate-50 px-3.5 py-1.5 rounded-full border border-slate-200 shadow-sm">
                            <span className={cn("w-2 h-2 rounded-full", step >= 1 ? "bg-amber-500" : "bg-slate-300")} />
                            <span className={cn("w-2 h-2 rounded-full", step >= 2 ? "bg-amber-500" : "bg-slate-300")} />
                            <span className={cn("w-2 h-2 rounded-full", step >= 3 ? "bg-emerald-500 animate-pulse" : "bg-slate-300")} />
                            <span className="text-xs font-black text-slate-700 ml-1.5">
                                {step === 1 ? "Step 1: Profile" : step === 2 ? "Step 2: Driver & Route" : "Step 3: Live Dispatch"}
                            </span>
                        </div>
                    </div>
                </div>
            </header>

            {/* Main Content Area */}
            <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 lg:p-8">
                {isRestoringRide && step !== 3 && (
                    <div className="max-w-md mx-auto my-12 bg-white border border-slate-200 rounded-3xl p-8 shadow-xl text-center space-y-3">
                        <Loader2 className="animate-spin text-amber-500 mx-auto" size={28} />
                        <p className="text-sm font-black text-slate-900">Restoring Your Active Ride…</p>
                        <p className="text-xs text-slate-500">Syncing live dispatch status</p>
                    </div>
                )}

                {/* Step 1: Customer Profile Initiation */}
                {!isRestoringRide && step === 1 && (
                    <div className="max-w-md mx-auto my-12 bg-white border border-slate-200 rounded-3xl p-8 shadow-xl space-y-6">
                        <div className="text-center space-y-2">
                            <div className="w-14 h-14 bg-amber-100 text-slate-950 rounded-2xl flex items-center justify-center mx-auto shadow-sm">
                                <Phone size={24} />
                            </div>
                            <h1 className="text-2xl sm:text-3xl font-black text-slate-950 tracking-tight">Book Your Ride</h1>
                            <p className="text-xs text-slate-500 font-medium">
                                Enter your details to view &amp; select verified nearby drivers in Monrovia.
                            </p>
                        </div>

                        <form onSubmit={handleContinue} className="space-y-4">
                            <div className="space-y-1.5">
                                <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">Full Name</label>
                                <input
                                    type="text"
                                    placeholder="e.g. Sam Kollie"
                                    value={trip.name}
                                    onChange={(e) => setTrip({ ...trip, name: e.target.value })}
                                    className="w-full bg-slate-50 border border-slate-200 focus:border-slate-900 rounded-2xl px-4 py-3.5 text-sm font-bold text-slate-900 outline-none transition-colors placeholder:text-slate-400"
                                    required
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">Mobile Phone (MTN / Orange)</label>
                                <input
                                    type="tel"
                                    placeholder="e.g. 0777123456"
                                    value={phone}
                                    onChange={(e) => setPhone(e.target.value)}
                                    className="w-full bg-slate-50 border border-slate-200 focus:border-slate-900 rounded-2xl px-4 py-3.5 text-sm font-bold text-slate-900 outline-none transition-colors placeholder:text-slate-400"
                                    required
                                />
                            </div>

                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full py-4 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-2xl font-black text-sm uppercase tracking-wider shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98 disabled:opacity-50"
                            >
                                {loading ? <Loader2 className="animate-spin" size={18} /> : <>View Nearby Drivers <ArrowRight size={18} /></>}
                            </button>
                        </form>
                    </div>
                )}

                {/* Step 2: Advanced Customer Route & Driver Selection Interface */}
                {!isRestoringRide && step === 2 && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                        {/* Left Column: Plan Your Journey */}
                        <div className="lg:col-span-6 space-y-6">
                            <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
                                <div>
                                    <div className="flex items-center justify-between">
                                        <h2 className="text-2xl font-black text-slate-950 tracking-tight">Plan Your Journey</h2>
                                        {selectedDriver && (
                                            <span className="px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[10px] font-black flex items-center gap-1">
                                                <UserCheck size={12} /> Driver Picked
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">Select your pickup, destination, and vehicle preference.</p>
                                </div>

                                {/* Selected Driver Notification Banner */}
                                {selectedDriver && (
                                    <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 overflow-hidden shadow-sm">
                                        <div className="px-4 py-2 text-[10px] font-black uppercase tracking-wider flex items-center justify-between border-b border-emerald-200/60 bg-emerald-100/50 text-emerald-800">
                                            <span>
                                                ✓ Selected Driver — {inferVehicleCategory(selectedDriver.vehicleModel)} Class
                                            </span>
                                            <span className="font-mono">
                                                {selectedDriver.vehicleType === "Bike" ? "🏍 Motorbike" : selectedDriver.vehicleType === "Tricycle" ? "🛺 Keke" : "🚗 Sedan"}
                                            </span>
                                        </div>

                                        <div className="p-4 flex items-center justify-between gap-3">
                                            <div className="flex items-center gap-3">
                                                <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 p-1.5 flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
                                                    <Image
                                                        src="/africab-logo.png"
                                                        alt="AfriCab Driver"
                                                        width={40}
                                                        height={40}
                                                        className="w-full h-full object-contain"
                                                    />
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <p className="text-sm font-black text-slate-950 truncate">{selectedDriver.name}</p>
                                                        <span className="text-[9px] font-mono text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded font-bold">
                                                            {selectedDriver.driverNumber}
                                                        </span>
                                                    </div>
                                                    <p className="text-[11px] text-slate-600 mt-0.5 truncate font-bold">
                                                        {selectedDriver.vehicleColor} {selectedDriver.vehicleModel || selectedDriver.vehicleType}
                                                    </p>
                                                    <div className="flex items-center gap-2 mt-1 text-[10px]">
                                                        <span className="font-mono text-slate-500 font-bold">🪪 {selectedDriver.licensePlate || "Verified"}</span>
                                                        <span className="text-slate-300">•</span>
                                                        <span className="text-emerald-700 font-black">{selectedDriver.formattedDistance}</span>
                                                        <span className="text-slate-300">•</span>
                                                        <span className="text-slate-500 font-bold">ETA {selectedDriver.formattedEta}</span>
                                                    </div>
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedDriver(null)}
                                                className="text-[10px] uppercase font-bold text-slate-600 hover:text-slate-950 border border-slate-200 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 transition-all shrink-0"
                                            >
                                                Auto-Match
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Location Permission / GPS Error Banner */}
                                {locationErrorMessage && (
                                    <div className="flex items-center justify-between gap-2 p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl text-xs font-semibold animate-fadeIn">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <AlertCircle size={15} className="text-amber-600 shrink-0" />
                                            <span className="truncate">{locationErrorMessage}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => requestCurrentLocation(false)}
                                            className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg text-[10px] uppercase shrink-0 transition-all cursor-pointer"
                                        >
                                            Retry GPS
                                        </button>
                                    </div>
                                )}

                                <form onSubmit={handleRequestRide} className="space-y-5">
                                    {/* Pickup Location */}
                                    <div className="space-y-1.5 relative">
                                        <div className="flex items-center justify-between">
                                            <label className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                                                <MapPin size={13} className={customerPickupGps ? "text-emerald-600" : "text-slate-600"} /> Pickup Location
                                            </label>
                                            <button
                                                type="button"
                                                onClick={() => requestCurrentLocation(false)}
                                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shadow-xs flex items-center gap-1 transition-all cursor-pointer ${
                                                    customerPickupGps 
                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-300" 
                                                        : "bg-white text-slate-700 hover:text-slate-900 border-slate-200"
                                                }`}
                                                title="Detect current device GPS location"
                                            >
                                                <LocateFixed size={11} className={locationLoading ? "animate-spin text-amber-500" : customerPickupGps ? "text-emerald-600" : "text-slate-500"} />
                                                <span>{customerPickupGps ? (locationAccuracy ? `±${locationAccuracy}m` : "GPS Set") : "Locate Me"}</span>
                                            </button>
                                        </div>
                                        <input
                                            type="text"
                                            placeholder="Enter pickup location or tap Locate Me"
                                            value={trip.pickup}
                                            onFocus={() => setShowPickupDropdown(true)}
                                            onBlur={() => setTimeout(() => setShowPickupDropdown(false), 180)}
                                            onChange={(e) => {
                                                manualPickupEditedRef.current = true;
                                                setTrip({ ...trip, pickup: e.target.value });
                                                setShowPickupDropdown(true);
                                                if (!e.target.value.toLowerCase().includes("current") && !e.target.value.toLowerCase().includes("location")) {
                                                    setCustomerPickupGps(null);
                                                }
                                            }}
                                            className={cn(
                                                "w-full bg-slate-50 border rounded-2xl px-4 py-3.5 text-sm font-bold text-slate-900 outline-none transition-all placeholder:text-slate-400",
                                                attemptedStep3Submit && !trip.pickup.trim() ? "border-red-500 bg-red-50" : "border-slate-200 focus:border-slate-900"
                                            )}
                                        />
                                        {showPickupDropdown && pickupSuggestions.length > 0 && (
                                            <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-52 overflow-y-auto">
                                                {pickupSuggestions.map((s) => (
                                                    <button
                                                        key={s.placeId}
                                                        type="button"
                                                        onMouseDown={async (e) => {
                                                            e.preventDefault();
                                                            manualPickupEditedRef.current = true;
                                                            setTrip((prev) => ({ ...prev, pickup: s.description }));
                                                            setShowPickupDropdown(false);
                                                            if (s.lat !== undefined && s.lng !== undefined) {
                                                                const c = { lat: s.lat, lng: s.lng };
                                                                setCustomerPickupGps(c);
                                                                setUserCoordinates(c);
                                                            } else {
                                                                const c = await locationProvider.geocode(s.description);
                                                                if (c) {
                                                                    setCustomerPickupGps(c);
                                                                    setUserCoordinates(c);
                                                                }
                                                            }
                                                        }}
                                                        className="w-full px-3 py-2 text-left hover:bg-slate-50 border-b border-slate-100 last:border-b-0 flex items-center justify-between gap-2 text-xs"
                                                    >
                                                        <span className="font-semibold text-slate-800 truncate">{s.description}</span>
                                                        {s.source && (
                                                            <span className="shrink-0 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">{s.source}</span>
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {/* Dropoff Destination */}
                                    <div className="space-y-1.5 relative">
                                        <label className="text-[11px] font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                                            <Navigation size={13} className="text-red-600 transform rotate-45" /> Dropoff Destination
                                        </label>
                                        <input
                                            type="text"
                                            placeholder="e.g. Air Field / James Spriggs Payne"
                                            value={trip.destination}
                                            onFocus={() => setShowDestDropdown(true)}
                                            onBlur={() => setTimeout(() => setShowDestDropdown(false), 180)}
                                            onChange={(e) => {
                                                setTrip({ ...trip, destination: e.target.value });
                                                setDestCoords(null);
                                                setShowDestDropdown(true);
                                            }}
                                            className={cn(
                                                "w-full bg-slate-50 border rounded-2xl px-4 py-3.5 text-sm font-bold text-slate-900 outline-none transition-all placeholder:text-slate-400",
                                                attemptedStep3Submit && !trip.destination.trim() ? "border-red-500 bg-red-50" : "border-slate-200 focus:border-slate-900"
                                            )}
                                        />
                                        {showDestDropdown && destSuggestions.length > 0 && (
                                            <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-52 overflow-y-auto">
                                                {destSuggestions.map((s) => (
                                                    <button
                                                        key={s.placeId}
                                                        type="button"
                                                        onMouseDown={async (e) => {
                                                            e.preventDefault();
                                                            setTrip((prev) => ({ ...prev, destination: s.description }));
                                                            setShowDestDropdown(false);
                                                            if (s.lat !== undefined && s.lng !== undefined) {
                                                                setDestCoords({ lat: s.lat, lng: s.lng });
                                                            } else {
                                                                const c = await locationProvider.geocode(s.description);
                                                                if (c) setDestCoords(c);
                                                            }
                                                        }}
                                                        className="w-full px-3 py-2 text-left hover:bg-slate-50 border-b border-slate-100 last:border-b-0 flex items-center justify-between gap-2 text-xs"
                                                    >
                                                        <span className="font-semibold text-slate-800 truncate">{s.description}</span>
                                                        {s.source && (
                                                            <span className="shrink-0 text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">{s.source}</span>
                                                        )}
                                                    </button>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    {/* Vehicle Type Selector */}
                                    <div className="space-y-2.5">
                                        <label className="text-[11px] font-black text-slate-500 uppercase tracking-wider block">
                                            Select Vehicle Type
                                        </label>
                                        <div className={cn("grid gap-2.5", selectedDriver ? "grid-cols-1" : "grid-cols-3")}>
                                            {[
                                                { type: "Car", emoji: "🚗", defaultLabel: "Sedan Car", defaultDesc: "Reg / Comfort / VIP" },
                                                { type: "Bike", emoji: "🏍", defaultLabel: "Motorbike", defaultDesc: "Fast & Agile" },
                                                { type: "Tricycle", emoji: "🛺", defaultLabel: "Keke (Tri)", defaultDesc: "Short Trip" }
                                            ]
                                                .filter(v => !selectedDriver || normalizeVehicleType(selectedDriver.vehicleType, selectedDriver.vehicleModel) === v.type)
                                                .map((v) => {
                                                    const isDriverVehicleType = selectedDriver && normalizeVehicleType(selectedDriver.vehicleType, selectedDriver.vehicleModel) === v.type;
                                                    const displayLabel = isDriverVehicleType
                                                        ? (selectedDriver.vehicleModel || v.defaultLabel)
                                                        : v.defaultLabel;
                                                    const displayDesc = isDriverVehicleType
                                                        ? `${selectedDriver.vehicleColor || "Verified"} • ${inferVehicleCategory(selectedDriver.vehicleModel)} Class`
                                                        : v.defaultDesc;

                                                    return (
                                                        <button
                                                            key={v.type}
                                                            type="button"
                                                            onClick={() => setTrip({ ...trip, vehicleType: v.type })}
                                                            className={cn(
                                                                "p-3.5 rounded-2xl border font-black text-xs transition-all text-center relative cursor-pointer",
                                                                selectedDriver ? "flex items-center justify-between px-4 py-3" : "flex flex-col items-center gap-1",
                                                                trip.vehicleType === v.type
                                                                    ? "bg-slate-950 text-white border-slate-950 shadow-md"
                                                                    : "bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100"
                                                            )}
                                                        >
                                                            <span className="text-xl leading-none">{v.emoji}</span>
                                                            <span className="font-black leading-tight truncate max-w-full px-1">{displayLabel}</span>
                                                            <span className={cn("text-[10px] font-bold leading-tight truncate max-w-full px-0.5", trip.vehicleType === v.type ? "text-slate-300" : "text-slate-500")}>
                                                                {displayDesc}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                        </div>
                                    </div>

                                    {/* Ride Experience Category */}
                                    {trip.vehicleType === "Car" && (
                                        <div className="space-y-2.5">
                                            <label className="text-[11px] font-black text-slate-500 uppercase tracking-wider block">
                                                Comfort Category
                                            </label>
                                            <div className="grid grid-cols-3 gap-2.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setTrip({ ...trip, category: "Regular" })}
                                                    className={cn(
                                                        "p-3 rounded-2xl border font-black text-xs transition-all text-center cursor-pointer",
                                                        trip.category === "Regular" ? "bg-slate-950 text-white border-slate-950 shadow-sm" : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                                    )}
                                                >
                                                    Regular
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setTrip({ ...trip, category: "Comfort" })}
                                                    className={cn(
                                                        "p-3 rounded-2xl border font-black text-xs flex items-center justify-center gap-1 transition-all cursor-pointer",
                                                        trip.category === "Comfort" ? "bg-slate-950 text-white border-slate-950 shadow-sm" : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                                    )}
                                                >
                                                    Comfort <Snowflake size={12} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setTrip({ ...trip, category: "VIP" })}
                                                    className={cn(
                                                        "p-3 rounded-2xl border font-black text-xs flex items-center justify-center gap-1 transition-all cursor-pointer",
                                                        trip.category === "VIP" ? "bg-slate-950 text-white border-slate-950 shadow-sm" : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                                    )}
                                                >
                                                    VIP <Wifi size={12} />
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Payment Method */}
                                    <div className="space-y-2.5">
                                        <label className="text-[11px] font-black text-slate-500 uppercase tracking-wider block">Payment Option</label>
                                        <div className="grid grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                onClick={() => setTrip({ ...trip, payment: "MOMO" })}
                                                className={cn(
                                                    "py-3.5 px-3 rounded-2xl border font-black text-xs transition-all text-center cursor-pointer",
                                                    trip.payment === "MOMO" ? "bg-amber-400 text-slate-950 border-amber-400 shadow-sm" : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                                )}
                                            >
                                                📱 Mobile Money
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setTrip({ ...trip, payment: "CASH" })}
                                                className={cn(
                                                    "py-3.5 px-3 rounded-2xl border font-black text-xs transition-all text-center cursor-pointer",
                                                    trip.payment === "CASH" ? "bg-emerald-600 text-white border-emerald-600 shadow-sm" : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                                                )}
                                            >
                                                💵 Cash (USD/LRD)
                                            </button>
                                        </div>
                                    </div>

                                    {/* Fare Estimate Display */}
                                    <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                                        <div>
                                            <span className="text-[10px] uppercase font-black tracking-wider text-slate-500 block">Estimated Fare</span>
                                            <span className="text-xl font-black text-slate-950">{formatDual(fareEstimate)}</span>
                                        </div>
                                        <div className="text-right text-xs font-bold text-slate-500">
                                            <p className="text-emerald-700 font-black">Instant Dispatch</p>
                                            <p>Monrovia Express</p>
                                        </div>
                                    </div>

                                    {requestError && (
                                        <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold flex items-center gap-2">
                                            <AlertCircle size={15} className="shrink-0 text-red-600" />
                                            <span>{requestError}</span>
                                        </div>
                                    )}

                                    {/* Submit Booking Button */}
                                    <button
                                        type="submit"
                                        disabled={loading}
                                        className="w-full py-4.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-2xl font-black text-base uppercase tracking-wider shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-98 disabled:opacity-40"
                                    >
                                        {loading ? (
                                            <span className="flex items-center gap-2">
                                                <Loader2 className="animate-spin" size={20} /> Requesting AfriCab...
                                            </span>
                                        ) : selectedDriver ? (
                                            `Request Ride with ${selectedDriver.name?.split(" ")[0] || "Driver"}`
                                        ) : (
                                            "Request Nearest Verified Driver"
                                        )}
                                    </button>
                                </form>
                            </div>
                        </div>

                        {/* Right Column: Advanced Nearby Drivers Radar */}
                        <div className="lg:col-span-6 space-y-6">
                            <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-xl space-y-5">
                                {/* Header */}
                                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                                    <div className="flex items-center gap-3">
                                        <div className="relative w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 border border-emerald-200">
                                            <Compass size={20} />
                                            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-400 border-2 border-white animate-ping" />
                                            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className="text-lg font-black text-slate-950">Nearby Drivers</h3>
                                                <span className="px-2.5 py-0.5 bg-emerald-50 text-emerald-700 text-[10px] font-black rounded-full border border-emerald-200">
                                                    {nearbyDrivers.length} Available
                                                </span>
                                            </div>
                                            <p className="text-[10px] text-slate-500 font-medium">
                                                {lastRefreshed
                                                    ? `Updated ${Math.round((Date.now() - lastRefreshed.getTime()) / 1000)}s ago · Sorted by Proximity`
                                                    : "Live GPS Telemetry Active"}
                                            </p>
                                        </div>
                                    </div>

                                    {/* Search Radius Selector */}
                                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
                                        {[3, 5, 10, 15].map((r) => (
                                            <button
                                                key={r}
                                                type="button"
                                                onClick={() => setSearchRadiusKm(r)}
                                                className={cn(
                                                    "px-2.5 py-1 rounded-lg text-[10px] font-black transition-all cursor-pointer",
                                                    searchRadiusKm === r ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-950"
                                                )}
                                            >
                                                {r}km
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Vehicle Filter Tabs */}
                                <div className="grid grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-xl border border-slate-200">
                                    {[
                                        { key: "ALL", label: "All Fleet" },
                                        { key: "Car", label: "Cars 🚗" },
                                        { key: "Bike", label: "Bikes 🏍" },
                                        { key: "Tricycle", label: "Kekes 🛺" },
                                    ].map((vt) => (
                                        <button
                                            key={vt.key}
                                            type="button"
                                            onClick={() => setVehicleFilter(vt.key)}
                                            className={cn(
                                                "py-2 rounded-lg text-[10px] font-black uppercase transition-all text-center leading-tight cursor-pointer",
                                                vehicleFilter === vt.key ? "bg-white text-slate-950 shadow-sm font-black" : "text-slate-600 hover:text-slate-950"
                                            )}
                                        >
                                            {vt.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Driver Cards List */}
                                <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                                    {isFetchingDrivers && nearbyDrivers.length === 0 ? (
                                        <div className="py-16 text-center text-slate-400 space-y-4">
                                            <div className="relative w-14 h-14 mx-auto">
                                                <div className="absolute inset-0 rounded-full border-2 border-emerald-500/20 animate-ping" />
                                                <Compass size={24} className="absolute inset-0 m-auto text-emerald-600 animate-spin" />
                                            </div>
                                            <p className="text-xs font-bold text-slate-500">Scanning for active drivers around your location...</p>
                                        </div>
                                    ) : nearbyDrivers.length === 0 ? (
                                        <div className="py-12 text-center text-slate-500 space-y-3 bg-slate-50 rounded-2xl border border-slate-200 p-6">
                                            <Radio size={32} className="mx-auto text-slate-400 animate-pulse" />
                                            <p className="text-xs font-bold text-slate-700">No active drivers found within {searchRadiusKm}km</p>
                                            <p className="text-[11px] text-slate-500">Broaden your search radius to discover drivers further away.</p>
                                            <button
                                                type="button"
                                                onClick={() => setSearchRadiusKm(15)}
                                                className="text-xs text-amber-600 underline font-bold hover:text-amber-700"
                                            >
                                                Expand radius to 15km
                                            </button>
                                        </div>
                                    ) : (
                                        nearbyDrivers.map((driverItem, index) => {
                                            const isSelected = selectedDriver?.id === driverItem.id;
                                            const category = inferVehicleCategory(driverItem.vehicleModel);
                                            const isMoving = driverItem.speed != null && driverItem.speed > 5;

                                            return (
                                                <div
                                                    key={driverItem.id || index}
                                                    onClick={() => {
                                                        if (isSelected) {
                                                            setSelectedDriver(null);
                                                        } else {
                                                            setSelectedDriver(driverItem);
                                                            const autoVehicleType = normalizeVehicleType(driverItem.vehicleType, driverItem.vehicleModel);
                                                            const autoCategory = inferVehicleCategory(driverItem.vehicleModel);
                                                            setTrip(prev => ({
                                                                ...prev,
                                                                vehicleType: autoVehicleType,
                                                                category: autoCategory
                                                            }));
                                                        }
                                                    }}
                                                    className={cn(
                                                        "rounded-2xl border transition-all duration-200 cursor-pointer overflow-hidden group bg-slate-50",
                                                        isSelected
                                                            ? "bg-emerald-50/70 border-emerald-500 ring-2 ring-emerald-500/20 shadow-md"
                                                            : "border-slate-200 hover:border-slate-300 hover:bg-slate-100/60"
                                                    )}
                                                >
                                                    {/* Top Tier Badge Strip */}
                                                    <div className={cn(
                                                        "px-4 py-1.5 flex items-center justify-between text-[9px] font-black uppercase tracking-wider border-b",
                                                        category === "VIP"
                                                            ? "bg-amber-50 text-amber-800 border-amber-200"
                                                            : category === "Comfort"
                                                            ? "bg-blue-50 text-blue-800 border-blue-200"
                                                            : isSelected
                                                            ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                                            : "bg-slate-100/80 text-slate-500 border-slate-200"
                                                    )}>
                                                        <span>
                                                            {category === "VIP" ? "⭐ VIP Luxury" : category === "Comfort" ? "❄ Comfort Class" : "● Regular Ride"}
                                                        </span>
                                                        <span className="font-mono font-bold">
                                                            {driverItem.vehicleType === "Bike" ? "🏍 Motorbike" : driverItem.vehicleType === "Tricycle" ? "🛺 Keke" : "🚗 Sedan"}
                                                        </span>
                                                    </div>

                                                    {/* Card Body */}
                                                    <div className="p-4 flex items-start gap-3.5">
                                                        {/* Avatar / App Logo */}
                                                        <div className="w-13 h-13 rounded-2xl bg-white border border-slate-200 p-1.5 flex items-center justify-center shadow-sm shrink-0 relative overflow-hidden group-hover:border-amber-400">
                                                            <Image
                                                                src="/africab-logo.png"
                                                                alt="AfriCab Driver"
                                                                width={44}
                                                                height={44}
                                                                className="w-full h-full object-contain"
                                                            />
                                                            <span className={cn(
                                                                "absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-white flex items-center justify-center",
                                                                isMoving ? "bg-emerald-500" : "bg-emerald-500"
                                                            )}>
                                                                {isMoving ? (
                                                                    <Activity size={7} className="text-white" />
                                                                ) : (
                                                                    <span className="w-1 h-1 rounded-full bg-white" />
                                                                )}
                                                            </span>
                                                        </div>

                                                        {/* Driver Details */}
                                                        <div className="flex-1 min-w-0">
                                                            <div className="flex items-center gap-2 flex-wrap">
                                                                <p className="text-sm font-black text-slate-950 leading-tight truncate">
                                                                    {driverItem.name || driverItem.displayName}
                                                                </p>
                                                                <span className="text-[9px] font-mono font-bold text-slate-600 bg-white px-1.5 py-0.5 rounded border border-slate-200 shrink-0">
                                                                    {driverItem.driverNumber}
                                                                </span>
                                                            </div>

                                                            {/* Vehicle Make/Model */}
                                                            <p className="text-xs font-bold text-slate-700 mt-1 leading-snug truncate">
                                                                {driverItem.vehicleColor} {driverItem.vehicleModel || driverItem.vehicleType}
                                                            </p>

                                                            {/* License Plate */}
                                                            <p className="text-[10px] font-mono font-bold text-slate-500 mt-0.5">
                                                                🪪 {driverItem.licensePlate || "Verified AfriCab"}
                                                            </p>

                                                            {/* Rating · Distance · ETA */}
                                                            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                                                                <span className="text-[10px] font-bold text-amber-600 flex items-center gap-0.5">
                                                                    <Star size={10} className="fill-amber-400 text-amber-400" />
                                                                    {driverItem.rating ? driverItem.rating.toFixed(1) : "5.0"}
                                                                    {driverItem.reviewCount ? (
                                                                        <span className="text-slate-400 font-normal ml-0.5">({driverItem.reviewCount})</span>
                                                                    ) : null}
                                                                </span>
                                                                <span className="text-slate-300">•</span>
                                                                <span className="text-[10px] font-black text-emerald-700">{driverItem.formattedDistance}</span>
                                                                <span className="text-slate-300">•</span>
                                                                <span className="text-[10px] text-slate-500 font-bold">ETA {driverItem.formattedEta}</span>
                                                                {isMoving && (
                                                                    <>
                                                                        <span className="text-slate-300">•</span>
                                                                        <span className="text-[9px] font-bold text-emerald-600 flex items-center gap-0.5">
                                                                            <Activity size={9} />
                                                                            {Math.round(driverItem.speed!)} km/h
                                                                        </span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Proximity Distance & Action */}
                                                        <div className="text-right shrink-0">
                                                            <p className="text-base font-black text-emerald-700 leading-tight">{driverItem.formattedDistance}</p>
                                                            <p className="text-[10px] text-slate-500 font-bold mt-0.5">{driverItem.formattedEta}</p>
                                                        </div>
                                                    </div>

                                                    {/* Select CTA Button */}
                                                    <div className="px-4 pb-3.5 flex items-center justify-end">
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (isSelected) {
                                                                    setSelectedDriver(null);
                                                                } else {
                                                                    setSelectedDriver(driverItem);
                                                                    const autoVehicleType = normalizeVehicleType(driverItem.vehicleType, driverItem.vehicleModel);
                                                                    const autoCategory = inferVehicleCategory(driverItem.vehicleModel);
                                                                    setTrip(prev => ({
                                                                        ...prev,
                                                                        vehicleType: autoVehicleType,
                                                                        category: autoCategory
                                                                    }));
                                                                }
                                                            }}
                                                            className={cn(
                                                                "px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer",
                                                                isSelected
                                                                    ? "bg-emerald-600 text-white shadow-sm"
                                                                    : "bg-slate-900 text-white hover:bg-slate-800"
                                                            )}
                                                        >
                                                            {isSelected ? "✓ Driver Selected" : "Select This Driver"}
                                                        </button>
                                                    </div>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>

                                {/* Footer */}
                                <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                                    <div className="flex items-center gap-2">
                                        <span className="relative flex h-2 w-2">
                                            <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
                                            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                                        </span>
                                        <p className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">
                                            {lastRefreshed
                                                ? `Updated ${Math.round((Date.now() - lastRefreshed.getTime()) / 1000)}s ago`
                                                : "Auto-refreshes every 15s"}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setManualRefreshTick(t => t + 1)}
                                        disabled={isFetchingDrivers}
                                        className="flex items-center gap-1.5 text-[9px] text-slate-600 hover:text-slate-950 font-bold uppercase tracking-wider transition-colors disabled:opacity-40 cursor-pointer"
                                    >
                                        <RefreshCw size={10} className={isFetchingDrivers ? "animate-spin" : ""} />
                                        Refresh Radar
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* Step 3: Advanced Live Command Center & Driver Status */}
                {step === 3 && (
                    <div className="max-w-3xl mx-auto my-6 space-y-6">
                        {/* Main Dispatch Card */}
                        <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-xl space-y-6">
                            {/* Status Header with color-coded banners */}
                            <div className="border-b border-slate-100 pb-4 space-y-3">
                                {/* REQUESTED / ASSIGNED / PENDING: Searching or waiting for driver to accept */}
                                {(!driver?.status || driver?.status === "REQUESTED" || driver?.status === "ASSIGNED" || driver?.status === "PENDING") && !(driver?.driver && !driver?.status) && (
                                    <div className="flex items-center gap-3">
                                        <span className="relative flex h-3.5 w-3.5 shrink-0">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                                            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-amber-500" />
                                        </span>
                                        <div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 block">
                                                {driver?.status === "ASSIGNED" || driver?.status === "PENDING" ? "Driver Notified — Awaiting Acceptance" : "Connecting With Nearest Driver"}
                                            </span>
                                            <p className="text-lg font-black text-slate-950">
                                                {driver?.status === "ASSIGNED" || driver?.status === "PENDING" ? "Your assigned driver is reviewing the request…" : "Broadcasting to Monrovia Network..."}
                                            </p>
                                        </div>
                                    </div>
                                )}
                                {/* ACCEPTED / EN_ROUTE */}
                                {(driver?.status === "ACCEPTED" || driver?.status === "EN_ROUTE" || (driver?.driver && !driver?.status)) && (
                                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <span className="relative flex h-3.5 w-3.5 shrink-0">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                            <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-500" />
                                        </span>
                                        <div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">Driver Assigned &amp; En Route</span>
                                            <p className="text-base font-black text-slate-950">{driver?.driver?.user?.name || "Your Driver"} is heading to your pickup! 🚗</p>
                                        </div>
                                    </div>
                                )}
                                {/* ARRIVED */}
                                {driver?.status === "ARRIVED" && (
                                    <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <span className="text-2xl">🚖</span>
                                        <div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 block">Driver Has Arrived!</span>
                                            <p className="text-base font-black text-slate-950">{driver?.driver?.user?.name || "Your driver"} is waiting at your pickup point!</p>
                                        </div>
                                    </div>
                                )}
                                {/* IN_PROGRESS */}
                                {driver?.status === "IN_PROGRESS" && (
                                    <div className="bg-blue-50 border border-blue-200 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <span className="text-2xl">🛣️</span>
                                        <div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 block">Trip In Progress</span>
                                            <p className="text-base font-black text-slate-950">Safe Journey — En route to your destination!</p>
                                        </div>
                                    </div>
                                )}
                                {/* COMPLETED */}
                                {driver?.status === "COMPLETED" && (
                                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <CheckCircle2 className="text-emerald-600 shrink-0" size={22} />
                                        <div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">Trip Completed</span>
                                            <p className="text-base font-black text-slate-950">Thank you for riding with AfriCab!</p>
                                        </div>
                                    </div>
                                )}
                                {/* CANCELLED */}
                                {driver?.status === "CANCELLED" && (
                                    <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <AlertCircle className="text-rose-600 shrink-0" size={22} />
                                        <div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 block">Ride Cancelled</span>
                                            <p className="text-base font-black text-slate-950">This ride request has been cancelled.</p>
                                        </div>
                                    </div>
                                )}
                                {/* Ride ID badge */}
                                <div className="flex items-center justify-end">
                                    <span className="text-xs font-mono font-bold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-xl border border-slate-200">
                                        #{rideId?.slice(-6).toUpperCase() || "LIVE"}
                                    </span>
                                </div>
                            </div>

                            {/* Live Map */}
                            <CustomerRideAlertBanner
                                banner={guestAlerts.banner}
                                onDismiss={guestAlerts.dismissBanner}
                                audioUnlocked={guestAlerts.audioUnlocked}
                                blockedKind={guestAlerts.blockedKind}
                                hasActiveRide={Boolean(driver && driver.status !== "COMPLETED" && driver.status !== "CANCELLED")}
                                onEnableAudio={guestAlerts.enableAudioAndNotifications}
                            />
                            <div className="space-y-3">
                                {driverLiveCoords && liveEta && (
                                    <div className="flex items-center justify-between px-4 py-2.5 rounded-2xl bg-slate-950 text-white text-xs">
                                        <div className="flex items-center gap-2 font-bold">
                                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                                            <span>
                                                {driver?.status === "IN_PROGRESS"
                                                    ? "Live Route to Drop-off"
                                                    : "Driver Live Distance to You"}
                                            </span>
                                        </div>
                                        <div className="font-black text-amber-400">
                                            {liveDistance} · ETA {liveEta}
                                        </div>
                                    </div>
                                )}
                                <div className="relative rounded-3xl overflow-hidden border border-slate-200 shadow-sm" style={{ height: "340px" }}>
                                    <MapComponent
                                        center={
                                            driverLiveCoords
                                                ? [driverLiveCoords.lat, driverLiveCoords.lng]
                                                : [Number(driver?.originLat) || userCoordinates.lat, Number(driver?.originLng) || userCoordinates.lng]
                                        }
                                        zoom={14}
                                        markers={[
                                            ...(customerLiveCoords && driver?.status !== "IN_PROGRESS" ? [{
                                                id: "customer_live_gps",
                                                lat: customerLiveCoords.lat,
                                                lng: customerLiveCoords.lng,
                                                title: "Your Live Device GPS",
                                                subtitle: locationAccuracy ? `Accurate to ±${locationAccuracy}m` : "Live device signal",
                                                type: "MY_LOCATION" as MapMarker["type"],
                                            } as MapMarker] : []),
                                            {
                                                id: "pickup",
                                                lat: Number(driver?.originLat) || userCoordinates.lat,
                                                lng: Number(driver?.originLng) || userCoordinates.lng,
                                                title: "Your Pickup",
                                                subtitle: driver?.originAddress || trip.pickup,
                                                type: "PICKUP" as MapMarker["type"],
                                                etaText: driver?.status !== "IN_PROGRESS" ? (liveEta || undefined) : undefined,
                                            } as MapMarker,
                                            ...(driver?.stops && Array.isArray(driver.stops)
                                                ? driver.stops.filter((st: any) => st.lat && st.lng).map((st: any, idx: number) => ({
                                                    id: `stop_${st.id || idx}`,
                                                    lat: Number(st.lat),
                                                    lng: Number(st.lng),
                                                    title: `Stop ${st.sequence || idx + 1}`,
                                                    subtitle: st.address,
                                                    type: "STOP" as MapMarker["type"],
                                                    order: st.sequence || idx + 1,
                                                    completed: st.status === "COMPLETED",
                                                } as MapMarker))
                                                : []),
                                            ...((destCoords || (driver?.destLat && driver?.destLng)) ? [{
                                                id: "destination",
                                                lat: Number(driver?.destLat) || destCoords!.lat,
                                                lng: Number(driver?.destLng) || destCoords!.lng,
                                                title: "Destination",
                                                subtitle: driver?.destAddress || trip.destination,
                                                type: "DESTINATION" as MapMarker["type"],
                                                etaText: driver?.status === "IN_PROGRESS" ? (liveEta || undefined) : undefined,
                                            } as MapMarker] : []),
                                            ...(driverLiveCoords ? [{
                                                id: driver?.driver?.id || "driver",
                                                lat: driverLiveCoords.lat,
                                                lng: driverLiveCoords.lng,
                                                title: driver?.driver?.user?.name || "Your Driver",
                                                subtitle: `${driver?.driver?.vehicleColor ?? ""} ${driver?.driver?.vehicleModel || driver?.driver?.vehicleType || "AfriCab"}`,
                                                type: "ASSIGNED_DRIVER" as MapMarker["type"],
                                                vehicleType: driver?.driver?.vehicleType ?? undefined,
                                                heading: driverLiveCoords.heading,
                                                rating: driver?.driver?.rating ?? undefined,
                                                etaText: liveEta || undefined,
                                            } as MapMarker] : [])
                                        ]}
                                        routes={(() => {
                                            const routesList: MapRoute[] = [];
                                            const pickupPt: [number, number] = [
                                                Number(driver?.originLat) || userCoordinates.lat,
                                                Number(driver?.originLng) || userCoordinates.lng,
                                            ];
                                            const destLat = Number(driver?.destLat) || destCoords?.lat;
                                            const destLng = Number(driver?.destLng) || destCoords?.lng;
                                            const destPt: [number, number] | null = destLat && destLng ? [destLat, destLng] : null;
                                            const stopPts: [number, number][] = (driver?.stops && Array.isArray(driver.stops))
                                                ? driver.stops
                                                    .filter((st: any) => st.lat && st.lng && st.status !== "COMPLETED")
                                                    .map((st: any) => [Number(st.lat), Number(st.lng)] as [number, number])
                                                : [];

                                            if (driver?.status === "IN_PROGRESS") {
                                                const startPt: [number, number] = driverLiveCoords
                                                    ? [driverLiveCoords.lat, driverLiveCoords.lng]
                                                    : pickupPt;
                                                if (destPt) {
                                                    routesList.push(...buildSegmentedRoutes("driver-to-dest-live", startPt, stopPts, destPt, "#2563eb"));
                                                }
                                            } else {
                                                if (driverLiveCoords) {
                                                    routesList.push({
                                                        id: "driver-to-pickup",
                                                        origin: [driverLiveCoords.lat, driverLiveCoords.lng],
                                                        destination: pickupPt,
                                                        color: "#059669",
                                                    });
                                                }
                                                if (destPt) {
                                                    routesList.push(...buildSegmentedRoutes("planned-trip-preview", pickupPt, stopPts, destPt, "#64748b", true));
                                                }
                                            }
                                            return routesList;
                                        })()}
                                        className="w-full h-full"
                                    />
                                </div>
                            </div>

                            {/* Assigned Driver Profile */}
                            {driver?.driver ? (
                                <div className="p-5 rounded-3xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                                    <div className="flex items-center gap-4">
                                        <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 p-1.5 flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
                                            <Image
                                                src="/africab-logo.png"
                                                alt="AfriCab Driver"
                                                width={48}
                                                height={48}
                                                className="w-full h-full object-contain"
                                            />
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className="text-lg font-black text-slate-950">{driver.driver.user?.name}</h3>
                                                <span className="px-2 py-0.5 rounded-md bg-amber-100 text-slate-950 text-[10px] font-black uppercase">
                                                    ★ {driver.driver.rating ? driver.driver.rating.toFixed(1) : "5.0"}
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-700 mt-0.5 font-bold">
                                                {driver.driver.vehicleColor} {driver.driver.vehicleModel || driver.driver.vehicleType || "AfriCab Sedan"}
                                            </p>
                                            <p className="text-[11px] font-mono text-slate-600 font-bold mt-0.5">
                                                Plate: {driver.driver.licensePlate || "Verified"}
                                            </p>
                                        </div>
                                    </div>

                                    {driver.driver.user?.phone && (
                                        <a
                                            href={`tel:${driver.driver.user.phone}`}
                                            className="w-full sm:w-auto px-5 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl font-black text-xs flex items-center justify-center gap-2 shadow-sm"
                                        >
                                            <PhoneCall size={16} /> Call Driver
                                        </a>
                                    )}
                                </div>
                            ) : (
                                <div className="p-6 rounded-3xl bg-slate-50 border border-slate-200 text-center space-y-3">
                                    <Compass size={28} className="text-slate-900 animate-spin mx-auto" />
                                    <div>
                                        <h3 className="text-base font-black text-slate-950">Searching For Nearest Verified Driver</h3>
                                        <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                                            Your trip request is live on our dispatch radar. Available drivers within your zone are receiving your request now.
                                        </p>
                                    </div>
                                </div>
                            )}

                            {/* Trip Route Details */}
                            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                                <div className="flex items-start gap-3">
                                    <div className="flex flex-col items-center gap-1 mt-1">
                                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
                                        <div className="w-0.5 h-6 bg-slate-300" />
                                        <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
                                    </div>
                                    <div className="space-y-3 flex-1">
                                        <div>
                                            <span className="text-[10px] uppercase font-black text-slate-400 block">Pickup Location</span>
                                            <span className="text-xs font-bold text-slate-900">{driver?.originAddress || trip.pickup}</span>
                                        </div>
                                        <div>
                                            <span className="text-[10px] uppercase font-black text-slate-400 block">Dropoff Destination</span>
                                            <span className="text-xs font-bold text-slate-900">{driver?.destAddress || trip.destination}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Bottom Action Controls */}
                            <div className="flex flex-col gap-3 pt-3 border-t border-slate-100">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <span className="text-[10px] uppercase font-black text-slate-400 block">Estimated Fare</span>
                                        <span className="text-xl font-black text-slate-950">{formatDual(driver?.fare || fareEstimate)}</span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="relative flex h-2 w-2">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                                        </span>
                                        <span className="text-[10px] font-black text-emerald-700 uppercase tracking-wider">Live Tracking Active</span>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                    {driver?.status === "CANCELLED" || driver?.status === "COMPLETED" ? (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                                                setStep(2);
                                                setRideId(null);
                                                setDriver(null);
                                            }}
                                            className="py-3.5 bg-slate-950 hover:bg-slate-900 text-white rounded-2xl font-black text-xs transition-colors text-center cursor-pointer"
                                        >
                                            Book Another Ride
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            disabled={cancellingRide}
                                            onClick={async () => {
                                                if (!confirm("Are you sure you want to cancel this ride request?")) return;
                                                setCancellingRide(true);
                                                try {
                                                    if (rideId && !rideId.startsWith("RC-")) {
                                                        const res = await fetch("/api/rides/guest", {
                                                            method: "PATCH",
                                                            headers: { "Content-Type": "application/json" },
                                                            body: JSON.stringify({ rideId, sessionId: session, status: "CANCELLED", reason: "Cancelled by guest customer" })
                                                        });
                                                        if (!res.ok && res.status !== 404) {
                                                            const errData = await res.json().catch(() => ({}));
                                                            alert(errData.error || "Unable to cancel ride right now. Please try again.");
                                                            return;
                                                        }
                                                    }
                                                    try { localStorage.removeItem("guest_active_ride_id"); } catch {}
                                                    setStep(2);
                                                    setRideId(null);
                                                    setDriver(null);
                                                } catch {
                                                    alert("Network error while cancelling ride. Please try again.");
                                                } finally {
                                                    setCancellingRide(false);
                                                }
                                            }}
                                            className="py-3.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-2xl font-black text-xs transition-colors text-center cursor-pointer disabled:opacity-60"
                                        >
                                            {cancellingRide ? "Cancelling..." : "Cancel Ride"}
                                        </button>
                                    )}

                                    <button
                                        type="button"
                                        onClick={() => setShareModalOpen(true)}
                                        className="py-3.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all shadow-sm"
                                    >
                                        <Share2 size={14} /> Share Live Route
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </main>

            {/* Share Location & Live Route Social Media Modal */}
            <ShareModal
                isOpen={Boolean(shareModalOpen && rideId)}
                onClose={() => setShareModalOpen(false)}
                title="Share Live Route"
                description="Send your live GPS tracker and driver details via WhatsApp, Messenger, SMS, and more."
                trackingUrl={typeof window !== "undefined" && rideId ? `${window.location.origin}/track/${rideId}` : `/track/${rideId || ""}`}
                rideDetails={{
                    pickup: trip.pickup,
                    destination: trip.destination,
                    passengerName: trip.name || "Guest Rider",
                    driverName: driver?.driver?.user?.name || selectedDriver?.name || "Verified AfriCab Driver",
                    vehicleInfo: `${driver?.driver?.vehicleColor || selectedDriver?.vehicleColor || ""} ${driver?.driver?.vehicleModel || selectedDriver?.vehicleModel || ""}`.trim(),
                    licensePlate: (driver?.driver?.licensePlate || selectedDriver?.licensePlate) || undefined,
                    eta: liveEta || undefined
                }}
            />
        </div>
    );
}

export default function GuestBookingPage() {
    return (
        <MapProvider>
            <Suspense fallback={<div className="min-h-screen bg-white flex items-center justify-center text-slate-900"><Loader2 className="animate-spin text-slate-900" size={32} /></div>}>
                <GuestBookingContent />
            </Suspense>
        </MapProvider>
    );
}
