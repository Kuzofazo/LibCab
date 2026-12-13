"use client";

import React, { useEffect, useState, useCallback } from "react";
import Image from "next/image";
import AnnouncementFeed from "@/components/AnnouncementFeed";
import RideReceipt from "@/components/RideReceipt";
import {
    MapPin,
    Navigation,
    Star,
    Phone,
    MessageSquare,
    Plus,
    Edit2,
    SlidersHorizontal,
    Share2,
    Check,
    RefreshCw,
    UserCheck,
    CreditCard,
    Smartphone,
    X,
    Clock,
    Compass,
    Radio,
    ShieldAlert,
    Activity,
    Tag,
    Calendar,
    Home,
    Briefcase,
    Trash2,
    ArrowUpDown,
    CheckCircle2,
    Share,
    Square,
    LocateFixed,
    AlertCircle,
    Loader2,
    Car
} from "lucide-react";
import { formatDual } from "@/utils/currency";
import { formatPaymentMethodLabel } from "@/lib/payments";
import dynamic from 'next/dynamic';
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { useMapProvider } from "@/components/map/MapProvider";
import type { AutocompletePrediction } from "@/services/map/LocationProvider";
import { GpsFilter } from "@/lib/gpsFilter";
import { buildSegmentedRoutes } from "@/lib/routing";
import { NearbyDriverResult } from "@/lib/geo";
import ShareModal from "@/components/ShareModal";
import SavedPlacesModal, { SavedPlaceItem } from "@/components/SavedPlacesModal";
import ScheduleRideModal from "@/components/ScheduleRideModal";
import RiderHistoryModal from "@/components/RiderHistoryModal";
import LostItemReportModal from "@/components/LostItemReportModal";
import PaymentModal from "@/components/PaymentModal";
import ChangeDestinationModal from "@/components/ChangeDestinationModal";
import CustomerRideAlertBanner from "@/components/CustomerRideAlertBanner";
import { useCustomerRideAlerts } from "@/lib/customerRideAlerts";

// Shallow equality check for ride objects
function rideChanged(prev: any, next: any): boolean {
    if (prev === next) return false;
    if (prev == null || next == null) return prev !== next;
    return prev.id !== next.id ||
        prev.status !== next.status ||
        prev.paymentStatus !== next.paymentStatus ||
        prev.paymentMethod !== next.paymentMethod ||
        prev.paymentAwaitingPassenger !== next.paymentAwaitingPassenger ||
        prev.cancelledAfterStart !== next.cancelledAfterStart ||
        prev.driverId !== next.driverId ||
        prev.destAddress !== next.destAddress ||
        prev.fare !== next.fare ||
        prev.sosAlert !== next.sosAlert ||
        (prev.stops?.length ?? 0) !== (next.stops?.length ?? 0) ||
        (prev.driver?.currentLat !== next.driver?.currentLat) ||
        (prev.driver?.currentLng !== next.driver?.currentLng) ||
        (prev.driver?.speed !== next.driver?.speed) ||
        (prev.driver?.heading !== next.driver?.heading);
}

const DISMISSED_RECEIPTS_KEY = "africab_dismissed_receipts";

function isReceiptDismissed(rideId: string): boolean {
    try {
        const raw = localStorage.getItem(DISMISSED_RECEIPTS_KEY);
        if (!raw) return false;
        const list = JSON.parse(raw);
        return Array.isArray(list) && list.includes(rideId);
    } catch {
        return false;
    }
}

function markReceiptDismissed(rideId: string): void {
    try {
        const raw = localStorage.getItem(DISMISSED_RECEIPTS_KEY);
        const list = raw ? JSON.parse(raw) : [];
        const next = Array.isArray(list) ? Array.from(new Set([...list, rideId])).slice(-20) : [rideId];
        localStorage.setItem(DISMISSED_RECEIPTS_KEY, JSON.stringify(next));
    } catch {}
}

function getDistanceAndEta(lat1?: number, lng1?: number, lat2?: number, lng2?: number) {
    if (!lat1 || !lng1 || !lat2 || !lng2) return null;
    const R = 6371; // km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distanceKm = R * c;
    const minutes = Math.max(1, Math.round((distanceKm / 28) * 60));
    return {
        distanceKm,
        formattedDistance: distanceKm < 1 ? `${Math.round(distanceKm * 1000)} m` : `${distanceKm.toFixed(1)} km`,
        formattedEta: `${minutes} min`,
        minutes
    };
}

const Map = dynamic(() => import('@/components/MapComponent'), {
    ssr: false,
    loading: () => (
        <div className="h-full w-full bg-slate-100 animate-pulse rounded-3xl flex items-center justify-center text-slate-400 font-bold uppercase text-xs tracking-wider border border-slate-200">
            Connecting to Live Telemetry Radar...
        </div>
    )
});

const LocationSearch = dynamic(() => import('@/components/map/LocationSearch').then(mod => mod.LocationSearch), {
    ssr: false
});

interface RiderDashboardContentProps {
    user: any;
}

