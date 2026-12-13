"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { haversineDistanceKm } from "@/lib/routing";
import {
    type AlertSoundKind,
    isAlertAudioUnlocked,
    playCustomerDriverArrivedSound,
    playCustomerDropoffArrivedSound,
    subscribeAlertAudioState,
    subscribeAlertBlocked,
    unlockAlertAudio,
} from "@/lib/alertSound";
import {
    requestDeviceNotificationPermission,
    showDeviceNotification,
} from "@/lib/deviceNotifications";

export const CUSTOMER_ARRIVAL_RADIUS_KM = 0.08;
export const CUSTOMER_DROPOFF_RADIUS_KM = 0.08;

export interface CustomerMilestoneInput {
    rideId?: string | null;
    status?: string | null;
    paymentAwaitingPassenger?: boolean | null;
    cancelledAfterStart?: boolean | null;
    driverCoords?: { lat: number; lng: number } | null;
    originCoords?: { lat: number; lng: number } | null;
    destCoords?: { lat: number; lng: number } | null;
    pickupThresholdKm?: number;
    dropoffThresholdKm?: number;
}

export interface CustomerMilestoneResult {
    pickupArrived: boolean;
    dropoffArrived: boolean;
    pickupDistanceKm: number | null;
    dropoffDistanceKm: number | null;
}

function isValidCoords(c?: { lat: number; lng: number } | null): c is { lat: number; lng: number } {
    return Boolean(c && Number.isFinite(c.lat) && Number.isFinite(c.lng) && (c.lat !== 0 || c.lng !== 0));
}

/**
 * Pure evaluator determining whether the driver has reached the customer's
 * pickup location or drop-off point based on status, payment trigger, or GPS proximity.
 */
export function evaluateCustomerRideMilestones(input: CustomerMilestoneInput): CustomerMilestoneResult {
    const {
        rideId,
        status,
        paymentAwaitingPassenger,
        cancelledAfterStart,
        driverCoords,
        originCoords,
        destCoords,
        pickupThresholdKm = CUSTOMER_ARRIVAL_RADIUS_KM,
        dropoffThresholdKm = CUSTOMER_DROPOFF_RADIUS_KM,
    } = input;

    if (!rideId || status === "CANCELLED") {
        return { pickupArrived: false, dropoffArrived: false, pickupDistanceKm: null, dropoffDistanceKm: null };
    }

    const pickupDistanceKm =
        isValidCoords(driverCoords) && isValidCoords(originCoords)
            ? haversineDistanceKm([driverCoords.lat, driverCoords.lng], [originCoords.lat, originCoords.lng])
            : null;

    const dropoffDistanceKm =
        isValidCoords(driverCoords) && isValidCoords(destCoords)
            ? haversineDistanceKm([driverCoords.lat, driverCoords.lng], [destCoords.lat, destCoords.lng])
            : null;

    const pickupArrived =
        status === "ARRIVED" ||
        ((status === "ACCEPTED" || status === "EN_ROUTE") &&
            pickupDistanceKm !== null &&
            pickupDistanceKm <= pickupThresholdKm);

    const dropoffArrived =
        Boolean(status === "COMPLETED" && !cancelledAfterStart) ||
        Boolean(paymentAwaitingPassenger && !cancelledAfterStart) ||
        Boolean(
            status === "IN_PROGRESS" &&
                dropoffDistanceKm !== null &&
                dropoffDistanceKm <= dropoffThresholdKm
        );

    return {
        pickupArrived,
        dropoffArrived,
        pickupDistanceKm,
        dropoffDistanceKm,
    };
}

export interface CustomerAlertBannerData {
    kind: "DRIVER_ARRIVED" | "DROPOFF_ARRIVED";
    rideId: string;
    title: string;
    message: string;
    detail?: string;
}

export interface UseCustomerRideAlertsOptions extends CustomerMilestoneInput {
    driverName?: string | null;
    vehicleLabel?: string | null;
    licensePlate?: string | null;
    pickupAddress?: string | null;
    destAddress?: string | null;
}

