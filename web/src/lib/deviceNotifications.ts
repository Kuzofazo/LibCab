/**
 * Cross-Platform OS / Browser Notification Helper — AfriCab
 *
 * Uses ServiceWorkerRegistration.showNotification() FIRST (required on Android
 * Chrome and iOS Home-Screen PWAs where `new Notification()` throws), and
 * falls back to desktop `new Notification()` when the Service Worker is not ready.
 */

import { unlockAlertAudio } from "@/lib/alertSound";

export interface DeviceNotificationOptions {
    title: string;
    body: string;
    tag?: string;
    url?: string;
    requireInteraction?: boolean;
    renotify?: boolean;
    vibrate?: number[];
    rideId?: string;
}

export function getDeviceNotificationPermission(): NotificationPermission | "unsupported" {
    if (typeof window === "undefined" || typeof Notification === "undefined") {
        return "unsupported";
    }
    return Notification.permission;
}

export async function requestDeviceNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
    await unlockAlertAudio();
    if (typeof window === "undefined" || typeof Notification === "undefined") {
        return "unsupported";
    }
    if (Notification.permission === "granted" || Notification.permission === "denied") {
        return Notification.permission;
    }
    try {
        return await Notification.requestPermission();
    } catch {
        return Notification.permission;
    }
}

export async function showDeviceNotification(opts: DeviceNotificationOptions): Promise<boolean> {
    if (typeof window === "undefined" || typeof Notification === "undefined") {
        return false;
    }
    if (Notification.permission !== "granted") {
        return false;
    }

    const notificationOptions: NotificationOptions & {
        renotify?: boolean;
        vibrate?: number[];
        silent?: boolean;
    } = {
        body: opts.body,
        icon: "/africab-logo.png",
        badge: "/favicon.ico",
        tag: opts.tag || `africab-${Date.now()}`,
        renotify: opts.renotify ?? true,
        requireInteraction: opts.requireInteraction ?? true,
        silent: false,
        vibrate: opts.vibrate ?? [300, 120, 300, 120, 450],
        data: {
            url: opts.url || "/",
            rideId: opts.rideId,
        },
    };

    // 1. Primary path: Service Worker showNotification (works on Android, iOS PWA, Windows, macOS)
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        try {
            const reg = await Promise.race<ServiceWorkerRegistration | null>([
                navigator.serviceWorker.ready,
                new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
            ]);
            if (reg && typeof reg.showNotification === "function") {
                await reg.showNotification(opts.title, notificationOptions);
                return true;
            }
        } catch {
            // Fall through to desktop Notification constructor
        }
    }

    // 2. Fallback path: Desktop Notification constructor
    try {
        const n = new Notification(opts.title, notificationOptions);
        n.onclick = () => {
            try {
                window.focus();
                if (opts.url && window.location.pathname !== opts.url) {
                    window.location.href = opts.url;
                }
                n.close();
            } catch {}
        };
        return true;
    } catch {
        return false;
    }
}
