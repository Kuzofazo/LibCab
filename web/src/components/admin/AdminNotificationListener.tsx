"use client";

import React, { useEffect, useState, useRef } from "react";
import {
    Bell,
    Car,
    CheckCircle2,
    MapPin,
    Navigation,
    Phone,
    ShieldAlert,
    X,
    Volume2,
    VolumeX,
    AlertTriangle,
    Siren,
    ExternalLink
} from "lucide-react";
import Link from "next/link";
import {
    AlertSoundKind,
    initAudioAutoUnlock,
    isAlertAudioUnlocked,
    playAlertSound,
    startAlertRingLoop,
    stopAlertRingLoop,
    subscribeAlertAudioState,
    subscribeAlertBlocked,
    unlockAlertAudio,
} from "@/lib/alertSound";
import {
    getDeviceNotificationPermission,
    requestDeviceNotificationPermission,
    showDeviceNotification,
} from "@/lib/deviceNotifications";

interface NotificationItem {
    id: string;
    type: "REQUEST" | "ACCEPTED" | "STATUS" | "SOS" | "SECURITY";
    title: string;
    message: string;
    details?: {
        rideId?: string;
        clientName?: string;
        clientPhone?: string;
        driverName?: string;
        driverPhone?: string;
        origin?: string;
        destination?: string;
        fare?: number;
        vehicleType?: string;
        vehicleModel?: string;
        licensePlate?: string;
        reason?: string;
        lat?: number;
        lng?: number;
        ip?: string;
        city?: string;
        country?: string;
        region?: string;
        deviceFingerprint?: string;
        attemptedUsername?: string;
        attackType?: string;
        maliciousPayload?: string;
        targetUrl?: string;
        severity?: string;
    };
    timestamp: Date;
    read: boolean;
}