const ACTIVE_TRIP_STATUSES = new Set([
    "PENDING",
    "REQUESTED",
    "ASSIGNED",
    "AWAITING_CONFIRMATION",
    "ACCEPTED",
    "EN_ROUTE",
    "ARRIVED",
    "IN_PROGRESS",
]);

function readNotifiedFlags(rideId: string): { pickup?: boolean; dropoff?: boolean } {
    if (typeof window === "undefined") return {};
    try {
        const raw = sessionStorage.getItem(`africab_customer_alerts_${rideId}`);
        return raw ? JSON.parse(raw) : {};
    } catch {
        return {};
    }
}

function writeNotifiedFlags(rideId: string, flags: { pickup?: boolean; dropoff?: boolean }) {
    if (typeof window === "undefined") return;
    try {
        sessionStorage.setItem(`africab_customer_alerts_${rideId}`, JSON.stringify(flags));
    } catch {}
}

/**
 * Manages deduplicated arrival and drop-off sounds + device/visual alerts
 * across customer dashboard, guest booking tracker, and share-ride tracker.
 */
export function useCustomerRideAlerts(options: UseCustomerRideAlertsOptions) {
    const {
        rideId,
        status,
        paymentAwaitingPassenger,
        cancelledAfterStart,
        driverCoords,
        originCoords,
        destCoords,
        driverName,
        vehicleLabel,
        licensePlate,
        pickupAddress,
        destAddress,
    } = options;

    const [banner, setBanner] = useState<CustomerAlertBannerData | null>(null);
    const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() => isAlertAudioUnlocked());
    const [blockedKind, setBlockedKind] = useState<AlertSoundKind | null>(null);

    const observedActiveRidesRef = useRef<Set<string>>(new Set());
    const memoryNotifiedRef = useRef<Record<string, { pickup?: boolean; dropoff?: boolean }>>({});
    const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const unsubUnlock = subscribeAlertAudioState(setAudioUnlocked);
        const unsubBlocked = subscribeAlertBlocked(setBlockedKind);
        return () => {
            unsubUnlock();
            unsubBlocked();
            if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current);
        };
    }, []);

    const scheduleBannerHide = useCallback(() => {
        if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current);
        autoDismissTimerRef.current = setTimeout(() => {
            setBanner(null);
        }, 12000);
    }, []);

    const isAlreadyNotified = useCallback((targetRideId: string, key: "pickup" | "dropoff"): boolean => {
        if (memoryNotifiedRef.current[targetRideId]?.[key]) return true;
        const stored = readNotifiedFlags(targetRideId);
        if (stored[key]) {
            memoryNotifiedRef.current[targetRideId] = { ...memoryNotifiedRef.current[targetRideId], ...stored };
            return true;
        }
        return false;
    }, []);

    const markNotified = useCallback((targetRideId: string, key: "pickup" | "dropoff") => {
        const prev = { ...readNotifiedFlags(targetRideId), ...memoryNotifiedRef.current[targetRideId] };
        prev[key] = true;
        memoryNotifiedRef.current[targetRideId] = prev;
        writeNotifiedFlags(targetRideId, prev);
    }, []);

    const triggerPickupArrivalAlert = useCallback(
        (overrideRideId?: string | null) => {
            const targetId = overrideRideId || rideId;
            if (!targetId || isAlreadyNotified(targetId, "pickup")) return;
            markNotified(targetId, "pickup");

            const driverDisplay = driverName || "Your AfriCab driver";
            const platePart = licensePlate ? ` · Plate ${licensePlate}` : "";
            const carPart = vehicleLabel ? `${vehicleLabel}${platePart}` : platePart.replace(/^ · /, "");
            const pickupPart = pickupAddress ? ` at ${pickupAddress}` : " at your pickup location";

            playCustomerDriverArrivedSound();
            setBanner({
                kind: "DRIVER_ARRIVED",
                rideId: targetId,
                title: "Your Driver Has Arrived!",
                message: `${driverDisplay} is waiting${pickupPart}.`,
                detail: carPart || undefined,
            });
            scheduleBannerHide();

            showDeviceNotification({
                title: "🚖 Driver Arrived at Pickup!",
                body: `${driverDisplay} has reached your pickup location${carPart ? ` (${carPart})` : ""}.`,
                tag: `africab-customer-pickup-${targetId}`,
                requireInteraction: true,
                renotify: true,
                rideId: targetId,
            });
        },
        [rideId, driverName, vehicleLabel, licensePlate, pickupAddress, isAlreadyNotified, markNotified, scheduleBannerHide]
    );

    const triggerDropoffArrivalAlert = useCallback(
        (overrideRideId?: string | null) => {
            const targetId = overrideRideId || rideId;
            if (!targetId || isAlreadyNotified(targetId, "dropoff")) return;
            markNotified(targetId, "dropoff");

            const destPart = destAddress ? `You have reached ${destAddress}.` : "You have arrived at your drop-off point.";

            playCustomerDropoffArrivedSound();
            setBanner({
                kind: "DROPOFF_ARRIVED",
                rideId: targetId,
                title: "Arrived at Drop-Off Point!",
                message: destPart,
                detail: driverName ? `Driver: ${driverName}` : undefined,
            });
            scheduleBannerHide();

            showDeviceNotification({
                title: "🏁 Arrived at Destination!",
                body: destPart,
                tag: `africab-customer-dropoff-${targetId}`,
                requireInteraction: true,
                renotify: true,
                rideId: targetId,
            });
        },
        [rideId, destAddress, driverName, isAlreadyNotified, markNotified, scheduleBannerHide]
    );

    // Track whether this session watched the ride actively (prevents stale sounds on old receipts)
    useEffect(() => {
        if (!rideId || !status) return;
        if (ACTIVE_TRIP_STATUSES.has(status)) {
            observedActiveRidesRef.current.add(rideId);
        } else if (status === "COMPLETED" && !observedActiveRidesRef.current.has(rideId) && !paymentAwaitingPassenger) {
            markNotified(rideId, "dropoff");
        }
    }, [rideId, status, paymentAwaitingPassenger, markNotified]);

    // Evaluate status + live GPS proximity continuously
    useEffect(() => {
        if (!rideId || !status) return;
        const result = evaluateCustomerRideMilestones({
            rideId,
            status,
            paymentAwaitingPassenger,
            cancelledAfterStart,
            driverCoords,
            originCoords,
            destCoords,
        });

        if (result.pickupArrived) {
            triggerPickupArrivalAlert(rideId);
        }
        if (result.dropoffArrived) {
            triggerDropoffArrivalAlert(rideId);
        }
    }, [
        rideId,
        status,
        paymentAwaitingPassenger,
        cancelledAfterStart,
        driverCoords?.lat,
        driverCoords?.lng,
        originCoords?.lat,
        originCoords?.lng,
        destCoords?.lat,
        destCoords?.lng,
        triggerPickupArrivalAlert,
        triggerDropoffArrivalAlert,
    ]);

    const enableAudioAndNotifications = useCallback(async () => {
        const pendingKind = blockedKind;
        await unlockAlertAudio();
        setAudioUnlocked(isAlertAudioUnlocked());
        if (pendingKind === "CUSTOMER_DROPOFF_ARRIVED") {
            playCustomerDropoffArrivedSound();
        } else if (pendingKind === "CUSTOMER_DRIVER_ARRIVED") {
            playCustomerDriverArrivedSound();
        } else {
            playCustomerDriverArrivedSound();
        }
        await requestDeviceNotificationPermission();
    }, [blockedKind]);

    const dismissBanner = useCallback(() => {
        if (autoDismissTimerRef.current) clearTimeout(autoDismissTimerRef.current);
        setBanner(null);
    }, []);

    return {
        banner,
        dismissBanner,
        audioUnlocked,
        blockedKind,
        enableAudioAndNotifications,
        triggerPickupArrivalAlert,
        triggerDropoffArrivalAlert,
    };
}
