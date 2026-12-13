import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { GET as adminNotificationsGet } from "@/app/api/admin/notifications/route";
import { prisma } from "@/lib/db";
import { showDeviceNotification } from "@/lib/deviceNotifications";
import { playAlertSound, startAlertRingLoop, stopAlertRingLoop } from "@/lib/alertSound";

vi.mock("@/lib/db", () => ({
    prisma: {
        dispatcherLog: {
            findMany: vi.fn(),
        },
        ride: {
            findMany: vi.fn(),
        },
    },
}));

describe("Admin & Driver Live Notification Popup & Sound System", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("GET /api/admin/notifications merges DispatcherLog and fresh Ride requests without duplicating rides", async () => {
        const now = new Date("2026-12-12T21:10:00Z");

        vi.mocked(prisma.dispatcherLog.findMany).mockResolvedValue([
            {
                id: "log-1",
                action: "RIDE_REQUESTED",
                createdAt: now,
                details: JSON.stringify({
                    rideId: "ride-100",
                    clientName: "Alice Johnson",
                    driverId: "drv-1",
                    driverName: "Theo Paye",
                    originAddress: "Broad Street, Monrovia",
                    destAddress: "Sinkor 12th Street",
                    fare: 8.5,
                    vehicleType: "Car",
                }),
            } as any,
        ]);

        // Both ride-100 (already in log) and ride-200 (missing from log) returned by Ride query
        vi.mocked(prisma.ride.findMany).mockResolvedValue([
            {
                id: "ride-100",
                bookingReference: "AC-100",
                originAddress: "Broad Street, Monrovia",
                destAddress: "Sinkor 12th Street",
                vehicleType: "Car",
                rideCategory: "Regular",
                paymentMethod: "MOMO",
                driverId: "drv-1",
                fare: 8.5,
                createdAt: now,
                rider: { name: "Alice Johnson", phone: "088000001" },
                driver: { user: { name: "Theo Paye", phone: "088000002" } },
            },
            {
                id: "ride-200",
                bookingReference: "AC-200",
                guestName: "Moses Kollie",
                guestPhone: "088123456",
                originAddress: "Red Light Market",
                destAddress: "ELWA Junction",
                vehicleType: "Car",
                rideCategory: "Comfort",
                paymentMethod: "CASH",
                driverId: "drv-2",
                fare: 6.0,
                createdAt: now,
                rider: null,
                driver: { user: { name: "John Paye", phone: "088222333" } },
            },
        ] as any);

        const req = new Request("http://localhost/api/admin/notifications?since=" + (Date.now() - 10_000));
        const res = await adminNotificationsGet(req);
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toContain("no-store");
        expect(body.events).toHaveLength(2);
        expect(body.events[0].details.rideId).toBe("ride-100");
        expect(body.events[0].details.driverName).toBe("Theo Paye");
        expect(body.events[1].details.rideId).toBe("ride-200");
        expect(body.events[1].details.clientName).toBe("Moses Kollie");
        expect(body.events[1].details.driverName).toBe("John Paye");
    });

    it("GET /api/admin/notifications clamps future client since timestamps to avoid hiding new rides", async () => {
        vi.mocked(prisma.dispatcherLog.findMany).mockResolvedValue([]);
        vi.mocked(prisma.ride.findMany).mockResolvedValue([]);

        const futureClientSince = Date.now() + 3_600_000; // +1 hour client skew
        const req = new Request(`http://localhost/api/admin/notifications?since=${futureClientSince}`);
        const res = await adminNotificationsGet(req);
        expect(res.status).toBe(200);

        const rideFindCall = vi.mocked(prisma.ride.findMany).mock.calls[0]?.[0] as any;
        const queriedSince: Date = rideFindCall?.where?.createdAt?.gt;
        expect(queriedSince).toBeInstanceOf(Date);
        expect(queriedSince.getTime()).toBeLessThanOrEqual(Date.now());
    });

    it("showDeviceNotification uses ServiceWorker showNotification first for phone & desktop compatibility", async () => {
        const showNotificationMock = vi.fn(async () => {});
        const origNotification = globalThis.Notification;
        const origNavigator = globalThis.navigator;

        vi.stubGlobal("Notification", { permission: "granted" });
        vi.stubGlobal("navigator", {
            serviceWorker: {
                ready: Promise.resolve({ showNotification: showNotificationMock }),
            },
        });

        const ok = await showDeviceNotification({
            title: "🚖 New AfriCab Ride Request!",
            body: "Passenger: Alice • Pickup: Sinkor",
            tag: "africab-ride-1",
            url: "/driver",
            rideId: "ride-1",
        });

        expect(ok).toBe(true);
        expect(showNotificationMock).toHaveBeenCalledWith(
            "🚖 New AfriCab Ride Request!",
            expect.objectContaining({
                body: "Passenger: Alice • Pickup: Sinkor",
                tag: "africab-ride-1",
                requireInteraction: true,
                renotify: true,
                silent: false,
                data: { url: "/driver", rideId: "ride-1" },
            })
        );

        vi.stubGlobal("Notification", origNotification);
        vi.stubGlobal("navigator", origNavigator);
    });

    it("synthesizes audio alerts safely and repeats ringtone until stopped", () => {
        const oscMock = {
            type: "sine",
            frequency: { setValueAtTime: vi.fn() },
            connect: vi.fn(),
            start: vi.fn(),
            stop: vi.fn(),
        };
        const gainMock = {
            gain: {
                setValueAtTime: vi.fn(),
                linearRampToValueAtTime: vi.fn(),
                exponentialRampToValueAtTime: vi.fn(),
            },
            connect: vi.fn(),
        };
        const fakeCtx = {
            state: "running",
            currentTime: 0,
            destination: {},
            resume: vi.fn(async () => {}),
            createOscillator: vi.fn(() => oscMock),
            createGain: vi.fn(() => gainMock),
        };

        class MockAudioContext {
            state = fakeCtx.state;
            currentTime = fakeCtx.currentTime;
            destination = fakeCtx.destination;
            resume = fakeCtx.resume;
            createOscillator = fakeCtx.createOscillator;
            createGain = fakeCtx.createGain;
        }

        const origAudio = globalThis.Audio;
        const origAudioCtx = (globalThis as any).window?.AudioContext;
        vi.stubGlobal("Audio", class MockAudio {
            src = "";
            preload = "";
            volume = 1;
            currentTime = 0;
            pause = vi.fn();
            play = vi.fn(() => undefined);
        });
        if (!(globalThis as any).window) {
            vi.stubGlobal("window", { AudioContext: MockAudioContext });
        } else {
            (globalThis as any).window.AudioContext = MockAudioContext;
        }

        expect(playAlertSound("ADMIN_REQUEST")).toBe(true);
        expect(fakeCtx.createOscillator).toHaveBeenCalledTimes(6);

        const initialCalls = fakeCtx.createOscillator.mock.calls.length;
        const loop = startAlertRingLoop("DRIVER_REQUEST", 2000);
        expect(fakeCtx.createOscillator.mock.calls.length).toBeGreaterThan(initialCalls);

        const afterStartCalls = fakeCtx.createOscillator.mock.calls.length;
        vi.advanceTimersByTime(2100);
        expect(fakeCtx.createOscillator.mock.calls.length).toBeGreaterThan(afterStartCalls);

        stopAlertRingLoop(loop);
        const afterStopCalls = fakeCtx.createOscillator.mock.calls.length;
        vi.advanceTimersByTime(4500);
        expect(fakeCtx.createOscillator.mock.calls.length).toBe(afterStopCalls);

        vi.stubGlobal("Audio", origAudio);
        if ((globalThis as any).window && origAudioCtx !== undefined) {
            (globalThis as any).window.AudioContext = origAudioCtx;
        }
    });
});