export default function AdminNotificationListener() {
    const [notifications, setNotifications] = useState<NotificationItem[]>([]);
    const [activeToast, setActiveToast] = useState<NotificationItem | null>(null);
    const [emergencySos, setEmergencySos] = useState<NotificationItem | null>(null);
    const [securityAlert, setSecurityAlert] = useState<NotificationItem | null>(null);
    const [isOpen, setIsOpen] = useState(false);
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [audioUnlocked, setAudioUnlocked] = useState(false);
    const [audioBlocked, setAudioBlocked] = useState<AlertSoundKind | null>(null);
    const [notifPermission, setNotifPermission] = useState<NotificationPermission | "unsupported">("default");
    const soundEnabledRef = useRef(true);
    const processedIdsRef = useRef<Set<string>>(new Set());
    const ringLoopRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const ringStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const isAlarmDismissed = (alarmKey: string) => {
        try {
            if (typeof window === "undefined") return false;
            const raw = sessionStorage.getItem("africab_dismissed_alarms");
            const ids: string[] = raw ? JSON.parse(raw) : [];
            return ids.includes(alarmKey);
        } catch {
            return false;
        }
    };

    const markAlarmDismissed = (alarmKey?: string) => {
        if (!alarmKey) return;
        try {
            if (typeof window === "undefined") return;
            const raw = sessionStorage.getItem("africab_dismissed_alarms");
            const ids: string[] = raw ? JSON.parse(raw) : [];
            if (!ids.includes(alarmKey)) {
                sessionStorage.setItem("africab_dismissed_alarms", JSON.stringify([alarmKey, ...ids].slice(0, 100)));
            }
        } catch { }
    };

    useEffect(() => {
        soundEnabledRef.current = soundEnabled;
        if (!soundEnabled && ringLoopRef.current) {
            stopAlertRingLoop(ringLoopRef.current);
            ringLoopRef.current = null;
        }
    }, [soundEnabled]);

    useEffect(() => {
        const unbindUnlock = initAudioAutoUnlock();
        const unsubState = subscribeAlertAudioState((ok) => setAudioUnlocked(ok));
        const unsubBlocked = subscribeAlertBlocked((kind) => setAudioBlocked(kind));
        setNotifPermission(getDeviceNotificationPermission());
        setAudioUnlocked(isAlertAudioUnlocked());
        return () => {
            unbindUnlock();
            unsubState();
            unsubBlocked();
            stopAlertRingLoop(ringLoopRef.current);
            if (ringStopTimerRef.current) clearTimeout(ringStopTimerRef.current);
        };
    }, []);

    const stopAdminRing = () => {
        if (ringLoopRef.current) {
            stopAlertRingLoop(ringLoopRef.current);
            ringLoopRef.current = null;
        }
        if (ringStopTimerRef.current) {
            clearTimeout(ringStopTimerRef.current);
            ringStopTimerRef.current = null;
        }
    };

    const handleEnableAlertsAndTest = async () => {
        await unlockAlertAudio();
        const perm = await requestDeviceNotificationPermission();
        setNotifPermission(perm);
        setAudioUnlocked(isAlertAudioUnlocked());
        playAlertSound("ADMIN_REQUEST");
        if (perm === "granted") {
            showDeviceNotification({
                title: "🔔 AfriCab Admin Alerts Enabled",
                body: "You will now receive instant popups & audio chimes whenever customers place a ride request.",
                tag: "africab-admin-test",
                url: "/admin/dispatch",
                requireInteraction: false,
            });
        }
    };

    const playNotificationSound = (type: "REQUEST" | "ACCEPTED" | "SOS") => {
        if (!soundEnabledRef.current) return;
        if (type === "SOS") {
            playAlertSound("SOS");
        } else if (type === "REQUEST") {
            stopAdminRing();
            ringLoopRef.current = startAlertRingLoop("ADMIN_REQUEST", 3200);
            // Repeat up to 4 times (~12s) unless dismissed earlier
            ringStopTimerRef.current = setTimeout(() => {
                stopAdminRing();
            }, 12500);
        } else {
            playAlertSound("ACCEPTED");
        }
    };

    const pushNotification = (item: NotificationItem) => {
        setNotifications(prev => {
            if (prev.some(n => n.id === item.id)) return prev;
            return [item, ...prev.slice(0, 39)];
        });

        if (item.type === "SECURITY") {
            // Log WAF blocks silently in the notification drawer instead of triggering a loud siren/blocking popup
            return;
        } else if (item.type === "SOS") {
            if (!isAlarmDismissed(item.id)) {
                setEmergencySos(item);
                playNotificationSound("SOS");
                showDeviceNotification({
                    title: item.title,
                    body: item.message,
                    tag: item.id,
                    url: "/admin/dispatch",
                    rideId: item.details?.rideId,
                    requireInteraction: true,
                });
            }
        } else {
            setActiveToast(item);
            playNotificationSound(item.type === "REQUEST" ? "REQUEST" : "ACCEPTED");

            if (item.type === "REQUEST") {
                showDeviceNotification({
                    title: item.title,
                    body: item.message,
                    tag: `africab-admin-${item.details?.rideId || item.id}`,
                    url: "/admin/dispatch",
                    rideId: item.details?.rideId,
                    requireInteraction: true,
                });
            }

            // Keep ride request popup visible longer (25s) so admin never misses it
            const dismissDelay = item.type === "REQUEST" ? 25000 : 8000;
            setTimeout(() => {
                setActiveToast(curr => curr?.id === item.id ? null : curr);
            }, dismissDelay);
        }
    };

    useEffect(() => {
        // 1. Establish SSE Connection to /api/rides/stream
        let eventSource: EventSource | null = null;
        try {
            eventSource = new EventSource("/api/rides/stream");

            // Suppress the native Event from bubbling to window.onerror
            // (which Next.js dev overlay catches and shows as "[object Event]")
            eventSource.onerror = (_ev: Event) => {
                // SSE connection dropped — silently handled; fallback polling will take over
            };

            eventSource.onmessage = (event) => {
                try {
                    const parsed = JSON.parse(event.data);
                    const eventType = parsed.type;
                    const data = parsed.data || {};
                    const rideId = parsed.rideId || data.id || `evt-${Date.now()}`;

                    if (eventType === "SECURITY_INTRUSION_ALERT") {
                        const inc = parsed.incident || data;
                        const notifKey = `sec-${inc.ip || "unknown"}-${inc.attackType || "ALERT"}`;
                        if (!processedIdsRef.current.has(notifKey)) {
                            processedIdsRef.current.add(notifKey);
                            pushNotification({
                                id: notifKey,
                                type: "SECURITY",
                                title: "Shield WAF Event Logged",
                                message: `${inc.attackType || "Intrusion"} intercepted from ${inc.ip || "Unknown"} (${inc.city || "Monrovia"}, ${inc.country || "LR"}).`,
                                details: {
                                    ip: inc.ip,
                                    city: inc.city,
                                    country: inc.country,
                                    region: inc.region,
                                    deviceFingerprint: inc.deviceFingerprint,
                                    attemptedUsername: inc.attemptedUsername,
                                    attackType: inc.attackType,
                                    maliciousPayload: inc.maliciousPayload,
                                    targetUrl: inc.targetUrl,
                                    severity: inc.severity || "CRITICAL"
                                },
                                timestamp: new Date(),
                                read: true
                            });
                        }
                    } else if (eventType === "SOS_ALERT") {
                        const notifKey = `sos-${rideId}`;
                        if (!processedIdsRef.current.has(notifKey) && !isAlarmDismissed(notifKey)) {
                            processedIdsRef.current.add(notifKey);
                            pushNotification({
                                id: notifKey,
                                type: "SOS",
                                title: "🚨 CRITICAL SOS PANIC ALERT",
                                message: `Emergency signal from ${data.clientName || "Passenger"} in ${data.originAddress || "Monrovia"}!`,
                                details: {
                                    rideId: data.rideId || rideId,
                                    clientName: data.clientName,
                                    clientPhone: data.clientPhone,
                                    driverName: data.driverName,
                                    driverPhone: data.driverPhone,
                                    origin: data.originAddress,
                                    destination: data.destAddress,
                                    vehicleModel: data.vehicleModel,
                                    licensePlate: data.licensePlate,
                                    reason: data.reason,
                                    lat: data.originLat,
                                    lng: data.originLng
                                },
                                timestamp: new Date(),
                                read: false
                            });
                        }
                    } else if (eventType === "RIDE_REQUESTED" || eventType === "RIDE_CREATED") {
                        const targetRideId = data.id || rideId;
                        const notifKey = `req-${targetRideId}`;
                        if (!processedIdsRef.current.has(notifKey)) {
                            processedIdsRef.current.add(notifKey);
                            const cName = data.rider?.name || data.guestName || data.clientName || "Client";
                            const dName = data.driver?.user?.name || data.driverName;

                            pushNotification({
                                id: notifKey,
                                type: "REQUEST",
                                title: dName ? `🚨 Ride Request Placed for ${dName}` : "🚨 New Ride Request Placed",
                                message: dName
                                    ? `${cName} placed a ride request for driver ${dName} (${data.vehicleType || "Car"}).`
                                    : `${cName} placed a ride request for ${data.vehicleType || "a vehicle"}.`,
                                details: {
                                    rideId: targetRideId,
                                    clientName: cName,
                                    clientPhone: data.rider?.phone || data.guestPhone,
                                    driverName: dName,
                                    origin: data.originAddress,
                                    destination: data.destAddress,
                                    fare: data.fare,
                                    vehicleType: data.vehicleType
                                },
                                timestamp: new Date(),
                                read: false
                            });
                        }
                    } else if (eventType === "RIDE_ACCEPTED" || eventType === "DRIVER_ASSIGNED") {
                        const notifKey = `acc-${rideId}-${data.driverId || ""}`;
                        if (!processedIdsRef.current.has(notifKey)) {
                            processedIdsRef.current.add(notifKey);

                            const driverName = data.driver?.user?.name || "Driver";
                            const clientName = data.rider?.name || data.guestName || "Passenger";

                            pushNotification({
                                id: notifKey,
                                type: "ACCEPTED",
                                title: "✅ Driver Accepted Ride",
                                message: `${driverName} accepted trip for ${clientName}.`,
                                details: {
                                    rideId: data.id,
                                    clientName,
                                    driverName,
                                    origin: data.originAddress,
                                    destination: data.destAddress
                                },
                                timestamp: new Date(),
                                read: false
                            });
                        }
                    }
                } catch (err) { }
            };
        } catch (e) { }

        // 2. Always poll /api/admin/notifications every 2.5s regardless of SSE state
        // Uses strictly SERVER timestamps to avoid client clock-skew missing new ride alerts
        let serverSince: number | null = null;

        const pollNotifications = async () => {
            try {
                const token = typeof window !== "undefined" ? localStorage.getItem("token") : null;
                const sinceQuery = serverSince !== null ? `since=${serverSince}&` : "";
                const res = await fetch(`/api/admin/notifications?${sinceQuery}_t=${Date.now()}`, {
                    cache: "no-store",
                    headers: {
                        "Cache-Control": "no-cache",
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    },
                });
                if (res.ok) {
                    const result = await res.json();
                    if (result.timestamp) {
                        serverSince = Number(result.timestamp) - 2000;
                    }
                    if (Array.isArray(result.events)) {
                        result.events.forEach((ev: any) => {
                            const d = ev.details || {};
                            const notifKey = ev.action === "EMERGENCY_SOS_PANIC" && d.rideId
                                ? `sos-${d.rideId}`
                                : ev.action === "RIDE_REQUESTED" && d.rideId
                                    ? `req-${d.rideId}`
                                    : ev.action === "RIDE_ACCEPTED" && d.rideId
                                        ? `acc-${d.rideId}-${d.driverId || ""}`
                                        : `log-${ev.id}`;
                            if (!processedIdsRef.current.has(notifKey) && !isAlarmDismissed(notifKey)) {
                                processedIdsRef.current.add(notifKey);

                                if (ev.action === "SECURITY_INTRUSION_ALERT") {
                                    pushNotification({
                                        id: notifKey,
                                        type: "SECURITY",
                                        title: "Shield WAF Event Logged",
                                        message: `${d.attackType || "Attack"} intercepted from ${d.ip} (${d.city || "Unknown"}, ${d.country || "LR"}). Target: ${d.attemptedUsername || "Platform"}`,
                                        details: {
                                            ip: d.ip,
                                            city: d.city,
                                            country: d.country,
                                            region: d.region,
                                            deviceFingerprint: d.deviceFingerprint,
                                            attemptedUsername: d.attemptedUsername,
                                            attackType: d.attackType,
                                            maliciousPayload: d.maliciousPayload,
                                            targetUrl: d.targetUrl,
                                            severity: d.severity || "CRITICAL"
                                        },
                                        timestamp: new Date(ev.createdAt),
                                        read: true
                                    });
                                } else if (ev.action === "EMERGENCY_SOS_PANIC") {
                                    pushNotification({
                                        id: notifKey,
                                        type: "SOS",
                                        title: "🚨 CRITICAL SOS PANIC ALERT",
                                        message: `Emergency signal from ${d.clientName || "User"} (${d.originAddress || "Live Location"})`,
                                        details: {
                                            rideId: d.rideId,
                                            clientName: d.clientName,
                                            clientPhone: d.clientPhone,
                                            driverName: d.driverName,
                                            driverPhone: d.driverPhone,
                                            origin: d.originAddress,
                                            destination: d.destAddress,
                                            reason: d.reason,
                                            lat: d.lat,
                                            lng: d.lng
                                        },
                                        timestamp: new Date(ev.createdAt),
                                        read: false
                                    });
                                } else if (ev.action === "RIDE_REQUESTED") {
                                    pushNotification({
                                        id: notifKey,
                                        type: "REQUEST",
                                        title: d.driverName ? `🚨 Ride Request Placed for ${d.driverName}` : "🚨 New Ride Request Placed",
                                        message: d.driverName
                                            ? `${d.clientName || "Client"} placed a ride request to driver ${d.driverName} from ${d.originAddress || "Pickup"} to ${d.destAddress || "Destination"}.`
                                            : `${d.clientName || "Client"} placed a ride request from ${d.originAddress || "Pickup"} to ${d.destAddress || "Destination"}.`,
                                        details: {
                                            rideId: d.rideId,
                                            clientName: d.clientName,
                                            clientPhone: d.guestPhone,
                                            driverName: d.driverName,
                                            origin: d.originAddress,
                                            destination: d.destAddress,
                                            fare: d.fare,
                                            vehicleType: d.vehicleType
                                        },
                                        timestamp: new Date(ev.createdAt),
                                        read: false
                                    });
                                } else if (ev.action === "RIDE_ACCEPTED") {
                                    pushNotification({
                                        id: notifKey,
                                        type: "ACCEPTED",
                                        title: "✅ Driver Accepted Ride",
                                        message: `${d.driverName || "Driver"} accepted ride for ${d.clientName || "Client"}.`,
                                        details: {
                                            rideId: d.rideId,
                                            clientName: d.clientName,
                                            driverName: d.driverName,
                                            origin: d.originAddress,
                                            destination: d.destAddress
                                        },
                                        timestamp: new Date(ev.createdAt),
                                        read: false
                                    });
                                }
                            }
                        });
                    }
                }
            } catch (e) { }
        };

        pollNotifications();
        const pollInterval = setInterval(pollNotifications, 2500);

        let dispatchChannel: BroadcastChannel | null = null;
        try {
            dispatchChannel = new BroadcastChannel("africab_dispatch");
            dispatchChannel.onmessage = () => pollNotifications();
        } catch {}

        return () => {
            if (eventSource) eventSource.close();
            clearInterval(pollInterval);
            dispatchChannel?.close();
        };
    }, []);

    const unreadCount = notifications.filter(n => !n.read).length;

    const markAllRead = () => {
        setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    };

    return (
        <>
            {/* Header Sound/Popup Unlock & Notification Bell Action */}
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={handleEnableAlertsAndTest}
                    className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-2xl text-[10px] font-black uppercase tracking-wider border transition-all shadow-sm cursor-pointer ${
                        audioUnlocked && notifPermission === "granted"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                            : "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100 animate-pulse"
                    }`}
                    title="Enable and test popup notifications and alert sound on this device"
                >
                    {soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
                    <span className="hidden sm:inline">{audioUnlocked && notifPermission === "granted" ? "Alerts Active" : "Enable Sound & Popups"}</span>
                    <span className="sm:hidden">{audioUnlocked && notifPermission === "granted" ? "Alerts On" : "Enable Alerts"}</span>
                </button>
                <div className="relative inline-block text-left">
                    <button
                        onClick={() => {
                            unlockAlertAudio();
                            setIsOpen(!isOpen);
                            if (!isOpen) markAllRead();
                        }}
                        className="relative p-2.5 rounded-2xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 transition-all shadow-sm flex items-center justify-center group"
                        title="Platform Dispatch & Ride Alerts"
                    >
                    <Bell size={18} className={unreadCount > 0 ? "text-red-600 animate-bounce" : "text-slate-600"} />
                    {unreadCount > 0 && (
                        <span className="absolute -top-1 -right-1 w-5 h-5 bg-red-600 text-white rounded-full text-[10px] font-black flex items-center justify-center shadow-md animate-pulse">
                            {unreadCount > 9 ? "9+" : unreadCount}
                        </span>
                    )}
                </button>

                {/* Dropdown Notification Drawer */}
                {isOpen && (
                    <div className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-auto sm:mt-3 w-[calc(100vw-1.5rem)] sm:w-96 max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-100 z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
                        <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <Bell size={16} className="text-yellow-400" />
                                <span className="font-black text-xs uppercase tracking-wider">Live Dispatch Alerts</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => setSoundEnabled(!soundEnabled)}
                                    className="p-1 text-slate-400 hover:text-white transition-colors"
                                    title={soundEnabled ? "Mute audio alerts" : "Enable audio alerts"}
                                >
                                    {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} className="text-red-400" />}
                                </button>
                                <button onClick={() => setIsOpen(false)} className="p-1 text-slate-400 hover:text-white">
                                    <X size={15} />
                                </button>
                            </div>
                        </div>

                        <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
                            {notifications.length === 0 ? (
                                <div className="p-8 text-center text-slate-400">
                                    <Bell size={28} className="mx-auto mb-2 opacity-30" />
                                    <p className="text-xs font-bold">No recent alerts</p>
                                    <p className="text-[10px] text-slate-400 mt-1">New ride bookings, SOS signals, and driver acceptances will stream here live.</p>
                                </div>
                            ) : (
                                notifications.map((n) => (
                                    <div key={n.id} className={`p-4 transition-colors hover:bg-slate-50 ${n.type === "SOS" ? "bg-red-100/70 border-l-4 border-red-600" : !n.read ? "bg-red-50/40" : ""}`}>
                                        <div className="flex items-start justify-between gap-2 mb-1">
                                            <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border ${n.type === "SECURITY"
                                                ? "bg-black text-red-400 border-red-600 animate-pulse"
                                                : n.type === "SOS"
                                                    ? "bg-red-600 text-white border-red-700 animate-pulse"
                                                    : n.type === "REQUEST"
                                                        ? "bg-red-100 text-red-700 border-red-200"
                                                        : "bg-emerald-100 text-emerald-700 border-emerald-200"
                                                }`}>
                                                {n.type === "SECURITY" ? "🛑 CYBER INTRUSION" : n.type === "SOS" ? "🚨 SOS EMERGENCY" : n.type === "REQUEST" ? "NEW REQUEST" : "ACCEPTED"}
                                            </span>
                                            <span className="text-[10px] text-slate-400 font-mono">
                                                {new Date(n.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                                            </span>
                                        </div>
                                        <p className="text-xs font-black text-slate-900 mt-1">{n.title}</p>
                                        <p className="text-xs text-slate-600 font-medium mt-0.5">{n.message}</p>
                                        {n.details?.origin && (
                                            <div className="mt-2 text-[11px] font-semibold text-slate-500 bg-slate-100/80 p-2 rounded-xl space-y-1">
                                                <div className="flex items-center gap-1.5 truncate">
                                                    <MapPin size={12} className="text-red-500 shrink-0" />
                                                    <span className="truncate">{n.details.origin}</span>
                                                </div>
                                                {n.details.destination && (
                                                    <div className="flex items-center gap-1.5 truncate">
                                                        <Navigation size={12} className="text-slate-800 shrink-0" />
                                                        <span className="truncate">{n.details.destination}</span>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>

                        <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                            <button
                                type="button"
                                onClick={handleEnableAlertsAndTest}
                                className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200 transition-colors cursor-pointer"
                            >
                                Test Sound &amp; Popup
                            </button>
                            <Link
                                href="/admin/dispatch"
                                onClick={() => setIsOpen(false)}
                                className="text-xs font-bold text-red-600 hover:text-red-700 flex items-center gap-1"
                            >
                                <span>Go to Dispatch</span> →
                            </Link>
                        </div>
                    </div>
                )}
                </div>
            </div>

            {/* CRITICAL SOS EMERGENCY MODAL / OVERLAY */}
            {emergencySos && (
                <div className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-red-950/80 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-3xl shadow-2xl border-4 border-red-600 animate-in zoom-in-95 duration-200">
                        {/* Header Banner */}
                        <div className="bg-red-600 text-white p-6 relative overflow-hidden">
                            <div className="absolute top-0 right-0 -mr-8 -mt-8 w-32 h-32 bg-white/10 rounded-full blur-2xl pointer-events-none" />
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2.5">
                                    <div className="w-10 h-10 rounded-2xl bg-white text-red-600 flex items-center justify-center shadow-lg animate-bounce">
                                        <Siren className="w-6 h-6" />
                                    </div>
                                    <div>
                                        <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 px-2.5 py-0.5 rounded-full inline-block">
                                            LIVE DISTRESS SIGNAL
                                        </span>
                                        <h3 className="text-xl font-black tracking-tight">CRITICAL SOS PANIC ALERT</h3>
                                    </div>
                                </div>
                                <button
                                    onClick={() => {
                                        markAlarmDismissed(emergencySos.id);
                                        setEmergencySos(null);
                                    }}
                                    className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        {/* Details */}
                        <div className="p-6 space-y-4">
                            <div className="p-4 bg-red-50 rounded-2xl border border-red-200 text-red-900 space-y-2">
                                <div className="flex justify-between items-start">
                                    <div>
                                        <p className="text-xs font-bold uppercase tracking-wider text-red-600">Passenger / Reporter</p>
                                        <h4 className="text-lg font-black">{emergencySos.details?.clientName || "Client"}</h4>
                                    </div>
                                    {emergencySos.details?.clientPhone && (
                                        <a
                                            href={`tel:${emergencySos.details.clientPhone}`}
                                            className="px-3 py-1.5 bg-red-600 text-white rounded-xl text-xs font-black flex items-center gap-1 shadow-md hover:bg-red-700"
                                        >
                                            <Phone size={13} /> Call Rider
                                        </a>
                                    )}
                                </div>
                                <p className="text-xs font-medium text-red-800">
                                    Reason: {emergencySos.details?.reason || "Emergency Panic Button Triggered"}
                                </p>
                            </div>

                            {/* Driver / Trip Location */}
                            <div className="space-y-2 text-xs font-bold text-gray-700 bg-gray-50 p-4 rounded-2xl border border-gray-100">
                                <div className="flex items-center gap-2">
                                    <MapPin className="text-red-500 w-4 h-4 shrink-0" />
                                    <span className="text-gray-900 font-black">Location:</span>
                                    <span className="truncate text-gray-600">{emergencySos.details?.origin || "Monrovia Corridor"}</span>
                                </div>
                                {emergencySos.details?.driverName && (
                                    <div className="flex items-center justify-between pt-2 border-t border-gray-200">
                                        <div>
                                            <span className="text-gray-500 font-normal">Driver: </span>
                                            <span className="font-bold text-gray-900">{emergencySos.details.driverName}</span>
                                            {emergencySos.details.vehicleModel && (
                                                <span className="text-gray-500 ml-1">({emergencySos.details.vehicleModel})</span>
                                            )}
                                        </div>
                                        {emergencySos.details.driverPhone && (
                                            <a
                                                href={`tel:${emergencySos.details.driverPhone}`}
                                                className="text-xs text-blue-600 font-bold hover:underline flex items-center gap-1"
                                            >
                                                <Phone size={12} /> Call Driver
                                            </a>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Emergency Actions Grid */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                                <a
                                    href="tel:911"
                                    className="py-3.5 px-4 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-red-500/20 active:scale-95 transition-all text-center"
                                >
                                    <Phone size={16} /> Contact LNP (911)
                                </a>
                                <Link
                                    href="/admin/dispatch"
                                    onClick={() => setEmergencySos(null)}
                                    className="py-3.5 px-4 bg-gray-900 hover:bg-black text-white rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-all text-center"
                                >
                                    <Navigation size={16} /> Open Dispatch Map
                                </Link>
                            </div>

                            <button
                                onClick={() => {
                                    markAlarmDismissed(emergencySos.id);
                                    setEmergencySos(null);
                                }}
                                className="w-full py-2.5 text-center text-xs font-bold text-gray-500 hover:text-gray-900"
                            >
                                Acknowledge &amp; Dismiss Alert
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* CYBER INTRUSION ALERT MODAL / OVERLAY */}
            {securityAlert && (
                <div className="fixed inset-0 z-[450] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-slate-950 text-white rounded-3xl shadow-2xl border-2 border-red-500 animate-in zoom-in-95 duration-200">
                        {/* Header Banner */}
                        <div className="bg-gradient-to-r from-red-600 via-red-700 to-black text-white p-6 relative overflow-hidden">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                    <div className="w-12 h-12 rounded-2xl bg-white text-red-600 flex items-center justify-center shadow-lg animate-pulse">
                                        <ShieldAlert size={28} />
                                    </div>
                                    <div>
                                        <span className="text-[10px] font-black uppercase tracking-widest bg-black/40 text-red-200 px-2.5 py-0.5 rounded-full inline-block border border-red-400/30">
                                            SHIELD WAF • INTRUSION INTERCEPTED
                                        </span>
                                        <h3 className="text-xl font-black tracking-tight mt-0.5">CYBER ATTACK BLOCKED</h3>
                                    </div>
                                </div>
                                <button
                                    onClick={() => setSecurityAlert(null)}
                                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
                                >
                                    <X className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        {/* Intruder Telemetry & Coordinates */}
                        <div className="p-6 space-y-4">
                            <div className="grid grid-cols-2 gap-3 text-xs">
                                <div className="p-3 bg-white/5 border border-white/10 rounded-2xl">
                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Targeted Username</span>
                                    <span className="text-sm font-black text-yellow-400 truncate block mt-0.5">
                                        {securityAlert.details?.attemptedUsername || "Anonymous Attacker"}
                                    </span>
                                </div>
                                <div className="p-3 bg-white/5 border border-white/10 rounded-2xl">
                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Attack Vector</span>
                                    <span className="text-sm font-black text-red-400 truncate block mt-0.5">
                                        {securityAlert.details?.attackType || "INTRUSION"}
                                    </span>
                                </div>
                            </div>

                            {/* Attacker Origin & Geolocation */}
                            <div className="p-4 bg-red-950/40 border border-red-500/30 rounded-2xl space-y-2 text-xs">
                                <div className="flex items-center justify-between">
                                    <span className="text-slate-400 font-bold uppercase text-[10px]">Attacker Origin IP:</span>
                                    <span className="font-mono font-black text-red-300 text-sm">{securityAlert.details?.ip || "Unknown"}</span>
                                </div>
                                <div className="flex items-center justify-between border-t border-white/5 pt-2">
                                    <span className="text-slate-400 font-bold uppercase text-[10px]">Physical Geolocation:</span>
                                    <span className="font-bold text-white">
                                        📍 {securityAlert.details?.city || "Unknown City"}, {securityAlert.details?.region || ""}, {securityAlert.details?.country || "LR"}
                                    </span>
                                </div>
                                <div className="flex items-center justify-between border-t border-white/5 pt-2">
                                    <span className="text-slate-400 font-bold uppercase text-[10px]">Device / Hardware Fingerprint:</span>
                                    <span className="font-mono text-[11px] text-emerald-400 truncate max-w-[200px]">
                                        {securityAlert.details?.deviceFingerprint || "N/A"}
                                    </span>
                                </div>
                            </div>

                            {/* Malicious Payload Intercepted */}
                            {securityAlert.details?.maliciousPayload && (
                                <div className="p-3 bg-black/60 border border-white/10 rounded-2xl">
                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-1">
                                        Intercepted Exploit Payload:
                                    </span>
                                    <pre className="text-[11px] font-mono text-red-300 bg-red-950/20 p-2 rounded-xl overflow-x-auto whitespace-pre-wrap break-all border border-red-900/40">
                                        {securityAlert.details.maliciousPayload}
                                    </pre>
                                </div>
                            )}

                            {/* Defense Status & Action */}
                            <div className="flex items-center justify-between p-3 bg-emerald-950/40 border border-emerald-500/30 rounded-2xl text-xs text-emerald-300">
                                <span className="font-bold flex items-center gap-1.5">
                                    <CheckCircle2 size={15} /> Request Terminated • IP Auto-Blacklisted (15m)
                                </span>
                            </div>

                            <button
                                onClick={() => setSecurityAlert(null)}
                                className="w-full py-3.5 bg-red-600 hover:bg-red-700 text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-all shadow-lg active:scale-95 cursor-pointer"
                            >
                                Acknowledge &amp; Dismiss Incident
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Floating Live Pop-Up Alert for Ride Requests & Driver Updates */}
            {activeToast && !emergencySos && (
                <div className="fixed top-4 sm:top-6 left-4 right-4 sm:left-auto sm:right-6 z-[380] sm:max-w-md sm:w-full animate-in slide-in-from-top-4 fade-in duration-300 pointer-events-auto">
                    <div className={`p-5 rounded-3xl shadow-2xl border-2 backdrop-blur-xl ${activeToast.type === "REQUEST"
                        ? "bg-slate-950/95 text-white border-amber-400 shadow-amber-950/50"
                        : "bg-slate-900/95 text-white border-emerald-500/40 shadow-emerald-950/40"
                        }`}>
                        <div className="flex items-start justify-between gap-3 mb-2">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <span className={`w-3 h-3 rounded-full shrink-0 ${activeToast.type === "REQUEST" ? "bg-amber-400 animate-ping" : "bg-emerald-400"}`} />
                                <h4 className="text-sm font-black tracking-tight truncate">{activeToast.title}</h4>
                            </div>
                            <button
                                onClick={() => {
                                    stopAdminRing();
                                    setActiveToast(null);
                                }}
                                className="text-slate-400 hover:text-white p-1 shrink-0"
                                title="Dismiss alert"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <p className="text-xs font-semibold text-slate-200 mb-3">{activeToast.message}</p>

                        {audioBlocked && (
                            <button
                                type="button"
                                onClick={handleEnableAlertsAndTest}
                                className="w-full mb-3 py-2 px-3 bg-red-600 hover:bg-red-500 text-white rounded-xl font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-2 animate-pulse cursor-pointer"
                            >
                                <Volume2 size={14} /> Sound blocked by browser — Tap to Hear Alarm
                            </button>
                        )}

                        {(activeToast.details?.driverName || activeToast.details?.clientPhone || activeToast.details?.fare) && (
                            <div className="flex flex-wrap gap-1.5 mb-3">
                                {activeToast.details.driverName && (
                                    <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-amber-400/20 text-amber-300 border border-amber-400/40 flex items-center gap-1">
                                        <Car size={11} /> Driver: {activeToast.details.driverName}
                                    </span>
                                )}
                                {activeToast.details.fare && (
                                    <span className="text-[10px] font-black uppercase px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                                        ${Number(activeToast.details.fare).toFixed(2)}
                                    </span>
                                )}
                                {activeToast.details.clientPhone && (
                                    <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-full bg-white/10 text-slate-200">
                                        {activeToast.details.clientPhone}
                                    </span>
                                )}
                            </div>
                        )}

                        {activeToast.details?.origin && (
                            <div className="bg-white/10 rounded-2xl p-3 text-xs space-y-1.5 mb-3 font-medium">
                                <div className="flex items-center gap-2 text-slate-200">
                                    <MapPin size={13} className="text-emerald-400 shrink-0" />
                                    <span className="truncate">{activeToast.details.origin}</span>
                                </div>
                                <div className="flex items-center gap-2 text-slate-200">
                                    <Navigation size={13} className="text-amber-400 shrink-0" />
                                    <span className="truncate">{activeToast.details.destination}</span>
                                </div>
                            </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => {
                                    stopAdminRing();
                                    setActiveToast(null);
                                }}
                                className="px-3 py-2 bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold rounded-xl transition-all"
                            >
                                Dismiss &amp; Mute
                            </button>
                            <Link
                                href="/admin/dispatch"
                                onClick={() => {
                                    stopAdminRing();
                                    setActiveToast(null);
                                }}
                                className="px-4 py-2 bg-amber-400 hover:bg-amber-300 text-black text-xs font-black rounded-xl transition-all shadow-md active:scale-95"
                            >
                                View Dispatch Terminal
                            </Link>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