export default function RiderDashboardContent({ user }: RiderDashboardContentProps) {
    const [activeRide, setActiveRide] = useState<any>(null);
    const [bookingLoading, setBookingLoading] = useState(false);
    const [serviceMode, setServiceMode] = useState<"Transport" | "Taxi" | "Delivery">("Taxi");
    const [selectedTier, setSelectedTier] = useState<"Standard" | "Comfort" | "Business">("Standard");
    const [shareLocation, setShareLocation] = useState(true);

    const [bookingData, setBookingData] = useState({
        pickup: "Current Location (Detecting GPS...)",
        destination: "1417 West End Ave, Monrovia",
        paymentMethod: "MOMO",
        paymentPhone: user?.phone || "+231 88 123 4567"
    });

    const [locationStatus, setLocationStatus] = useState<"idle" | "detecting" | "granted" | "denied" | "unavailable" | "timeout">("idle");
    const [locationLoading, setLocationLoading] = useState(false);
    const [locationErrorMessage, setLocationErrorMessage] = useState<string | null>(null);
    const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);
    const [customerPickupGps, setCustomerPickupGps] = useState<{ lat: number; lng: number } | null>(null);
    const [customerLiveCoords, setCustomerLiveCoords] = useState<{ lat: number; lng: number } | null>(null);
    const [customerDestGps, setCustomerDestGps] = useState<{ lat: number; lng: number } | null>(null);
    const [pickupSuggestions, setPickupSuggestions] = useState<AutocompletePrediction[]>([]);
    const [destSuggestions, setDestSuggestions] = useState<AutocompletePrediction[]>([]);
    const [showPickupDropdown, setShowPickupDropdown] = useState(false);
    const [showDestDropdown, setShowDestDropdown] = useState(false);

    const [fareEstimate, setFareEstimate] = useState(27.00);
    const [routeData, setRouteData] = useState<{ distance: string, eta: string } | null>({
        distance: "4.8 km",
        eta: "19 min"
    });

    const [ratingSubmitted, setRatingSubmitted] = useState(false);
    const [isSosModalOpen, setIsSosModalOpen] = useState(false);
    const [sosLoading, setSosLoading] = useState(false);
    const [shareModalOpen, setShareModalOpen] = useState(false);
    const [copiedShareLink, setCopiedShareLink] = useState(false);
    const [showChatModal, setShowChatModal] = useState(false);
    const [chatMessages, setChatMessages] = useState<{ sender: string; text: string; time: string }[]>([
        { sender: "driver", text: "Hello! I am on my way to your pickup location.", time: "Just now" }
    ]);
    const [chatInput, setChatInput] = useState("");

    // Advanced Features State
    const [intermediateStops, setIntermediateStops] = useState<Array<{ address: string; lat: number; lng: number }>>([]);
    const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
    const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
    const [historyDefaultTab, setHistoryDefaultTab] = useState<"HISTORY" | "SCHEDULED" | "LOST_ITEMS">("HISTORY");
    const [isSavedPlacesModalOpen, setIsSavedPlacesModalOpen] = useState(false);
    const [savedPlacesTarget, setSavedPlacesTarget] = useState<"pickup" | "destination">("destination");
    const [isLostItemModalOpen, setIsLostItemModalOpen] = useState(false);
    const [lostItemRide, setLostItemRide] = useState<any | null>(null);

    // Promo Code State
    const [promoInput, setPromoInput] = useState("");
    const [appliedPromo, setAppliedPromo] = useState<{
        code: string;
        discountAmount: number;
        discountValue: number;
        discountType: string;
        message: string;
    } | null>(null);
    const [promoLoading, setPromoLoading] = useState(false);
    const [promoError, setPromoError] = useState<string | null>(null);

    // ❄️ Ride Comfort Preferences State
    const [ridePreferences, setRidePreferences] = useState({
        acMode: "AC_ON" as "AC_ON" | "WINDOWS_DOWN" | "NO_PREFERENCE",
        rideAtmosphere: "NORMAL" as "QUIET" | "NORMAL",
        luggageAssistance: false,
    });
    const [showPreferencesPanel, setShowPreferencesPanel] = useState(false);

    // Mid-Trip Stop State
    const [isMidTripAddOpen, setIsMidTripAddOpen] = useState(false);
    const [midTripStopAddress, setMidTripStopAddress] = useState("");
    const [addingMidTripStop, setAddingMidTripStop] = useState(false);
    const [stoppingShare, setStoppingShare] = useState(false);

    // Payment Workflow & Dynamic Destination State
    const [showPaymentModal, setShowPaymentModal] = useState(false);
    const [paymentModalFare, setPaymentModalFare] = useState<number | undefined>(undefined);
    const [paymentModalMode, setPaymentModalMode] = useState<"COMPLETION" | "CANCELLATION_AFTER_START">("COMPLETION");
    const [paymentModalReason, setPaymentModalReason] = useState<string | undefined>(undefined);
    const [showChangeDestModal, setShowChangeDestModal] = useState(false);
    const [changeDestInitialTab, setChangeDestInitialTab] = useState<"DESTINATION" | "ADD_STOP">("DESTINATION");

    // Nearby Driver Discovery State
    const [nearbyDrivers, setNearbyDrivers] = useState<NearbyDriverResult[]>([]);
    const [selectedDriver, setSelectedDriver] = useState<NearbyDriverResult | null>(null);
    const [searchRadiusKm, setSearchRadiusKm] = useState(5);
    const [isFetchingDrivers, setIsFetchingDrivers] = useState(false);
    const [userCoordinates, setUserCoordinates] = useState<{ lat: number; lng: number }>({
        lat: 6.3156,
        lng: -10.8074
    });

    const prevRideRef = React.useRef<any>(undefined);
    const activeRideRef = React.useRef<any>(null);
    const { locationProvider } = useMapProvider();

    const [cancellingRide, setCancellingRide] = useState(false);

    const userCoordinatesRef = React.useRef(userCoordinates);
    const activeRideIdRef = React.useRef<string | undefined>(undefined);
    const userIdRef = React.useRef<string | undefined>(user?.id);

    // ── Live driver position state (separate from activeRide to avoid re-renders) ──
    const [liveDriverPos, setLiveDriverPos] = useState<{
        lat: number; lng: number; heading: number; speed: number;
    } | null>(null);
    const liveDriverPosRef = React.useRef<typeof liveDriverPos>(null);
    const sseLastEventRef = React.useRef<number>(0);

    const customerAlerts = useCustomerRideAlerts({
        rideId: activeRide?.id ?? null,
        status: activeRide?.status ?? null,
        paymentAwaitingPassenger: activeRide?.paymentAwaitingPassenger ?? false,
        cancelledAfterStart: activeRide?.cancelledAfterStart ?? false,
        driverCoords:
            liveDriverPos ??
            (activeRide?.driver?.currentLat && activeRide?.driver?.currentLng
                ? { lat: Number(activeRide.driver.currentLat), lng: Number(activeRide.driver.currentLng) }
                : null),
        originCoords:
            activeRide?.originLat && activeRide?.originLng
                ? { lat: Number(activeRide.originLat), lng: Number(activeRide.originLng) }
                : null,
        destCoords:
            activeRide?.destLat && activeRide?.destLng
                ? { lat: Number(activeRide.destLat), lng: Number(activeRide.destLng) }
                : null,
        driverName: activeRide?.driver?.user?.name || activeRide?.driver?.name || null,
        vehicleLabel: activeRide?.driver
            ? `${activeRide.driver.vehicleColor || ""} ${activeRide.driver.vehicleModel || activeRide.driver.vehicleType || "Vehicle"}`.trim()
            : null,
        licensePlate: activeRide?.driver?.licensePlate || null,
        pickupAddress: activeRide?.originAddress || null,
        destAddress: activeRide?.destAddress || null,
    });
    const triggerPickupAlertRef = React.useRef(customerAlerts.triggerPickupArrivalAlert);
    const triggerDropoffAlertRef = React.useRef(customerAlerts.triggerDropoffArrivalAlert);
    useEffect(() => {
        triggerPickupAlertRef.current = customerAlerts.triggerPickupArrivalAlert;
        triggerDropoffAlertRef.current = customerAlerts.triggerDropoffArrivalAlert;
    }, [customerAlerts.triggerPickupArrivalAlert, customerAlerts.triggerDropoffArrivalAlert]);

    useEffect(() => { liveDriverPosRef.current = liveDriverPos; }, [liveDriverPos]);
    useEffect(() => { userCoordinatesRef.current = userCoordinates; }, [userCoordinates]);
    useEffect(() => {
        activeRideIdRef.current = activeRide?.id;
        activeRideRef.current = activeRide;
    }, [activeRide]);
    useEffect(() => { userIdRef.current = user?.id; }, [user?.id]);

    // 1. High-Accuracy Customer GPS Acquisition, Live Accuracy Refinement & Reverse Geocoding
    const customerGpsFilterRef = React.useRef<GpsFilter>(new GpsFilter({
        maxAccuracyMetres: 150,
        bootstrapMaxAccuracyMetres: 500,
    }));
    const lastReverseAccuracyRef = React.useRef<number>(99999);
    const manualPickupEditedRef = React.useRef<boolean>(false);

    const resolvePickupLabelFromCoords = useCallback(async (lat: number, lng: number, forceLabel = false) => {
        try {
            const label = await locationProvider.reverseGeocode(lat, lng);
            if (!label || /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(label.trim())) return;
            setBookingData((prev) => {
                const isAutoLabel = forceLabel ||
                    !manualPickupEditedRef.current ||
                    !prev.pickup ||
                    prev.pickup.includes("Current Location") ||
                    prev.pickup.includes("Detecting") ||
                    prev.pickup === "2578 Bergen Blvd, Sinkor";
                if (isAutoLabel) {
                    return { ...prev, pickup: label };
                }
                return prev;
            });
        } catch {
            // Keep existing label on reverse geocode network error
        }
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
            setUserCoordinates(coords);
            setCustomerLiveCoords(coords);
            setCustomerPickupGps(coords);
            setLocationAccuracy(acc || null);
            setLocationStatus("granted");
            setLocationLoading(false);
            setLocationErrorMessage(null);
            lastReverseAccuracyRef.current = pos.coords.accuracy || 99999;

            setBookingData((prev) => {
                const isDefaultOrPlaceholder = !prev.pickup ||
                    prev.pickup === "2578 Bergen Blvd, Sinkor" ||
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
                setLocationErrorMessage("Location permission blocked. Please allow location access in your browser or type your pickup address.");
            } else if (err.code === err.POSITION_UNAVAILABLE) {
                setLocationStatus("unavailable");
                setLocationErrorMessage("GPS signal unavailable. Please ensure location services are enabled on your device.");
            } else if (err.code === err.TIMEOUT) {
                setLocationStatus("timeout");
                setLocationErrorMessage("GPS request timed out. Please enter your pickup address manually or tap Locate Me.");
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

    // Continuous WhatsApp-style live GPS watcher for customer blue dot & better lock accuracy
    useEffect(() => {
        if (typeof window === "undefined" || !("geolocation" in navigator)) return;
        const activeStatus = activeRide?.status;
        if (activeStatus === "COMPLETED" || activeStatus === "CANCELLED") return;

        customerGpsFilterRef.current.reset();
        const watchId = navigator.geolocation.watchPosition(
            (pos) => {
                const filtered = customerGpsFilterRef.current.process(pos);
                if (!filtered) return;

                const coords = { lat: filtered.lat, lng: filtered.lng };
                setCustomerLiveCoords(coords);
                setLocationAccuracy(Math.round(filtered.accuracy));
                setLocationStatus("granted");

                // Pre-trip: refine customer pickup GPS if they haven't typed a different pickup
                if (!activeRideRef.current && !manualPickupEditedRef.current) {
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

        return () => {
            navigator.geolocation.clearWatch(watchId);
        };
    }, [activeRide?.status, resolvePickupLabelFromCoords]);

    // Hybrid OSM + Google Autocomplete for Pickup
    useEffect(() => {
        if (!showPickupDropdown) return;
        const q = bookingData.pickup.trim();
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
    }, [bookingData.pickup, showPickupDropdown, locationProvider]);

    // Hybrid OSM + Google Autocomplete for Destination
    useEffect(() => {
        if (!showDestDropdown) return;
        const q = bookingData.destination.trim();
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
    }, [bookingData.destination, showDestDropdown, locationProvider]);

    // 2. Fetch Nearby Drivers
    const fetchNearbyDrivers = useCallback(async (lat: number, lng: number, radius: number) => {
        setIsFetchingDrivers(true);
        try {
            const params = new URLSearchParams({
                lat: lat.toString(),
                lng: lng.toString(),
                radius: radius.toString(),
            });
            const res = await fetch(`/api/drivers/nearby?${params.toString()}`);
            if (res && res.ok) {
                const data = await res.json();
                if (data.drivers && Array.isArray(data.drivers)) {
                    setNearbyDrivers(data.drivers);
                }
            }
        } catch {
        } finally {
            setIsFetchingDrivers(false);
        }
    }, []);

    useEffect(() => {
        fetchNearbyDrivers(userCoordinates.lat, userCoordinates.lng, searchRadiusKm);
        const interval = setInterval(() => {
            fetchNearbyDrivers(userCoordinates.lat, userCoordinates.lng, searchRadiusKm);
        }, 10000);
        return () => clearInterval(interval);
    }, [userCoordinates, searchRadiusKm, fetchNearbyDrivers]);

    // 3. Real-Time SSE Stream — with reconnection + fallback polling
    useEffect(() => {
        let eventSource: EventSource | null = null;
        let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
        let reconnectAttempts = 0;
        let destroyed = false;

        const connect = () => {
            if (destroyed) return;
            try {
                eventSource = new EventSource("/api/rides/stream");

                eventSource.onopen = () => {
                    reconnectAttempts = 0;
                };

                eventSource.onmessage = (event) => {
                    try {
                        const parsed = JSON.parse(event.data);
                        const { type, data, rideId: eventRideId } = parsed;

                        if (type === "LOCATION_UPDATED" && data) {
                            sseLastEventRef.current = Date.now();
                            const myId = userIdRef.current;
                            const myRideId = activeRideIdRef.current;
                            const driverId = data.driverId;
                            const currentActive = activeRideRef.current;

                            const isForMyRide = Boolean(
                                currentActive &&
                                (
                                    (myRideId && (eventRideId === myRideId || data.activeRideId === myRideId)) ||
                                    (myId && data.riderId === myId) ||
                                    (driverId && (currentActive.driverId === driverId || currentActive.driver?.id === driverId)) ||
                                    (data.driverProfileId && currentActive.driverId === data.driverProfileId) ||
                                    (data.userId && currentActive.driver?.userId === data.userId)
                                )
                            );

                            if (isForMyRide && Number.isFinite(Number(data.lat)) && Number.isFinite(Number(data.lng))) {
                                const nextLat = Number(data.lat);
                                const nextLng = Number(data.lng);
                                const nextHeading = Number(data.heading ?? 0);
                                const nextSpeed = Number(data.speed ?? 0);
                                setLiveDriverPos({
                                    lat: nextLat,
                                    lng: nextLng,
                                    heading: nextHeading,
                                    speed: nextSpeed,
                                });
                                setActiveRide((prev: any) => {
                                    if (!prev) return prev;
                                    return {
                                        ...prev,
                                        driver: {
                                            ...prev.driver,
                                            currentLat: nextLat,
                                            currentLng: nextLng,
                                            speed: nextSpeed,
                                            heading: nextHeading,
                                        }
                                    };
                                });
                            }
                        }

                        if (type === "PAYMENT_REQUESTED") {
                            const myId = userIdRef.current;
                            const myRideId = activeRideIdRef.current;
                            if (data && (data.riderId === myId || data.rideId === myRideId || eventRideId === myRideId || !data.riderId)) {
                                if (data.cancellationType !== "AFTER_START") {
                                    triggerDropoffAlertRef.current?.(data.rideId || eventRideId || myRideId);
                                }
                                setShowPaymentModal(true);
                                setPaymentModalFare(data.fare);
                                setPaymentModalMode(data.cancellationType === "AFTER_START" ? "CANCELLATION_AFTER_START" : "COMPLETION");
                                setPaymentModalReason(data.reason);
                                setActiveRide((prev: any) => prev ? ({ ...prev, paymentAwaitingPassenger: true, fare: data.fare || prev.fare }) : prev);
                            }
                        } else if (type === "PAYMENT_CONFIRMED") {
                            const myRideId = activeRideIdRef.current;
                            if (data && (data.rideId === myRideId || eventRideId === myRideId)) {
                                setShowPaymentModal(false);
                                if (data.isCancellation) {
                                    prevRideRef.current = null;
                                    setActiveRide(null);
                                    setLiveDriverPos(null);
                                    try { localStorage.removeItem("africab_active_ride_id"); } catch { }
                                    fetchRides();
                                } else if (data.ride) {
                                    prevRideRef.current = data.ride;
                                    setActiveRide(data.ride);
                                }
                            }
                        } else if (type === "DESTINATION_CHANGED" || type === "ROUTE_UPDATED") {
                            const myRideId = activeRideIdRef.current;
                            if (data && (data.rideId === myRideId || eventRideId === myRideId)) {
                                if (data.ride) {
                                    prevRideRef.current = data.ride;
                                    setActiveRide(data.ride);
                                } else if (data.newDestAddress) {
                                    setActiveRide((prev: any) => prev ? ({
                                        ...prev,
                                        destAddress: data.newDestAddress,
                                        destLat: data.newDestLat ?? prev.destLat,
                                        destLng: data.newDestLng ?? prev.destLng,
                                        fare: data.newFare ?? prev.fare
                                    }) : prev);
                                }
                            }
                        } else if (type === "RIDE_CANCELLED") {
                            const myId = userIdRef.current;
                            const myRideId = activeRideIdRef.current;
                            if (data && (data.riderId === myId || data.id === myRideId || eventRideId === myRideId)) {
                                setActiveRide(null);
                                setLiveDriverPos(null);
                                prevRideRef.current = null;
                                try { localStorage.removeItem("africab_active_ride_id"); } catch { }
                                fetchRides();
                            }
                        } else if (["RIDE_ACCEPTED", "DRIVER_ARRIVED", "RIDE_UPDATED", "DRIVER_ASSIGNED", "RIDE_STARTED", "RIDE_COMPLETED"].includes(type)) {
                            const myId = userIdRef.current;
                            const myRideId = activeRideIdRef.current;
                            if (data && (data.riderId === myId || data.id === myRideId || eventRideId === myRideId)) {
                                if (type === "DRIVER_ARRIVED" || data.status === "ARRIVED") {
                                    triggerPickupAlertRef.current?.(data.id || eventRideId || myRideId);
                                } else if ((type === "RIDE_COMPLETED" || data.status === "COMPLETED") && !data.cancelledAfterStart) {
                                    triggerDropoffAlertRef.current?.(data.id || eventRideId || myRideId);
                                }
                                if (data.status === "CANCELLED") {
                                    setActiveRide(null);
                                    setLiveDriverPos(null);
                                    prevRideRef.current = null;
                                    try { localStorage.removeItem("africab_active_ride_id"); } catch { }
                                    fetchRides();
                                } else {
                                    setActiveRide((prev: any) => {
                                        const merged = {
                                            ...(prev || {}),
                                            ...data,
                                            driver: data.driver || prev?.driver,
                                            stops: data.stops ?? prev?.stops,
                                        };
                                        prevRideRef.current = merged;
                                        return merged;
                                    });
                                    // Seed liveDriverPos from ride data when ride state changes
                                    if (data.driver?.currentLat && data.driver?.currentLng) {
                                        setLiveDriverPos({
                                            lat: data.driver.currentLat,
                                            lng: data.driver.currentLng,
                                            heading: data.driver.heading ?? 0,
                                            speed: data.driver.speed ?? 0,
                                        });
                                    }
                                }
                            }
                        }
                    } catch { }
                };

                eventSource.onerror = () => {
                    eventSource?.close();
                    if (!destroyed) {
                        // Exponential backoff: 2s, 4s, 8s, max 30s
                        const delay = Math.min(2000 * Math.pow(2, reconnectAttempts), 30000);
                        reconnectAttempts++;
                        reconnectTimeout = setTimeout(connect, delay);
                    }
                };
            } catch { }
        };

        connect();

        // ── Continuous live driver tracking backup: poll /api/driver/live every 2s ──
        // Always runs regardless of SSE timing because Vercel serverless lambdas don't share in-memory SSE state
        const pollLivePosition = () => {
            const rideId = activeRideIdRef.current;
            if (!rideId || activeRideRef.current?.status === "COMPLETED") return;

            fetch(`/api/driver/live?rideId=${rideId}&_t=${Date.now()}`, { cache: "no-store" })
                .then(r => r.ok ? r.json() : null)
                .then(result => {
                    if (!result?.driver?.lat || !result?.driver?.lng) return;
                    const { lat, lng, heading, speed } = result.driver;
                    setLiveDriverPos({ lat: Number(lat), lng: Number(lng), heading: Number(heading ?? 0), speed: Number(speed ?? 0) });
                    setActiveRide((prev: any) => {
                        if (!prev) return prev;
                        return {
                            ...prev,
                            driver: { ...prev.driver, currentLat: Number(lat), currentLng: Number(lng), heading: Number(heading ?? 0), speed: Number(speed ?? 0) }
                        };
                    });
                })
                .catch(() => { });
        };

        const fallbackInterval = setInterval(pollLivePosition, 2000);

        return () => {
            destroyed = true;
            if (eventSource) eventSource.close();
            if (reconnectTimeout) clearTimeout(reconnectTimeout);
            clearInterval(fallbackInterval);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Immediately pull driver coordinates whenever an assigned ride begins or transitions stage
    useEffect(() => {
        if (!activeRide?.id) return;
        if (!["ASSIGNED", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(activeRide.status)) return;
        fetch(`/api/driver/live?rideId=${activeRide.id}&_t=${Date.now()}`, { cache: "no-store" })
            .then(r => r.ok ? r.json() : null)
            .then(result => {
                if (!result?.driver?.lat || !result?.driver?.lng) return;
                const { lat, lng, heading, speed } = result.driver;
                setLiveDriverPos({ lat: Number(lat), lng: Number(lng), heading: Number(heading ?? 0), speed: Number(speed ?? 0) });
            })
            .catch(() => {});
    }, [activeRide?.id, activeRide?.status]);

    const handleTriggerSOS = async () => {
        if (!activeRide) return;
        setSosLoading(true);
        try {
            const token = localStorage.getItem("token");
            const res = await fetch(`/api/rides/${activeRide.id}/sos`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    lat: activeRide.originLat,
                    lng: activeRide.originLng,
                    reporterRole: "RIDER",
                    reason: "Passenger triggered emergency SOS."
                })
            });

            if (res.ok) {
                setActiveRide((prev: any) => ({ ...prev, sosAlert: true }));
            }
        } catch (e) {
            console.error("SOS failed", e);
        } finally {
            setSosLoading(false);
        }
    };

    const handleSubmitRating = async (stars: number, feedback: string) => {
        if (!activeRide || stars === 0) return;
        try {
            const token = localStorage.getItem("token");
            const res = await fetch("/api/reviews", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    rideId: activeRide.id,
                    rating: stars,
                    comment: feedback,
                    targetRole: "DRIVER"
                })
            });
            if (res.ok) {
                setRatingSubmitted(true);
            }
        } catch (e) {
            console.error("Submit rating error:", e);
        }
    };

    const geocodeAddress = async (address: string) => {
        return locationProvider.geocode(address);
    };

    const handleRouteCalculated = (data: { distance: string, eta: string }) => {
        setRouteData(data);
    };

    // Calculate Dynamic Price based on Tier
    const tierPrices = {
        Standard: 27.00,
        Comfort: 35.00,
        Business: 52.00
    };

    const tierETAs = {
        Standard: "3 min",
        Comfort: "8 min",
        Business: "15 min"
    };

    const restoreFromPublicRide = useCallback(async (storedRideId: string) => {
        try {
            const pubRes = await fetch(`/api/rides/${storedRideId}/public?_t=${Date.now()}`, {
                cache: "no-store",
                headers: { "Cache-Control": "no-cache" }
            });

            if (pubRes.status === 404) {
                try { localStorage.removeItem("africab_active_ride_id"); } catch { }
                if (prevRideRef.current) {
                    prevRideRef.current = null;
                    setActiveRide(null);
                    setLiveDriverPos(null);
                }
                return;
            }

            if (!pubRes.ok) {
                // Transient error — keep stored ride ID so next poll retries
                return;
            }

            const pubRide = await pubRes.json();
            if (!pubRide || !pubRide.id) return;

            if (pubRide.status === "CANCELLED" || (pubRide.status === "COMPLETED" && isReceiptDismissed(pubRide.id))) {
                try { localStorage.removeItem("africab_active_ride_id"); } catch { }
                if (prevRideRef.current) {
                    prevRideRef.current = null;
                    setActiveRide(null);
                    setLiveDriverPos(null);
                }
                return;
            }

            if (pubRide.status === "COMPLETED" && (!activeRideRef.current || activeRideRef.current.status !== "COMPLETED")) {
                setRatingSubmitted(false);
            }

            if (rideChanged(prevRideRef.current, pubRide)) {
                prevRideRef.current = pubRide;
                setActiveRide(pubRide);
                if (pubRide.driver?.currentLat && pubRide.driver?.currentLng) {
                    setLiveDriverPos({
                        lat: Number(pubRide.driver.currentLat),
                        lng: Number(pubRide.driver.currentLng),
                        heading: Number(pubRide.driver.heading ?? 0),
                        speed: Number(pubRide.driver.speed ?? 0),
                    });
                }
            }
        } catch {
            // Network hiccup — keep stored ride ID
        }
    }, []);

    const fetchRides = useCallback(async () => {
        const storedRideId = (() => {
            try { return typeof window !== "undefined" ? localStorage.getItem("africab_active_ride_id") : null; } catch { return null; }
        })();

        try {
            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            if (!token) {
                if (storedRideId) await restoreFromPublicRide(storedRideId);
                return;
            }

            const res = await fetch(`/api/rides?_t=${Date.now()}`, {
                cache: "no-store",
                headers: {
                    "Cache-Control": "no-cache",
                    "Pragma": "no-cache",
                    "Authorization": `Bearer ${token}`
                }
            });

            if (!res.ok) {
                // e.g. 401 (expired/invalid token) or transient 5xx: preserve stored active ride via public lookup
                if (storedRideId) {
                    await restoreFromPublicRide(storedRideId);
                }
                return;
            }

            const data = await res.json();
            if (Array.isArray(data)) {
                // Include ASSIGNED, PENDING, and AWAITING_CONFIRMATION so rides survive refresh
                const ACTIVE_STATUSES = ["PENDING", "ASSIGNED", "REQUESTED", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS", "AWAITING_CONFIRMATION", "COMPLETED"];
                const myActive = data.find(r =>
                    ACTIVE_STATUSES.includes(r.status) &&
                    !r.isArchived &&
                    !(r.status === "COMPLETED" && isReceiptDismissed(r.id)) &&
                    // Scope to this rider's own rides or stored active ride
                    (r.riderId === user?.id || r.rider?.id === user?.id || (storedRideId && r.id === storedRideId))
                );

                if (myActive) {
                    // Persist active ride ID so page refresh can restore it
                    try { localStorage.setItem("africab_active_ride_id", myActive.id); } catch { }

                    if (myActive.status === "COMPLETED" && (!activeRideRef.current || activeRideRef.current.status !== "COMPLETED")) {
                        setRatingSubmitted(false);
                    }

                    if (rideChanged(prevRideRef.current, myActive)) {
                        prevRideRef.current = myActive;
                        setActiveRide(myActive);
                        if (myActive.driver?.currentLat && myActive.driver?.currentLng) {
                            setLiveDriverPos({
                                lat: Number(myActive.driver.currentLat),
                                lng: Number(myActive.driver.currentLng),
                                heading: Number(myActive.driver.heading ?? 0),
                                speed: Number(myActive.driver.speed ?? 0),
                            });
                        }
                    }
                    return;
                }

                // Check if storedRideId is explicitly finished/cancelled in the user's fetched rides
                if (storedRideId) {
                    const knownTerminal = data.find(r =>
                        r.id === storedRideId &&
                        (r.status === "CANCELLED" || r.isArchived || (r.status === "COMPLETED" && isReceiptDismissed(r.id)))
                    );
                    if (knownTerminal) {
                        try { localStorage.removeItem("africab_active_ride_id"); } catch { }
                    } else {
                        // Might be a guest-fallback ride not scoped under riderId; verify via public endpoint before clearing
                        await restoreFromPublicRide(storedRideId);
                        return;
                    }
                }

                if (rideChanged(prevRideRef.current, undefined)) {
                    prevRideRef.current = undefined;
                    setActiveRide(null);
                    setLiveDriverPos(null);
                }
            }
        } catch (error) {
            console.error("Failed to fetch rides", error);
            if (storedRideId) {
                await restoreFromPublicRide(storedRideId);
            }
        }
    }, [user?.id, restoreFromPublicRide]);

    // Immediately restore active ride from localStorage on mount so refresh never flashes away
    useEffect(() => {
        try {
            const storedId = localStorage.getItem("africab_active_ride_id");
            if (storedId && !activeRideRef.current) {
                restoreFromPublicRide(storedId);
            }
        } catch {}
    }, [restoreFromPublicRide]);

    useEffect(() => {
        if (user) {
            fetchRides();
            const pollMs = activeRide && ["PENDING", "REQUESTED", "ASSIGNED", "AWAITING_CONFIRMATION", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(activeRide.status) ? 3000 : 8000;
            const interval = setInterval(() => fetchRides(), pollMs);
            return () => clearInterval(interval);
        }
    }, [user, fetchRides, activeRide?.status]);

    const handleSelectSavedPlace = (place: SavedPlaceItem, target: "pickup" | "destination") => {
        if (target === "pickup") {
            setBookingData(prev => ({ ...prev, pickup: place.address }));
        } else {
            setBookingData(prev => ({ ...prev, destination: place.address }));
        }
    };

    const handleAddIntermediateStop = () => {
        if (intermediateStops.length >= 3) {
            alert("Maximum of 3 intermediate stops allowed per ride.");
            return;
        }
        setIntermediateStops(prev => [...prev, { address: "", lat: 6.3100, lng: -10.8000 }]);
    };

    const handleRemoveIntermediateStop = (idx: number) => {
        setIntermediateStops(prev => prev.filter((_, i) => i !== idx));
    };

    const handleUpdateIntermediateStop = (idx: number, address: string) => {
        setIntermediateStops(prev => {
            const next = [...prev];
            next[idx] = { ...next[idx], address };
            return next;
        });
    };

    const handleApplyPromo = async () => {
        if (!promoInput.trim()) return;
        setPromoLoading(true);
        setPromoError(null);
        try {
            const baseSelectedFare = (tierPrices[selectedTier] || 27.00) + (intermediateStops.length * 3.00);
            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            const res = await fetch("/api/promos/validate", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    code: promoInput.trim(),
                    fare: baseSelectedFare,
                    rideCategory: selectedTier,
                    phone: bookingData.paymentPhone || user?.phone
                })
            });
            const data = await res.json();
            if (data.valid) {
                setAppliedPromo({
                    code: data.code,
                    discountAmount: data.discountAmount,
                    discountValue: data.discountValue,
                    discountType: data.discountType,
                    message: data.message
                });
                setPromoError(null);
            } else {
                setPromoError(data.error || "Invalid promo code.");
            }
        } catch (err: any) {
            setPromoError("Failed to validate promo code. Please try again.");
        } finally {
            setPromoLoading(false);
        }
    };

    const handleRemovePromo = () => {
        setAppliedPromo(null);
        setPromoInput("");
        setPromoError(null);
    };

    const handleAddMidTripStop = async () => {
        if (!activeRide || !midTripStopAddress.trim()) return;
        setAddingMidTripStop(true);
        try {
            // Geocode the stop address
            let stopCoords: { lat: number; lng: number } | null = null;
            try {
                const geo = await locationProvider.geocode(midTripStopAddress.trim());
                if (geo && geo.lat && geo.lng) {
                    stopCoords = { lat: Number(geo.lat), lng: Number(geo.lng) };
                }
            } catch { }

            if (!stopCoords) {
                stopCoords = {
                    lat: (Number(activeRide.originLat || 6.3156) + Number(activeRide.destLat || 6.3000)) / 2,
                    lng: (Number(activeRide.originLng || -10.8074) + Number(activeRide.destLng || -10.7900)) / 2,
                };
            }

            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            const res = await fetch(`/api/rides/${activeRide.id}/stops`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    address: midTripStopAddress.trim(),
                    lat: stopCoords.lat,
                    lng: stopCoords.lng
                })
            });
            if (res.ok) {
                const data = await res.json();
                setActiveRide(data.ride);
                setIsMidTripAddOpen(false);
                setMidTripStopAddress("");
            } else {
                const err = await res.json();
                alert(err.error || "Failed to add stop mid-trip");
            }
        } catch (e: any) {
            alert(e.message || "Failed to add stop");
        } finally {
            setAddingMidTripStop(false);
        }
    };

    const handleStopSharing = async () => {
        if (!activeRide) return;
        if (!confirm("Stop live trip sharing? Link holders will no longer be able to track this ride.")) return;
        setStoppingShare(true);
        try {
            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            const res = await fetch(`/api/rides/${activeRide.id}/share`, {
                method: "DELETE",
                headers: {
                    ...(token ? { Authorization: `Bearer ${token}` } : {})
                }
            });
            if (res.ok) {
                setActiveRide((prev: any) => ({ ...prev, isSharingActive: false }));
                alert("Live trip sharing has been stopped.");
            }
        } catch (e) {
            console.error("Stop sharing error:", e);
        } finally {
            setStoppingShare(false);
        }
    };

    const handleBookRide = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!bookingData.pickup || !bookingData.destination) {
            alert("Please enter both pickup and destination.");
            return;
        }

        setBookingLoading(true);

        try {
            // Determine accurate customer pickup GPS coordinates
            let originLat = userCoordinates.lat;
            let originLng = userCoordinates.lng;

            if (customerPickupGps) {
                originLat = customerPickupGps.lat;
                originLng = customerPickupGps.lng;
            } else if (
                bookingData.pickup.toLowerCase().includes("current") ||
                bookingData.pickup.toLowerCase().includes("location") ||
                bookingData.pickup.toLowerCase().includes("gps")
            ) {
                originLat = userCoordinates.lat;
                originLng = userCoordinates.lng;
            } else {
                const geocoded = await geocodeAddress(bookingData.pickup);
                if (geocoded && geocoded.lat && geocoded.lng) {
                    originLat = geocoded.lat;
                    originLng = geocoded.lng;
                } else {
                    originLat = userCoordinates.lat;
                    originLng = userCoordinates.lng;
                }
            }

            const destCoords = customerDestGps || (await geocodeAddress(bookingData.destination)) || { lat: 6.3000, lng: -10.7900 };

            const baseSelectedFare = (tierPrices[selectedTier] || 27.00) + (intermediateStops.length * 3.00);
            const finalFare = Math.max(0, baseSelectedFare - (appliedPromo?.discountAmount || 0));
            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;

            const res = await fetch("/api/rides", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(token ? { "Authorization": `Bearer ${token}` } : {})
                },
                body: JSON.stringify({
                    riderId: user?.id,
                    originAddress: bookingData.pickup,
                    destAddress: bookingData.destination,
                    originLat: Number(originLat),
                    originLng: Number(originLng),
                    destLat: Number(destCoords.lat),
                    destLng: Number(destCoords.lng),
                    vehicleType: "Car",
                    rideCategory: selectedTier,
                    paymentMethod: bookingData.paymentMethod,
                    customerPaymentPhone: bookingData.paymentPhone || user?.phone || "+231 88 123 4567",
                    driverId: selectedDriver ? selectedDriver.id : undefined,
                    fare: finalFare,
                    stops: intermediateStops.filter(s => s.address.trim().length > 0),
                    promoCode: appliedPromo?.code,
                    discountAmount: appliedPromo?.discountAmount,
                    // ❄️ Ride Comfort Preferences
                    acPreference: ridePreferences.acMode,
                    atmospherePreference: ridePreferences.rideAtmosphere,
                    luggageAssistance: ridePreferences.luggageAssistance,
                    notes: [
                        ridePreferences.acMode === "AC_ON" ? "❄️ AC On Please" : ridePreferences.acMode === "WINDOWS_DOWN" ? "🌬️ Windows Down" : "",
                        ridePreferences.rideAtmosphere === "QUIET" ? "🤫 Quiet Ride" : "",
                        ridePreferences.luggageAssistance ? "🧳 Needs Luggage Assistance" : ""
                    ].filter(Boolean).join(" · ") || undefined
                })
            });

            if (res.ok) {
                const newRide = await res.json();
                prevRideRef.current = newRide;
                setActiveRide(newRide);
                // Persist so page refresh doesn't lose the active ride
                try { if (newRide?.id) localStorage.setItem("africab_active_ride_id", newRide.id); } catch { }
                try {
                    const ch = new BroadcastChannel("africab_dispatch");
                    ch.postMessage({ type: "RIDE_REQUESTED", rideId: newRide?.id, driverId: newRide?.driverId });
                    ch.close();
                } catch { }
            } else {
                const error = await res.json().catch(() => ({}));
                try {
                    const guestRes = await fetch("/api/rides/guest", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            pickup: bookingData.pickup,
                            destination: bookingData.destination,
                            originLat: Number(originLat),
                            originLng: Number(originLng),
                            destLat: Number(destCoords.lat),
                            destLng: Number(destCoords.lng),
                            vehicleType: "Car",
                            rideCategory: selectedTier,
                            payment: bookingData.paymentMethod,
                            guestName: user?.name || "Rider",
                            phone: bookingData.paymentPhone || user?.phone || "0880000000",
                            driverId: selectedDriver ? selectedDriver.id : undefined,
                            fare: finalFare
                        })
                    });
                    if (guestRes.ok) {
                        const guestRide = await guestRes.json();
                        prevRideRef.current = guestRide;
                        setActiveRide(guestRide);
                        try { if (guestRide?.id) localStorage.setItem("africab_active_ride_id", guestRide.id); } catch { }
                        try {
                            const ch = new BroadcastChannel("africab_dispatch");
                            ch.postMessage({ type: "RIDE_REQUESTED", rideId: guestRide?.id, driverId: guestRide?.driverId });
                            ch.close();
                        } catch { }
                        return;
                    }
                } catch { }
                alert(error.error || "Failed to book ride");
            }
        } catch (error: any) {
            alert(error.message || "An error occurred while booking.");
        } finally {
            setBookingLoading(false);
        }
    };

    const handleCancelRide = async () => {
        if (!activeRide || cancellingRide) return;
        const isInProgress = activeRide.status === "IN_PROGRESS" || Boolean(activeRide.startedAt);
        const confirmMsg = isInProgress
            ? "Cancel ride in progress? A cancellation fee for distance travelled will apply and require settlement."
            : "Are you sure you want to cancel this ride?";
        if (!confirm(confirmMsg)) return;

        setCancellingRide(true);
        const reason = isInProgress ? "Cancelled mid-trip by customer" : "Cancelled by customer";

        const clearCancelledState = () => {
            setActiveRide(null);
            setLiveDriverPos(null);
            prevRideRef.current = null;
            try { localStorage.removeItem("africab_active_ride_id"); } catch { }
            fetchRides();
        };

        try {
            const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
            if (token) {
                const res = await fetch(`/api/rides/${activeRide.id}/cancel`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${token}`
                    },
                    body: JSON.stringify({
                        reason,
                        cancelledBy: "RIDER"
                    })
                });

                if (res.ok) {
                    const data = await res.json();
                    if (data.requiresPayment) {
                        setPaymentModalFare(data.cancellationFare);
                        setPaymentModalMode("CANCELLATION_AFTER_START");
                        setPaymentModalReason("Trip cancelled mid-journey");
                        setShowPaymentModal(true);
                        if (data.ride) {
                            prevRideRef.current = data.ride;
                            setActiveRide(data.ride);
                        }
                    } else {
                        clearCancelledState();
                    }
                    return;
                }

                // Fallback to PATCH /api/rides when still authenticated
                if (res.status !== 401) {
                    const patchRes = await fetch("/api/rides", {
                        method: "PATCH",
                        headers: {
                            "Content-Type": "application/json",
                            "Authorization": `Bearer ${token}`
                        },
                        body: JSON.stringify({
                            id: activeRide.id,
                            status: "CANCELLED",
                            cancelledBy: "RIDER",
                            reason
                        })
                    });
                    if (patchRes.ok) {
                        clearCancelledState();
                        return;
                    }
                }
            }

            // Fallback to guest cancel endpoint if token was missing/expired or ride used guest fallback
            const guestCancelRes = await fetch("/api/rides/guest", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    rideId: activeRide.id,
                    status: "CANCELLED",
                    reason
                })
            });

            if (guestCancelRes.ok || guestCancelRes.status === 404) {
                clearCancelledState();
            } else {
                const errData = await guestCancelRes.json().catch(() => ({}));
                alert(errData.error || "Unable to cancel this ride right now. Please try again.");
            }
        } catch (e) {
            console.error("Cancel ride error", e);
            alert("Network error while cancelling ride. Please try again.");
        } finally {
            setCancellingRide(false);
        }
    };

    const handleSendMessage = (e: React.FormEvent) => {
        e.preventDefault();
        if (!chatInput.trim()) return;
        setChatMessages(prev => [...prev, { sender: "user", text: chatInput, time: "Just now" }]);
        setChatInput("");
    };

    // Construct Markers for Map
    const mapMarkers: any[] = [];
    if (activeRide) {
        // Use live position from SSE/polling if available; fall back to ride object
        const driverLat = liveDriverPos?.lat ?? (activeRide.driver?.currentLat ? Number(activeRide.driver.currentLat) : undefined);
        const driverLng = liveDriverPos?.lng ?? (activeRide.driver?.currentLng ? Number(activeRide.driver.currentLng) : undefined);
        const driverHeading = liveDriverPos?.heading ?? activeRide.driver?.heading ?? 0;

        if (driverLat && driverLng && ["ASSIGNED", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"].includes(activeRide.status)) {
            mapMarkers.push({
                id: "assigned_driver",
                lat: driverLat,
                lng: driverLng,
                title: activeRide.driver?.user?.name || activeRide.driver?.name || "Assigned Driver",
                subtitle: activeRide.status === "ARRIVED" 
                    ? "Driver Arrived at Pickup" 
                    : activeRide.status === "IN_PROGRESS" 
                        ? "Heading to Destination" 
                        : "Approaching Pickup",
                type: "ASSIGNED_DRIVER",
                vehicleType: activeRide.driver?.vehicleType || "Car",
                heading: driverHeading,
                rating: activeRide.driver?.rating || 4.9,
                etaText: activeRide.eta ? `${activeRide.eta} min` : undefined,
            });
        }

        // Customer Live Blue GPS Dot (WhatsApp-style device position)
        if (customerLiveCoords && activeRide.status !== "IN_PROGRESS") {
            mapMarkers.push({
                id: "customer_live_gps",
                lat: customerLiveCoords.lat,
                lng: customerLiveCoords.lng,
                title: "Your Live Device GPS",
                subtitle: locationAccuracy ? `Accurate to ±${locationAccuracy}m` : "Live device location",
                type: "MY_LOCATION",
            });
        }

        // Pickup Marker
        mapMarkers.push({
            id: "pickup",
            lat: Number(activeRide.originLat) || Number(userCoordinates.lat) || 6.3156,
            lng: Number(activeRide.originLng) || Number(userCoordinates.lng) || -10.8074,
            title: "Pick up Location",
            subtitle: activeRide.originAddress,
            type: "PICKUP",
            etaText: activeRide.eta ? `${activeRide.eta} min` : undefined,
        });

        // Intermediate Stop Markers
        if (activeRide.stops && Array.isArray(activeRide.stops)) {
            activeRide.stops.forEach((stop: any, idx: number) => {
                if (stop.lat && stop.lng) {
                    mapMarkers.push({
                        id: `stop_${stop.id || idx}`,
                        lat: Number(stop.lat),
                        lng: Number(stop.lng),
                        title: `Stop ${stop.sequence || idx + 1}`,
                        subtitle: stop.address,
                        type: "STOP",
                        order: stop.sequence || idx + 1,
                        completed: stop.status === "COMPLETED",
                    });
                }
            });
        }

        // Final Destination Marker
        mapMarkers.push({
            id: "dest",
            lat: Number(activeRide.destLat) || 6.3000,
            lng: Number(activeRide.destLng) || -10.7900,
            title: "Final Destination",
            subtitle: activeRide.destAddress,
            type: "DESTINATION",
        });
    } else {
        const closestDriverEta = nearbyDrivers.length > 0 ? nearbyDrivers[0].formattedEta : undefined;

        mapMarkers.push({
            id: "my_location",
            lat: customerPickupGps ? customerPickupGps.lat : userCoordinates.lat,
            lng: customerPickupGps ? customerPickupGps.lng : userCoordinates.lng,
            title: "Your Pickup Location",
            subtitle: bookingData.pickup,
            type: "PICKUP",
            etaText: closestDriverEta,
        });

        if (customerLiveCoords) {
            mapMarkers.push({
                id: "my_live_gps",
                lat: customerLiveCoords.lat,
                lng: customerLiveCoords.lng,
                title: "Your Live Device GPS",
                subtitle: locationAccuracy ? `Accurate to ±${locationAccuracy}m` : "Live GPS signal",
                type: "MY_LOCATION",
            });
        }

        if (customerDestGps) {
            mapMarkers.push({
                id: "preview_dest",
                lat: customerDestGps.lat,
                lng: customerDestGps.lng,
                title: "Destination",
                subtitle: bookingData.destination,
                type: "DESTINATION",
            });
        }

        nearbyDrivers.forEach((driver) => {
            mapMarkers.push({
                id: `driver_${driver.id}`,
                lat: driver.lat,
                lng: driver.lng,
                title: driver.name,
                subtitle: `${driver.vehicleColor || ""} ${driver.vehicleModel || "Sedan"}`,
                licensePlate: driver.licensePlate || undefined,
                rating: driver.rating,
                distanceText: driver.formattedDistance,
                etaText: driver.formattedEta,
                type: "AVAILABLE_DRIVER",
                vehicleType: driver.vehicleType || "Car",
                heading: driver.heading !== undefined && driver.heading !== null ? driver.heading : 0,
            });
        });
    }

    // Dynamic driver distance & ETA calculation — uses live position first
    const driverCurrentLat = liveDriverPos?.lat ?? (activeRide?.driver?.currentLat ? Number(activeRide.driver.currentLat) : undefined);
    const driverCurrentLng = liveDriverPos?.lng ?? (activeRide?.driver?.currentLng ? Number(activeRide.driver.currentLng) : undefined);
    const driverNav = (activeRide && driverCurrentLat && driverCurrentLng)
        ? (activeRide.status === "IN_PROGRESS"
            ? getDistanceAndEta(driverCurrentLat, driverCurrentLng, Number(activeRide.destLat), Number(activeRide.destLng))
            : getDistanceAndEta(driverCurrentLat, driverCurrentLng, Number(activeRide.originLat), Number(activeRide.originLng)))
        : null;

    // Construct Routes
    const mapRoutes: any[] = [];
    if (activeRide) {
        const pickupPoint: [number, number] = [
            Number(activeRide.originLat) || userCoordinates.lat,
            Number(activeRide.originLng) || userCoordinates.lng,
        ];
        const destPoint: [number, number] = [
            Number(activeRide.destLat) || 6.3000,
            Number(activeRide.destLng) || -10.7900,
        ];
        const incompleteStopPoints: [number, number][] = (activeRide.stops && Array.isArray(activeRide.stops))
            ? activeRide.stops
                .filter((st: any) => st.lat && st.lng && st.status !== "COMPLETED")
                .map((st: any) => [Number(st.lat), Number(st.lng)] as [number, number])
            : [];

        if (activeRide.status === "IN_PROGRESS") {
            // Once trip has started: live driver position -> remaining stops -> drop-off destination
            const liveStart: [number, number] = (driverCurrentLat && driverCurrentLng)
                ? [driverCurrentLat, driverCurrentLng]
                : pickupPoint;
            mapRoutes.push(...buildSegmentedRoutes("driver-to-dest-live", liveStart, incompleteStopPoints, destPoint, "#2563eb"));
        } else {
            // Waiting for pickup / driver en-route: live driver -> customer pickup
            if (["ASSIGNED", "ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(activeRide.status) && driverCurrentLat && driverCurrentLng) {
                mapRoutes.push({
                    id: "driver-to-pickup-route",
                    origin: [driverCurrentLat, driverCurrentLng] as [number, number],
                    destination: pickupPoint,
                    color: "#059669",
                });
            }

            // Preview planned route from pickup to drop-off destination (dashed while waiting for pickup)
            mapRoutes.push(...buildSegmentedRoutes("planned-trip-preview", pickupPoint, incompleteStopPoints, destPoint, "#64748b", true));
        }
    } else if (customerDestGps) {
        const originPoint: [number, number] = [
            customerPickupGps ? customerPickupGps.lat : userCoordinates.lat,
            customerPickupGps ? customerPickupGps.lng : userCoordinates.lng,
        ];
        const previewWaypoints = intermediateStops
            .filter((st) => st.lat && st.lng)
            .map((st) => [Number(st.lat), Number(st.lng)] as [number, number]);
        mapRoutes.push(...buildSegmentedRoutes("booking-preview-route", originPoint, previewWaypoints, [customerDestGps.lat, customerDestGps.lng], "#0f172a"));
    }

    return (
        <div className="min-h-screen bg-white text-slate-900 flex flex-col font-sans">
            {/* Top Navigation & Status Bar */}
            <header className="border-b border-slate-100 bg-white sticky top-0 z-40 px-4 sm:px-6 py-3 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <div className="relative w-10 h-10 rounded-2xl bg-amber-400 p-1 flex items-center justify-center shadow-sm overflow-hidden">
                        <Image
                            src="/africab-logo.png"
                            alt="AfriCab Logo"
                            width={40}
                            height={40}
                            className="w-full h-full object-contain"
                            priority
                        />
                    </div>
                    <div>
                        <h1 className="text-base font-black text-slate-950 tracking-tight leading-tight flex items-center gap-1.5">
                            AfriCab <span className="text-[10px] uppercase font-bold tracking-widest text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">Live</span>
                        </h1>
                        <p className="text-[11px] text-slate-500 font-medium">Anytime, anywhere</p>
                    </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                    <button
                        type="button"
                        onClick={() => {
                            setHistoryDefaultTab("HISTORY");
                            setIsHistoryModalOpen(true);
                        }}
                        className="text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-full flex items-center gap-1.5 transition-colors"
                    >
                        📜 Trips &amp; History
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setSavedPlacesTarget("destination");
                            setIsSavedPlacesModalOpen(true);
                        }}
                        className="text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-full flex items-center gap-1.5 transition-colors"
                    >
                        📍 Saved Places
                    </button>
                    <span className="text-xs font-bold text-slate-700 bg-slate-100 px-3 py-1.5 rounded-full flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                        {nearbyDrivers.length > 0 ? `${nearbyDrivers.length} Cars Nearby` : "Monrovia Fleet Active"}
                    </span>
                </div>
            </header>

            {/* Main Interactive Screen */}
            <main className="flex-1 relative flex flex-col md:flex-row min-h-[calc(100vh-65px)]">
                {/* Left/Main Side: Interactive Map Visual */}
                <div className="flex-1 w-full h-[380px] md:h-full md:min-h-[calc(100vh-65px)] relative z-0 bg-slate-100">
                    <Map
                        fullScreen={false}
                        center={activeRide ? [Number(activeRide.originLat) || userCoordinates.lat, Number(activeRide.originLng) || userCoordinates.lng] : [userCoordinates.lat, userCoordinates.lng]}
                        zoom={13}
                        onRouteCalculated={handleRouteCalculated}
                        markers={mapMarkers}
                        routes={mapRoutes}
                    />

                    {/* Floating Back / Home Button */}
                    <div className="absolute top-4 left-4 z-10">
                        <button
                            type="button"
                            onClick={() => window.location.href = "/"}
                            className="w-11 h-11 rounded-full bg-white text-slate-900 shadow-lg flex items-center justify-center border border-slate-100 hover:bg-slate-50 transition-all"
                        >
                            <span className="text-lg font-black">←</span>
                        </button>
                    </div>
                </div>

                {/* Right Side: Clean White Bottom/Side Sheet (Exact Design from Reference Photos) */}
                <div className="w-full md:w-[480px] lg:w-[520px] bg-white border-t md:border-t-0 md:border-l border-slate-200 z-10 flex flex-col justify-between shadow-2xl p-5 sm:p-7 overflow-y-auto">

                    {/* CASE 1: Ride Completed -> Show Official Receipt as Full-Screen Modal */}
                    {activeRide && activeRide.status === "COMPLETED" && (
                        <div
                            className="fixed inset-0 z-[300] bg-slate-900/70 backdrop-blur-sm overflow-y-auto flex"
                            onClick={(e) => {
                                if (e.target === e.currentTarget) {
                                    markReceiptDismissed(activeRide.id);
                                    try { localStorage.removeItem("africab_active_ride_id"); } catch {}
                                    prevRideRef.current = null;
                                    setActiveRide(null);
                                }
                            }}
                        >
                            <div className="w-full max-w-xl mx-auto my-6 px-4">
                                <RideReceipt
                                    ride={activeRide}
                                    role="CUSTOMER"
                                    onClose={() => {
                                        markReceiptDismissed(activeRide.id);
                                        try { localStorage.removeItem("africab_active_ride_id"); } catch {}
                                        prevRideRef.current = null;
                                        setActiveRide(null);
                                    }}
                                    onSubmitRating={handleSubmitRating}
                                    ratingSubmitted={ratingSubmitted}
                                    onReportLostItem={(r) => {
                                        setLostItemRide(r);
                                        setIsLostItemModalOpen(true);
                                    }}
                                />
                            </div>
                        </div>
                    )}

                    {/* CASE 2: Active Ride Tracking */}
                    <CustomerRideAlertBanner
                        banner={customerAlerts.banner}
                        onDismiss={customerAlerts.dismissBanner}
                        audioUnlocked={customerAlerts.audioUnlocked}
                        blockedKind={customerAlerts.blockedKind}
                        hasActiveRide={Boolean(activeRide && activeRide.status !== "COMPLETED" && activeRide.status !== "CANCELLED")}
                        onEnableAudio={customerAlerts.enableAudioAndNotifications}
                    />
                    {activeRide && activeRide.status !== "COMPLETED" && (
                        <div className="space-y-4">
                            {/* Top Drag Handle */}
                            <div className="w-12 h-1.5 bg-slate-200 rounded-full mx-auto -mt-2" />

                            {/* REQUESTED / AWAITING_CONFIRMATION: Searching for Driver */}
                            {(activeRide.status === "REQUESTED" || activeRide.status === "AWAITING_CONFIRMATION") && (
                                <div className="flex flex-col items-center justify-center text-center space-y-4 py-6">
                                    <div className="relative">
                                        <div className="w-20 h-20 rounded-full bg-amber-50 border-4 border-amber-400 flex items-center justify-center">
                                            <Radio size={32} className="text-amber-500 animate-pulse" />
                                        </div>
                                        <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-emerald-500 border-2 border-white flex items-center justify-center">
                                            <span className="w-2 h-2 rounded-full bg-white animate-ping absolute" />
                                            <span className="w-2 h-2 rounded-full bg-white" />
                                        </span>
                                    </div>
                                    <div>
                                        <h2 className="text-xl font-black text-slate-950 tracking-tight">
                                            {activeRide.status === "AWAITING_CONFIRMATION" ? "Dispatch Reviewing Fare & Driver" : "Searching for Your Driver"}
                                        </h2>
                                        <p className="text-sm text-slate-500 font-medium mt-1">Broadcasting to the AfriCab network…</p>
                                    </div>
                                    <div className="w-full bg-slate-50 border border-slate-100 rounded-2xl p-4 text-left space-y-2">
                                        <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                                            <MapPin size={14} className="text-slate-800" />
                                            <span className="truncate">{activeRide.originAddress}</span>
                                        </div>
                                        <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                                            <Navigation size={14} className="text-slate-800" />
                                            <span className="truncate">{activeRide.destAddress}</span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={cancellingRide}
                                        onClick={handleCancelRide}
                                        className="w-full py-3.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
                                    >
                                        <X size={15} /> {cancellingRide ? "Cancelling..." : "Cancel Request"}
                                    </button>
                                </div>
                            )}

                            {/* ASSIGNED / PENDING: Waiting for Driver to Accept */}
                            {(activeRide.status === "ASSIGNED" || activeRide.status === "PENDING") && (
                                <div className="flex flex-col items-center justify-center text-center space-y-4 py-6">
                                    <div className="relative">
                                        <div className="w-20 h-20 rounded-full bg-emerald-50 border-4 border-emerald-400 flex items-center justify-center">
                                            <Car size={32} className="text-emerald-600 animate-pulse" />
                                        </div>
                                        <span className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-emerald-500 border-2 border-white flex items-center justify-center">
                                            <span className="w-2 h-2 rounded-full bg-white animate-ping absolute" />
                                            <span className="w-2 h-2 rounded-full bg-white" />
                                        </span>
                                    </div>
                                    <div>
                                        <h2 className="text-xl font-black text-slate-950 tracking-tight">Driver Notified · Awaiting Acceptance</h2>
                                        <p className="text-sm text-slate-500 font-medium mt-1">
                                            Connecting with {activeRide.driver?.user?.name || "your assigned driver"}…
                                        </p>
                                    </div>
                                    {activeRide.driver && (
                                        <div className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left flex items-center gap-3">
                                            <div className="w-12 h-12 rounded-xl bg-slate-900 text-white flex items-center justify-center font-black text-lg shrink-0">
                                                {activeRide.driver.user?.name?.charAt(0) || "D"}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <h4 className="font-black text-slate-900 text-sm truncate">{activeRide.driver.user?.name || "Driver Partner"}</h4>
                                                <p className="text-xs text-slate-500">{activeRide.driver.vehicleColor || ""} {activeRide.driver.vehicleModel || "Vehicle"} • Plate: {activeRide.driver.licensePlate || "Verified"}</p>
                                            </div>
                                            <span className="text-xs font-bold px-2 py-1 bg-amber-100 text-amber-800 rounded-lg">Alert Sent</span>
                                        </div>
                                    )}
                                    <div className="w-full bg-slate-50 border border-slate-100 rounded-2xl p-4 text-left space-y-2">
                                        <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                                            <MapPin size={14} className="text-slate-800" />
                                            <span className="truncate">{activeRide.originAddress}</span>
                                        </div>
                                        <div className="flex items-center gap-2 text-xs font-bold text-slate-600">
                                            <Navigation size={14} className="text-slate-800" />
                                            <span className="truncate">{activeRide.destAddress}</span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={cancellingRide}
                                        onClick={handleCancelRide}
                                        className="w-full py-3.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
                                    >
                                        <X size={15} /> {cancellingRide ? "Cancelling..." : "Cancel Request"}
                                    </button>
                                </div>
                            )}

                            {/* ACCEPTED / EN_ROUTE: Driver en route to pickup */}
                            {(activeRide.status === "ACCEPTED" || activeRide.status === "EN_ROUTE") && (
                                <>
                                    {/* Status Banner */}
                                    <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <span className="relative flex h-3 w-3 shrink-0">
                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                                            <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
                                        </span>
                                        <div className="min-w-0">
                                            <p className="text-sm font-black text-emerald-800 leading-tight">Driver Accepted — On the Way!</p>
                                            <p className="text-xs text-emerald-700 font-medium mt-0.5">
                                                {activeRide.driver?.user?.name || "Your driver"} is heading to your pickup
                                                {driverNav ? ` · ${driverNav.formattedDistance} · ETA ${driverNav.formattedEta}` : ""}
                                            </p>
                                        </div>
                                    </div>

                                    {/* Vehicle Header */}
                                    <div className="flex items-start justify-between gap-4">
                                        <div className="space-y-1">
                                            <h2 className="text-2xl font-black text-slate-950 tracking-tight leading-tight">
                                                {activeRide.driver?.vehicleColor || "AfriCab"} {activeRide.driver?.vehicleModel || "Sedan"}
                                            </h2>
                                            <p className="text-sm font-semibold text-emerald-700">
                                                {driverNav ? `${driverNav.formattedDistance} · arrives in ${driverNav.formattedEta}` : "Heading to pickup…"}
                                            </p>
                                            <div className="pt-1">
                                                <span className="inline-block font-mono font-black text-sm text-slate-900 border-2 border-slate-900 px-3 py-1 rounded-xl tracking-wider">
                                                    {activeRide.driver?.licensePlate || "Verified"}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="w-32 h-20 relative shrink-0">
                                            <Image src="/assets/cars/black_sedan.jpg" alt="Vehicle" fill className="object-contain" priority />
                                        </div>
                                    </div>
                                </>
                            )}

                            {/* ARRIVED: Driver at pickup */}
                            {activeRide.status === "ARRIVED" && (
                                <>
                                    <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <span className="text-2xl">🚖</span>
                                        <div>
                                            <p className="text-sm font-black text-amber-900 leading-tight">Driver Has Arrived!</p>
                                            <p className="text-xs text-amber-800 font-medium mt-0.5">
                                                {activeRide.driver?.user?.name || "Your driver"} is waiting at your pickup point.
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-start justify-between gap-4">
                                        <div className="space-y-1">
                                            <h2 className="text-2xl font-black text-slate-950 tracking-tight leading-tight">
                                                {activeRide.driver?.vehicleColor || "AfriCab"} {activeRide.driver?.vehicleModel || "Sedan"}
                                            </h2>
                                            <p className="text-sm font-semibold text-amber-700">Waiting at pickup location</p>
                                            <div className="pt-1">
                                                <span className="inline-block font-mono font-black text-sm text-slate-900 border-2 border-slate-900 px-3 py-1 rounded-xl tracking-wider">
                                                    {activeRide.driver?.licensePlate || "Verified"}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="w-32 h-20 relative shrink-0">
                                            <Image src="/assets/cars/black_sedan.jpg" alt="Vehicle" fill className="object-contain" priority />
                                        </div>
                                    </div>
                                </>
                            )}

                            {/* IN_PROGRESS: Trip underway */}
                            {activeRide.status === "IN_PROGRESS" && (
                                <>
                                    <div className="bg-blue-50 border border-blue-200 rounded-2xl px-4 py-3 flex items-center gap-3">
                                        <span className="text-2xl">🛣️</span>
                                        <div>
                                            <p className="text-sm font-black text-blue-900 leading-tight">Trip In Progress — Safe Journey!</p>
                                            <p className="text-xs text-blue-800 font-medium mt-0.5">
                                                {driverNav ? `${driverNav.formattedDistance} to destination · ETA ${driverNav.formattedEta}` : "En route to your destination"}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-start justify-between gap-4">
                                        <div className="space-y-1">
                                            <h2 className="text-2xl font-black text-slate-950 tracking-tight leading-tight">
                                                {activeRide.driver?.vehicleColor || "AfriCab"} {activeRide.driver?.vehicleModel || "Sedan"}
                                            </h2>
                                            <p className="text-sm font-semibold text-blue-700">
                                                {driverNav ? `ETA ${driverNav.formattedEta} · ${driverNav.formattedDistance} remaining` : "Heading to destination…"}
                                            </p>
                                            <div className="pt-1">
                                                <span className="inline-block font-mono font-black text-sm text-slate-900 border-2 border-slate-900 px-3 py-1 rounded-xl tracking-wider">
                                                    {activeRide.driver?.licensePlate || "Verified"}
                                                </span>
                                            </div>
                                        </div>
                                        <div className="w-32 h-20 relative shrink-0">
                                            <Image src="/assets/cars/black_sedan.jpg" alt="Vehicle" fill className="object-contain" priority />
                                        </div>
                                    </div>
                                </>
                            )}

                            {/* Driver Profile Row (shown for all non-REQUESTED statuses) */}
                            {activeRide.status !== "REQUESTED" && (
                                <div className="flex items-center justify-between p-3.5 bg-slate-50 rounded-2xl border border-slate-100">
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
                                        <div>
                                            <h3 className="text-base font-black text-slate-950">
                                                {activeRide.driver?.user?.name || "AfriCab Driver"}
                                            </h3>
                                            <div className="flex items-center gap-1 text-xs font-bold text-amber-500">
                                                <Star size={13} className="fill-amber-400 text-amber-400" />
                                                <span>{activeRide.driver?.rating ? activeRide.driver.rating.toFixed(1) : "5.0"}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setShowChatModal(true)}
                                            className="w-11 h-11 rounded-2xl bg-slate-900 text-white flex items-center justify-center hover:bg-slate-800 transition-colors shadow-sm"
                                        >
                                            <MessageSquare size={18} />
                                        </button>
                                        <a
                                            href={`tel:${activeRide.driver?.user?.phone || "+231880123456"}`}
                                            className="w-11 h-11 rounded-2xl bg-white border border-slate-200 text-slate-900 flex items-center justify-center hover:bg-slate-100 transition-colors shadow-sm"
                                        >
                                            <Phone size={18} />
                                        </a>
                                    </div>
                                </div>
                            )}

                            <div className="border-t border-slate-100" />

                            {/* Trip Route Details & Stops */}
                            <div className="space-y-3">
                                {/* Pickup */}
                                <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-start gap-3 min-w-0 flex-1">
                                        <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                                            <MapPin size={15} className="text-slate-800" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <span className="text-[11px] font-bold text-slate-400 uppercase block">Pick up</span>
                                            <p className="text-sm font-bold text-slate-900 truncate">{activeRide.originAddress}</p>
                                        </div>
                                    </div>
                                </div>

                                {/* Intermediate Stops (Multi-Stop View) */}
                                {activeRide.stops && activeRide.stops.map((st: any) => (
                                    <div key={st.id} className="flex items-center justify-between gap-3 pl-3 border-l-2 border-dashed border-slate-200">
                                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                            <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-800 text-[10px] font-black flex items-center justify-center shrink-0 mt-0.5">
                                                {st.sequence}
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[10px] font-bold text-slate-400 uppercase">Stop {st.sequence}</span>
                                                    <span className={`text-[9px] px-1.5 py-0.2 rounded font-mono font-bold ${st.status === "COMPLETED" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                                                        }`}>
                                                        {st.status}
                                                    </span>
                                                </div>
                                                <p className="text-xs font-bold text-slate-800 truncate">{st.address}</p>
                                            </div>
                                        </div>
                                    </div>
                                ))}

                                {/* Add Stop Mid-Trip Button */}
                                {activeRide.status !== "COMPLETED" && activeRide.status !== "CANCELLED" && (
                                    <div className="pt-1">
                                        {isMidTripAddOpen ? (
                                            <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                                                <div className="flex items-center justify-between">
                                                    <span className="text-[11px] font-bold text-slate-700">Add Intermediate Stop (+ $2.50)</span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setIsMidTripAddOpen(false)}
                                                        className="text-[11px] text-slate-400 hover:text-slate-600"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                                <input
                                                    type="text"
                                                    value={midTripStopAddress}
                                                    onChange={(e) => setMidTripStopAddress(e.target.value)}
                                                    placeholder="Enter stop address (e.g. Total Gas Station, 12th St)..."
                                                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none text-slate-900"
                                                />
                                                <button
                                                    type="button"
                                                    disabled={addingMidTripStop || !midTripStopAddress.trim()}
                                                    onClick={handleAddMidTripStop}
                                                    className="w-full py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50"
                                                >
                                                    {addingMidTripStop ? "Adding Stop..." : "Confirm & Update Driver Route"}
                                                </button>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setChangeDestInitialTab("ADD_STOP");
                                                    setShowChangeDestModal(true);
                                                }}
                                                className="w-full py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-dashed border-slate-300 cursor-pointer"
                                            >
                                                <Plus size={13} /> Add Stop Mid-Trip (+ $2.50)
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* Destination */}
                                <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-start gap-3 min-w-0 flex-1">
                                        <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                                            <Navigation size={15} className="text-slate-800" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <span className="text-[11px] font-bold text-slate-400 uppercase block">Final Destination</span>
                                            <p className="text-sm font-bold text-slate-900 truncate">{activeRide.destAddress}</p>
                                        </div>
                                    </div>
                                    {activeRide.status !== "COMPLETED" && activeRide.status !== "CANCELLED" && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setChangeDestInitialTab("DESTINATION");
                                                setShowChangeDestModal(true);
                                            }}
                                            className="px-2.5 py-1.5 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-bold flex items-center gap-1 transition-colors shrink-0 cursor-pointer"
                                        >
                                            <Edit2 size={12} /> Change
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Action Required: Payment Awaiting Passenger Banner */}
                            {activeRide.paymentAwaitingPassenger && (
                                <div className="p-4 bg-emerald-600 text-white rounded-2xl shadow-lg shadow-emerald-600/20 flex items-center justify-between gap-3 animate-pulse">
                                    <div>
                                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-200">Action Required</div>
                                        <div className="text-sm font-bold">Ride Ending • Settle Fare</div>
                                        <div className="text-xs text-white/90">{formatDual(activeRide.fare || 25.0)}</div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPaymentModalFare(activeRide.fare);
                                            setPaymentModalMode(activeRide.cancelledAfterStart ? "CANCELLATION_AFTER_START" : "COMPLETION");
                                            setShowPaymentModal(true);
                                        }}
                                        className="px-4 py-2 bg-white text-emerald-800 rounded-xl font-black text-xs hover:bg-emerald-50 shadow-sm transition-all cursor-pointer"
                                    >
                                        Pay Now
                                    </button>
                                </div>
                            )}

                            <div className="border-t border-slate-100" />

                            {/* Payment Method Row */}
                            <div
                                onClick={() => {
                                    setPaymentModalFare(activeRide.fare);
                                    setPaymentModalMode(activeRide.cancelledAfterStart ? "CANCELLATION_AFTER_START" : "COMPLETION");
                                    setShowPaymentModal(true);
                                }}
                                className="flex items-center justify-between p-3.5 bg-slate-50 hover:bg-slate-100/80 cursor-pointer rounded-2xl border border-slate-100 transition-colors"
                            >
                                <div>
                                    <span className="text-[11px] font-bold text-slate-400 uppercase block">Payment &amp; Fare</span>
                                    <p className="text-sm font-black text-slate-900">
                                        {formatDual(activeRide.fare || 27.00)} • {formatPaymentMethodLabel(activeRide.paymentMethod)}
                                    </p>
                                </div>
                                <button type="button" className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center shadow-sm">
                                    <Edit2 size={14} />
                                </button>
                            </div>

                            {/* Share Live Route Row with Stop-Sharing option */}
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => setShareModalOpen(true)}
                                    className="flex-1 py-3.5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer active:scale-98"
                                >
                                    <Share2 size={15} /> Share Live Route
                                </button>
                                {activeRide.isSharingActive !== false && (
                                    <button
                                        type="button"
                                        disabled={stoppingShare}
                                        onClick={handleStopSharing}
                                        title="Stop live trip sharing with link holders"
                                        className="px-4 py-3.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl text-xs font-bold transition-all border border-slate-200"
                                    >
                                        {stoppingShare ? "Stopping..." : "Stop Sharing"}
                                    </button>
                                )}
                            </div>

                            {/* Bottom Dual Action Buttons */}
                            <div className="flex gap-3 pt-1">
                                {["PENDING", "ASSIGNED", "REQUESTED", "AWAITING_CONFIRMATION", "ACCEPTED", "EN_ROUTE", "ARRIVED"].includes(activeRide.status) ? (
                                    <button
                                        type="button"
                                        disabled={cancellingRide}
                                        onClick={handleCancelRide}
                                        className="flex-1 py-4 bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-900 rounded-2xl font-black text-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                                    >
                                        <X size={16} /> {cancellingRide ? "Cancelling..." : "Cancel ride"}
                                    </button>
                                ) : activeRide.status === "IN_PROGRESS" ? (
                                    <>
                                        <button
                                            type="button"
                                            disabled={cancellingRide}
                                            onClick={handleCancelRide}
                                            className="flex-1 py-4 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-2xl font-black text-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                                        >
                                            <X size={14} /> {cancellingRide ? "Cancelling..." : "End & Cancel Mid-Trip"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setPaymentModalFare(activeRide.fare);
                                                setPaymentModalMode("COMPLETION");
                                                setShowPaymentModal(true);
                                            }}
                                            className="flex-1 py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black text-xs shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                        >
                                            <CreditCard size={14} /> Settle Payment
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            prevRideRef.current = null;
                                            setActiveRide(null);
                                        }}
                                        className="flex-1 py-4 bg-slate-950 hover:bg-slate-900 text-white rounded-2xl font-black text-sm shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                        <Plus size={16} /> New request
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {/* CASE 3: Booking Form -> Exact Match with Image 2 */}
                    {!activeRide && (
                        <div className="space-y-6">
                            {/* Top Drag Handle */}
                            <div className="w-12 h-1.5 bg-slate-200 rounded-full mx-auto -mt-2" />

                            {/* Service Category Pills: [ Transport ] [ Taxi ] [ Delivery ] */}
                            <div className="flex gap-2">
                                {(["Transport", "Taxi", "Delivery"] as const).map((cat) => (
                                    <button
                                        key={cat}
                                        type="button"
                                        onClick={() => setServiceMode(cat)}
                                        className={cn(
                                            "flex-1 py-2.5 rounded-full text-xs font-black transition-all",
                                            serviceMode === cat
                                                ? "bg-slate-900 text-white shadow-sm"
                                                : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                                        )}
                                    >
                                        {cat}
                                    </button>
                                ))}
                            </div>

                            {/* Schedule A Ride & Saved Places Quick Action Bar */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setIsScheduleModalOpen(true)}
                                        className="flex-1 py-2.5 px-3 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-950 rounded-2xl text-xs font-black flex items-center justify-center gap-1.5 transition-all shadow-sm"
                                    >
                                        <Calendar size={14} className="text-amber-600" /> Schedule a Ride
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSavedPlacesTarget("destination");
                                            setIsSavedPlacesModalOpen(true);
                                        }}
                                        className="py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-2xl text-xs font-bold flex items-center gap-1.5 transition-all"
                                    >
                                        📍 Saved Places
                                    </button>
                                </div>

                                {/* Quick Saved Place Shortcut Chips */}
                                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                                    <span className="text-[10px] uppercase font-bold text-slate-400 shrink-0">Quick:</span>
                                    <button
                                        type="button"
                                        onClick={() => setBookingData(prev => ({ ...prev, destination: "Broad Street, Monrovia (Work)" }))}
                                        className="px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg font-bold text-slate-700 flex items-center gap-1 shrink-0"
                                    >
                                        💼 Work
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setBookingData(prev => ({ ...prev, destination: "Sinkor 24th Street (Home)" }))}
                                        className="px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg font-bold text-slate-700 flex items-center gap-1 shrink-0"
                                    >
                                        🏠 Home
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setBookingData(prev => ({ ...prev, destination: "Roberts International Airport (ROB)" }));
                                            setIsScheduleModalOpen(true);
                                        }}
                                        className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg font-bold text-blue-800 flex items-center gap-1 shrink-0"
                                    >
                                        ✈️ Airport
                                    </button>
                                </div>
                            </div>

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

                            {/* Route Input Box (Pickup, Intermediate Multi-Stops & Destination) */}
                            <div className="bg-slate-50/90 rounded-2xl p-4 border border-slate-100 space-y-3">
                                {/* Pickup */}
                                <div className="relative">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-3 min-w-0 flex-1">
                                            <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${customerPickupGps ? "bg-emerald-500 text-white" : "bg-slate-200 text-slate-800"}`}>
                                                <MapPin size={14} />
                                            </div>
                                            <input
                                                type="text"
                                                value={bookingData.pickup}
                                                onFocus={() => setShowPickupDropdown(true)}
                                                onBlur={() => setTimeout(() => setShowPickupDropdown(false), 180)}
                                                onChange={(e) => {
                                                    manualPickupEditedRef.current = true;
                                                    setBookingData({ ...bookingData, pickup: e.target.value });
                                                    setShowPickupDropdown(true);
                                                    if (!e.target.value.toLowerCase().includes("current") && !e.target.value.toLowerCase().includes("location")) {
                                                        setCustomerPickupGps(null);
                                                    }
                                                }}
                                                placeholder="Enter pickup location or tap Locate Me"
                                                className="flex-1 bg-transparent font-bold text-sm text-slate-900 outline-none placeholder:text-slate-400"
                                            />
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => requestCurrentLocation(false)}
                                                className={`text-[10px] font-bold px-2 py-1 rounded-md border shadow-xs flex items-center gap-1 transition-all cursor-pointer ${customerPickupGps
                                                        ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                                                        : "bg-white text-slate-700 hover:text-slate-900 border-slate-200"
                                                    }`}
                                                title="Detect and lock current device GPS location"
                                            >
                                                <LocateFixed size={12} className={locationLoading ? "animate-spin text-amber-500" : customerPickupGps ? "text-emerald-600" : "text-slate-500"} />
                                                <span>{customerPickupGps ? (locationAccuracy ? `±${locationAccuracy}m` : "GPS Set") : "Locate Me"}</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSavedPlacesTarget("pickup");
                                                    setIsSavedPlacesModalOpen(true);
                                                }}
                                                className="text-[10px] font-bold text-slate-500 hover:text-slate-900 bg-white px-2 py-1 rounded-md border border-slate-200 shadow-xs cursor-pointer shrink-0"
                                            >
                                                Saved
                                            </button>
                                        </div>
                                    </div>
                                    {showPickupDropdown && pickupSuggestions.length > 0 && (
                                        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-52 overflow-y-auto">
                                            {pickupSuggestions.map((s) => (
                                                <button
                                                    key={s.placeId}
                                                    type="button"
                                                    onMouseDown={async (e) => {
                                                        e.preventDefault();
                                                        manualPickupEditedRef.current = true;
                                                        setBookingData((prev) => ({ ...prev, pickup: s.description }));
                                                        setShowPickupDropdown(false);
                                                        if (s.lat !== undefined && s.lng !== undefined) {
                                                            const c = { lat: s.lat, lng: s.lng };
                                                            setCustomerPickupGps(c);
                                                            setUserCoordinates(c);
                                                        } else {
                                                            const c = await geocodeAddress(s.description);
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

                                {/* Intermediate Multi-Stops */}
                                {intermediateStops.map((stop, idx) => (
                                    <div key={idx} className="space-y-2">
                                        <div className="ml-3 border-l-2 border-dashed border-blue-300 h-2" />
                                        <div className="flex items-center justify-between gap-2 bg-blue-50/50 p-2 rounded-xl border border-blue-100">
                                            <div className="flex items-center gap-2 min-w-0 flex-1">
                                                <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-black text-[10px] flex items-center justify-center shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <input
                                                    type="text"
                                                    value={stop.address}
                                                    onChange={(e) => handleUpdateIntermediateStop(idx, e.target.value)}
                                                    placeholder={`Intermediate stop ${idx + 1}`}
                                                    className="flex-1 bg-transparent font-bold text-xs text-slate-900 outline-none placeholder:text-blue-400"
                                                />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveIntermediateStop(idx)}
                                                className="w-6 h-6 rounded-full bg-white text-slate-400 hover:text-rose-600 flex items-center justify-center shadow-xs"
                                                title="Remove stop"
                                            >
                                                <X size={12} />
                                            </button>
                                        </div>
                                    </div>
                                ))}

                                <div className="ml-3 border-l-2 border-dashed border-slate-300 h-3" />

                                {/* Destination */}
                                <div className="relative">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-3 min-w-0 flex-1">
                                            <div className="w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center shrink-0">
                                                <Navigation size={12} className="transform rotate-45" />
                                            </div>
                                            <input
                                                type="text"
                                                value={bookingData.destination}
                                                onFocus={() => setShowDestDropdown(true)}
                                                onBlur={() => setTimeout(() => setShowDestDropdown(false), 180)}
                                                onChange={(e) => {
                                                    setBookingData({ ...bookingData, destination: e.target.value });
                                                    setCustomerDestGps(null);
                                                    setShowDestDropdown(true);
                                                }}
                                                placeholder="Enter destination"
                                                className="flex-1 bg-transparent font-bold text-sm text-slate-900 outline-none placeholder:text-slate-400"
                                            />
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className="text-xs font-bold text-slate-500">{routeData?.eta || "19 min"}</span>
                                            <button
                                                type="button"
                                                onClick={handleAddIntermediateStop}
                                                className="px-2.5 py-1 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-900 flex items-center gap-1 font-black text-xs"
                                                title="Add intermediate destination or stop"
                                            >
                                                <Plus size={12} /> Add Stop
                                            </button>
                                        </div>
                                    </div>
                                    {showDestDropdown && destSuggestions.length > 0 && (
                                        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-52 overflow-y-auto">
                                            {destSuggestions.map((s) => (
                                                <button
                                                    key={s.placeId}
                                                    type="button"
                                                    onMouseDown={async (e) => {
                                                        e.preventDefault();
                                                        setBookingData((prev) => ({ ...prev, destination: s.description }));
                                                        setShowDestDropdown(false);
                                                        if (s.lat !== undefined && s.lng !== undefined) {
                                                            setCustomerDestGps({ lat: s.lat, lng: s.lng });
                                                        } else {
                                                            const c = await geocodeAddress(s.description);
                                                            if (c) setCustomerDestGps(c);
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
                            </div>

                            {/* Vehicle Cards Carousel / Selector (Exact Match with Image 2) */}
                            <div className="space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-black uppercase tracking-wider text-slate-500">Select Vehicle Tier</span>
                                </div>

                                <div className="grid grid-cols-3 gap-2.5">
                                    {/* Standard Card (White Car) */}
                                    <div
                                        onClick={() => setSelectedTier("Standard")}
                                        className={cn(
                                            "p-3 rounded-2xl transition-all cursor-pointer flex flex-col justify-between h-44 relative overflow-hidden",
                                            selectedTier === "Standard"
                                                ? "bg-slate-950 text-white shadow-xl ring-2 ring-slate-950"
                                                : "bg-slate-100 hover:bg-slate-200/80 text-slate-900"
                                        )}
                                    >
                                        <p className="font-black text-xs">Standard</p>

                                        <div className="w-full h-16 relative my-1">
                                            <Image
                                                src="/assets/cars/white_sedan.jpg"
                                                alt="Standard"
                                                fill
                                                className="object-contain"
                                            />
                                        </div>

                                        <div>
                                            <p className="text-base font-black leading-tight">$ 27.00</p>
                                            <p className={cn("text-[10px] font-bold mt-0.5", selectedTier === "Standard" ? "text-slate-300" : "text-slate-500")}>
                                                3 min
                                            </p>
                                        </div>
                                    </div>

                                    {/* Comfort Card (Red Car) */}
                                    <div
                                        onClick={() => setSelectedTier("Comfort")}
                                        className={cn(
                                            "p-3 rounded-2xl transition-all cursor-pointer flex flex-col justify-between h-44 relative overflow-hidden",
                                            selectedTier === "Comfort"
                                                ? "bg-slate-950 text-white shadow-xl ring-2 ring-slate-950"
                                                : "bg-slate-100 hover:bg-slate-200/80 text-slate-900"
                                        )}
                                    >
                                        <p className="font-black text-xs">Comfort</p>

                                        <div className="w-full h-16 relative my-1">
                                            <Image
                                                src="/assets/cars/red_sedan.jpg"
                                                alt="Comfort"
                                                fill
                                                className="object-contain"
                                            />
                                        </div>

                                        <div>
                                            <p className="text-base font-black leading-tight">$ 35.00</p>
                                            <p className={cn("text-[10px] font-bold mt-0.5", selectedTier === "Comfort" ? "text-slate-300" : "text-slate-500")}>
                                                8 min
                                            </p>
                                        </div>
                                    </div>

                                    {/* Business Card (Black Luxury Car) */}
                                    <div
                                        onClick={() => setSelectedTier("Business")}
                                        className={cn(
                                            "p-3 rounded-2xl transition-all cursor-pointer flex flex-col justify-between h-44 relative overflow-hidden",
                                            selectedTier === "Business"
                                                ? "bg-slate-950 text-white shadow-xl ring-2 ring-slate-950"
                                                : "bg-slate-100 hover:bg-slate-200/80 text-slate-900"
                                        )}
                                    >
                                        <p className="font-black text-xs">Business</p>

                                        <div className="w-full h-16 relative my-1">
                                            <Image
                                                src="/assets/cars/black_sedan.jpg"
                                                alt="Business"
                                                fill
                                                className="object-contain"
                                            />
                                        </div>

                                        <div>
                                            <p className="text-base font-black leading-tight">$ 52.00</p>
                                            <p className={cn("text-[10px] font-bold mt-0.5", selectedTier === "Business" ? "text-slate-300" : "text-slate-500")}>
                                                15 min
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Promo Code Input Field (Feature 6) */}
                            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
                                <div className="flex items-center justify-between">
                                    <label className="text-[11px] font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                                        <Tag size={13} className="text-amber-500" /> Have a Promo Code?
                                    </label>
                                    {appliedPromo && (
                                        <button
                                            type="button"
                                            onClick={handleRemovePromo}
                                            className="text-[10px] text-rose-600 font-bold hover:underline"
                                        >
                                            Remove
                                        </button>
                                    )}
                                </div>

                                {appliedPromo ? (
                                    <div className="flex items-center justify-between p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs">
                                        <div className="flex items-center gap-1.5 font-bold">
                                            <CheckCircle2 size={15} className="text-emerald-600" />
                                            <span>Code &apos;{appliedPromo.code}&apos; Applied (-${appliedPromo.discountAmount.toFixed(2)})</span>
                                        </div>
                                        <span className="font-black text-[11px] bg-emerald-600 text-white px-2 py-0.5 rounded-full">
                                            SAVINGS
                                        </span>
                                    </div>
                                ) : (
                                    <div className="flex gap-2">
                                        <input
                                            type="text"
                                            value={promoInput}
                                            onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                                            placeholder="Enter discount code (e.g. MONROVIA10)"
                                            className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:border-slate-900 text-slate-900 uppercase"
                                        />
                                        <button
                                            type="button"
                                            disabled={promoLoading || !promoInput.trim()}
                                            onClick={handleApplyPromo}
                                            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50"
                                        >
                                            {promoLoading ? "Checking..." : "Apply Code"}
                                        </button>
                                    </div>
                                )}

                                {promoError && (
                                    <p className="text-[11px] text-rose-600 font-bold">{promoError}</p>
                                )}
                            </div>

                            {/* ❄️ Ride Comfort & AC Preference Controls */}
                            <div className="bg-slate-50 border border-slate-200 rounded-2xl overflow-hidden">
                                {/* Collapsible Header */}
                                <button
                                    type="button"
                                    onClick={() => setShowPreferencesPanel(prev => !prev)}
                                    className="w-full flex items-center justify-between px-4 py-3 hover:bg-slate-100 transition-colors"
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="text-base">
                                            {ridePreferences.acMode === "AC_ON" ? "❄️" : ridePreferences.acMode === "WINDOWS_DOWN" ? "🌬️" : "🚗"}
                                        </span>
                                        <div className="text-left">
                                            <p className="text-[11px] font-black uppercase tracking-wider text-slate-600">Ride Preferences</p>
                                            <p className="text-[10px] text-slate-400 font-medium">
                                                {[
                                                    ridePreferences.acMode === "AC_ON" ? "AC On" : ridePreferences.acMode === "WINDOWS_DOWN" ? "Windows Down" : "No AC Pref",
                                                    ridePreferences.rideAtmosphere === "QUIET" ? "· Quiet" : "",
                                                    ridePreferences.luggageAssistance ? "· Luggage Help" : ""
                                                ].join("").trim() || "Tap to set comfort preferences"}
                                            </p>
                                        </div>
                                    </div>
                                    <span className={`text-slate-400 text-sm font-black transition-transform duration-200 ${showPreferencesPanel ? "rotate-90" : ""}`}>›</span>
                                </button>

                                {/* Expanded Panel */}
                                {showPreferencesPanel && (
                                    <div className="px-4 pb-4 pt-1 space-y-4 border-t border-slate-100">

                                        {/* AC / Temperature */}
                                        <div>
                                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">🌡️ Temperature Preference</p>
                                            <div className="grid grid-cols-3 gap-2">
                                                {([
                                                    { key: "AC_ON", label: "❄️ AC On", sub: "Cool & fresh", color: "bg-blue-50 border-blue-400 text-blue-900" },
                                                    { key: "WINDOWS_DOWN", label: "🌬️ Windows", sub: "Natural air", color: "bg-emerald-50 border-emerald-400 text-emerald-900" },
                                                    { key: "NO_PREFERENCE", label: "🚗 Any", sub: "No pref.", color: "bg-slate-100 border-slate-300 text-slate-700" }
                                                ] as const).map(opt => (
                                                    <button
                                                        key={opt.key}
                                                        type="button"
                                                        onClick={() => setRidePreferences(p => ({ ...p, acMode: opt.key }))}
                                                        className={`p-2.5 rounded-xl border-2 text-center transition-all ${ridePreferences.acMode === opt.key
                                                                ? opt.color + " shadow-sm font-black"
                                                                : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
                                                            }`}
                                                    >
                                                        <p className="text-xs font-black leading-tight">{opt.label}</p>
                                                        <p className="text-[9px] font-medium mt-0.5 opacity-70">{opt.sub}</p>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Atmosphere */}
                                        <div>
                                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">🔊 Ride Atmosphere</p>
                                            <div className="grid grid-cols-2 gap-2">
                                                {([
                                                    { key: "NORMAL", label: "🎵 Normal", sub: "Music & conversation OK" },
                                                    { key: "QUIET", label: "🤫 Quiet Ride", sub: "Minimal talking please" }
                                                ] as const).map(opt => (
                                                    <button
                                                        key={opt.key}
                                                        type="button"
                                                        onClick={() => setRidePreferences(p => ({ ...p, rideAtmosphere: opt.key }))}
                                                        className={`p-2.5 rounded-xl border-2 text-left transition-all ${ridePreferences.rideAtmosphere === opt.key
                                                                ? "bg-slate-900 border-slate-900 text-white shadow-sm"
                                                                : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"
                                                            }`}
                                                    >
                                                        <p className="text-xs font-black">{opt.label}</p>
                                                        <p className="text-[9px] font-medium mt-0.5 opacity-70">{opt.sub}</p>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Luggage Assistance */}
                                        <div>
                                            <button
                                                type="button"
                                                onClick={() => setRidePreferences(p => ({ ...p, luggageAssistance: !p.luggageAssistance }))}
                                                className={`w-full flex items-center justify-between p-3 rounded-xl border-2 transition-all ${ridePreferences.luggageAssistance
                                                        ? "bg-amber-50 border-amber-400 text-amber-900"
                                                        : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"
                                                    }`}
                                            >
                                                <div className="flex items-center gap-2.5">
                                                    <span className="text-xl">🧳</span>
                                                    <div className="text-left">
                                                        <p className="text-xs font-black">Luggage Assistance</p>
                                                        <p className="text-[9px] opacity-70 font-medium">I have bags/suitcases that need trunk loading help</p>
                                                    </div>
                                                </div>
                                                <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${ridePreferences.luggageAssistance
                                                        ? "bg-amber-500 border-amber-500"
                                                        : "border-slate-300"
                                                    }`}>
                                                    {ridePreferences.luggageAssistance && (
                                                        <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                        </svg>
                                                    )}
                                                </div>
                                            </button>
                                        </div>

                                        {/* Preference Summary Badge */}
                                        <div className="flex flex-wrap gap-1.5">
                                            <span className="text-[10px] font-black uppercase text-slate-400">Sent to driver:</span>
                                            <span className="text-[10px] bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-full font-bold">
                                                {ridePreferences.acMode === "AC_ON" ? "❄️ AC On" : ridePreferences.acMode === "WINDOWS_DOWN" ? "🌬️ Windows Down" : "🚗 No AC Pref"}
                                            </span>
                                            <span className="text-[10px] bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded-full font-bold">
                                                {ridePreferences.rideAtmosphere === "QUIET" ? "🤫 Quiet" : "🎵 Normal"}
                                            </span>
                                            {ridePreferences.luggageAssistance && (
                                                <span className="text-[10px] bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-bold">🧳 Luggage</span>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Payment Method Selector */}
                            <div className="grid grid-cols-2 gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => setBookingData({ ...bookingData, paymentMethod: "MOMO" })}
                                    className={`p-3 rounded-2xl border-2 flex items-center justify-center gap-2 text-xs font-black transition-all cursor-pointer ${bookingData.paymentMethod === "MOMO"
                                        ? "border-amber-400 bg-amber-50 text-slate-950 shadow-sm"
                                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                    }`}
                                >
                                    <Smartphone size={15} className="text-amber-600" />
                                    <span>Mobile Money</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setBookingData({ ...bookingData, paymentMethod: "CASH" })}
                                    className={`p-3 rounded-2xl border-2 flex items-center justify-center gap-2 text-xs font-black transition-all cursor-pointer ${bookingData.paymentMethod === "CASH"
                                        ? "border-emerald-500 bg-emerald-50 text-emerald-900 shadow-sm"
                                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                                    }`}
                                >
                                    <span className="font-black text-emerald-600">$</span>
                                    <span>Cash (USD/LRD)</span>
                                </button>
                            </div>

                            {/* Total Fare Summary Display */}
                            <div className="flex items-center justify-between px-2 pt-1 text-xs">
                                <span className="font-bold text-slate-500">Estimated Total:</span>
                                <div className="flex items-center gap-2">
                                    {appliedPromo && (
                                        <span className="line-through text-slate-400 font-bold text-xs">
                                            ${((tierPrices[selectedTier] || 27) + (intermediateStops.length * 3)).toFixed(2)}
                                        </span>
                                    )}
                                    <span className="text-lg font-black text-slate-950">
                                        {formatDual(Math.max(0, (tierPrices[selectedTier] || 27) + (intermediateStops.length * 3) - (appliedPromo?.discountAmount || 0)))}
                                    </span>
                                </div>
                            </div>

                            {/* Bottom Dual Action: Golden Yellow 'Request' Button + Filter Button */}
                            <div className="flex items-center gap-3 pt-1">
                                <button
                                    type="button"
                                    disabled={bookingLoading}
                                    onClick={() => handleBookRide()}
                                    className="flex-1 py-4 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-2xl font-black text-base transition-all shadow-md active:scale-[0.99] flex items-center justify-center gap-2"
                                >
                                    {bookingLoading ? (
                                        <span className="flex items-center gap-2">
                                            <RefreshCw className="animate-spin" size={18} /> Requesting...
                                        </span>
                                    ) : (
                                        "Request Now"
                                    )}
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setSearchRadiusKm(prev => prev === 5 ? 15 : 5)}
                                    className="w-14 h-14 rounded-2xl bg-slate-950 text-white flex items-center justify-center hover:bg-slate-800 transition-colors shadow-md shrink-0"
                                    title="Search Settings"
                                >
                                    <SlidersHorizontal size={20} />
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </main>

            {/* In-Ride Live Chat Drawer / Modal */}
            {showChatModal && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
                    <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl p-6 border border-slate-200 flex flex-col h-[480px]">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                            <div className="flex items-center gap-2">
                                <div className="w-8 h-8 rounded-full overflow-hidden relative">
                                    <Image src="/assets/cars/driver_portrait.jpg" alt="Driver" width={32} height={32} />
                                </div>
                                <div>
                                    <h4 className="text-sm font-black text-slate-900">Harry Parker</h4>
                                    <p className="text-[10px] text-emerald-600 font-bold">Online</p>
                                </div>
                            </div>
                            <button onClick={() => setShowChatModal(false)} className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center">
                                <X size={16} />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-3 space-y-3">
                            {chatMessages.map((msg, i) => (
                                <div key={i} className={cn("flex flex-col", msg.sender === "user" ? "items-end" : "items-start")}>
                                    <div className={cn(
                                        "px-4 py-2.5 rounded-2xl text-xs font-medium max-w-[80%]",
                                        msg.sender === "user" ? "bg-amber-400 text-slate-950 font-bold rounded-tr-none" : "bg-slate-100 text-slate-900 rounded-tl-none"
                                    )}>
                                        {msg.text}
                                    </div>
                                    <span className="text-[9px] text-slate-400 mt-1">{msg.time}</span>
                                </div>
                            ))}
                        </div>

                        <form onSubmit={handleSendMessage} className="pt-3 border-t border-slate-100 flex gap-2">
                            <input
                                type="text"
                                value={chatInput}
                                onChange={(e) => setChatInput(e.target.value)}
                                placeholder="Type a message to driver..."
                                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs outline-none text-slate-900"
                            />
                            <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold">
                                Send
                            </button>
                        </form>
                    </div>
                </div>
            )}

            {/* Social Media Share Live Route Modal */}
            {activeRide && (
                <ShareModal
                    isOpen={shareModalOpen}
                    onClose={() => setShareModalOpen(false)}
                    title="Share Live Route"
                    description="Share live tracking with WhatsApp, Messenger, SMS, and more so loved ones can follow your ride."
                    trackingUrl={typeof window !== "undefined" ? `${window.location.origin}/share/${activeRide.shareToken || activeRide.id}` : `/share/${activeRide.shareToken || activeRide.id}`}
                    rideDetails={{
                        pickup: activeRide.originAddress,
                        destination: activeRide.destAddress,
                        passengerName: user?.name || "Rider",
                        driverName: activeRide.driver?.user?.name || "Verified AfriCab Driver",
                        vehicleInfo: `${activeRide.driver?.vehicleColor || ""} ${activeRide.driver?.vehicleModel || ""}`.trim(),
                        licensePlate: activeRide.driver?.licensePlate,
                        eta: routeData?.eta
                    }}
                />
            )}

            {/* Advance Booking & Scheduling Modal */}
            <ScheduleRideModal
                isOpen={isScheduleModalOpen}
                onClose={() => setIsScheduleModalOpen(false)}
                bookingData={bookingData}
                selectedTier={selectedTier}
                estimatedFare={Math.max(0, (tierPrices[selectedTier] || 27) + (intermediateStops.length * 3) - (appliedPromo?.discountAmount || 0))}
                stops={intermediateStops.filter(s => s.address.trim().length > 0)}
                promoCode={appliedPromo?.code}
                discountAmount={appliedPromo?.discountAmount}
                onScheduledSuccess={() => {
                    setIsScheduleModalOpen(false);
                    setHistoryDefaultTab("SCHEDULED");
                    setIsHistoryModalOpen(true);
                }}
            />

            {/* Saved Places Modal */}
            <SavedPlacesModal
                isOpen={isSavedPlacesModalOpen}
                onClose={() => setIsSavedPlacesModalOpen(false)}
                onSelectPlace={handleSelectSavedPlace}
                targetField={savedPlacesTarget}
            />

            {/* Rider History & Bookings Modal */}
            <RiderHistoryModal
                isOpen={isHistoryModalOpen}
                onClose={() => setIsHistoryModalOpen(false)}
                user={user}
                onRebook={(origin, dest) => {
                    setBookingData(prev => ({ ...prev, pickup: origin, destination: dest }));
                }}
            />

            {/* Lost Item Recovery Report Modal */}
            {lostItemRide && (
                <LostItemReportModal
                    isOpen={isLostItemModalOpen}
                    onClose={() => {
                        setIsLostItemModalOpen(false);
                        setLostItemRide(null);
                    }}
                    rideId={lostItemRide.id}
                    rideDetails={{
                        bookingReference: lostItemRide.bookingReference,
                        pickup: lostItemRide.originAddress,
                        destination: lostItemRide.destAddress,
                        driverName: lostItemRide.driver?.user?.name,
                        vehicleInfo: lostItemRide.driver?.vehicleModel,
                        licensePlate: lostItemRide.driver?.licensePlate,
                        date: new Date(lostItemRide.createdAt).toLocaleDateString()
                    }}
                    userPhone={user?.phone}
                    userName={user?.name}
                    onSuccess={() => {
                        setIsLostItemModalOpen(false);
                        setLostItemRide(null);
                        setHistoryDefaultTab("LOST_ITEMS");
                        setIsHistoryModalOpen(true);
                    }}
                />
            )}

            {/* Dedicated Ride Payment Modal */}
            <PaymentModal
                isOpen={showPaymentModal}
                onClose={() => setShowPaymentModal(false)}
                ride={activeRide}
                fare={paymentModalFare}
                mode={paymentModalMode}
                reason={paymentModalReason}
                onPaymentSuccess={(updatedRide) => {
                    setShowPaymentModal(false);
                    if (paymentModalMode === "CANCELLATION_AFTER_START") {
                        prevRideRef.current = null;
                        setActiveRide(null);
                        setLiveDriverPos(null);
                        try { localStorage.removeItem("africab_active_ride_id"); } catch {}
                        fetchRides();
                    } else {
                        prevRideRef.current = updatedRide;
                        setActiveRide(updatedRide);
                    }
                }}
            />

            {/* Dynamic Change Destination / Add Stop Modal */}
            <ChangeDestinationModal
                isOpen={showChangeDestModal}
                initialTab={changeDestInitialTab}
                onClose={() => setShowChangeDestModal(false)}
                ride={activeRide}
                onSuccess={(updatedRide) => {
                    prevRideRef.current = updatedRide;
                    setActiveRide(updatedRide);
                }}
            />
        </div>
    );
}
