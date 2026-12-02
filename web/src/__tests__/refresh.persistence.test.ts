import { beforeEach, describe, expect, it, vi } from "vitest";

const {
    mockVerifyJWT,
    mockRefundRideDeposit,
    mockPublish,
    mockAutoDispatchRide,
    mockCacheDelete,
    mockPrisma,
} = vi.hoisted(() => ({
    mockVerifyJWT: vi.fn(),
    mockRefundRideDeposit: vi.fn().mockResolvedValue(undefined),
    mockPublish: vi.fn(),
    mockAutoDispatchRide: vi.fn().mockResolvedValue(undefined),
    mockCacheDelete: vi.fn(),
    mockPrisma: {
        ride: {
            create: vi.fn(),
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            findMany: vi.fn(),
            update: vi.fn(),
        },
        user: {
            findUnique: vi.fn(),
            create: vi.fn(),
        },
        driverProfile: {
            findUnique: vi.fn(),
            findMany: vi.fn(),
        },
        rideOffer: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findMany: vi.fn(),
        },
        dispatcherLog: {
            create: vi.fn().mockResolvedValue({ id: "log-1" }),
        },
    },
}));

vi.mock("@/lib/db", () => ({
    prisma: mockPrisma,
}));

vi.mock("@/lib/auth", () => ({
    verifyJWT: mockVerifyJWT,
}));

vi.mock("@/lib/sse", () => ({
    rideStreamManager: {
        publish: mockPublish,
    },
}));

vi.mock("@/services/dispatchEngine", () => ({
    DispatchEngine: {
        autoDispatchRide: mockAutoDispatchRide,
    },
}));

vi.mock("@/lib/walletService", () => ({
    refundRideDeposit: mockRefundRideDeposit,
    checkDriverEligibility: vi.fn().mockResolvedValue({ eligible: true }),
    deductRideDeposit: vi.fn().mockResolvedValue(undefined),
    calculateRideDeposit: vi.fn().mockReturnValue(0),
}));

vi.mock("@/lib/cache", () => ({
    memoryCache: {
        get: vi.fn(),
        set: vi.fn(),
        delete: mockCacheDelete,
    },
}));

vi.mock("@/lib/idempotency", () => ({
    idempotencyStore: {
        get: vi.fn().mockReturnValue(undefined),
        set: vi.fn(),
    },
}));

vi.mock("@/services/pushNotificationService", () => ({
    PushNotificationService: {
        notifyDriver: vi.fn().mockResolvedValue(undefined),
        notifyAllAdmins: vi.fn().mockResolvedValue(undefined),
        sendToRole: vi.fn().mockResolvedValue(undefined),
    },
}));

import { POST as createRide } from "@/app/api/rides/route";
import { PATCH as patchGuestRide } from "@/app/api/rides/guest/route";
import { GET as getPublicRide } from "@/app/api/rides/[id]/public/route";

describe("Ride persistence across refresh & guest cancellation", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("POST /api/rides defaults riderId to authenticated RIDER userId when omitted", async () => {
        mockVerifyJWT.mockResolvedValue({
            userId: "rider-user-123",
            email: "rider@africab.com",
            role: "RIDER",
        });
        mockPrisma.user.findUnique.mockResolvedValue({
            id: "rider-user-123",
            name: "Grace Kollie",
            email: "rider@africab.com",
            phone: "+231770000111",
        });
        mockPrisma.driverProfile.findMany.mockResolvedValue([]);
        mockPrisma.ride.create.mockResolvedValue({
            id: "ride-auth-1",
            riderId: "rider-user-123",
            bookingReference: "AFR-2026",
            status: "PENDING",
            originAddress: "Congo Town",
            destAddress: "Sinkor",
            originLat: 6.29,
            originLng: -10.75,
            destLat: 6.3,
            destLng: -10.78,
            fare: 350,
            rideType: "Economy",
            rider: { id: "rider-user-123", name: "Grace Kollie", email: "rider@africab.com" },
            driver: null,
        });

        const req = new Request("http://localhost/api/rides", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer valid-rider-jwt",
            },
            body: JSON.stringify({
                originAddress: "Congo Town",
                destAddress: "Sinkor",
                originLat: 6.29,
                originLng: -10.75,
                destLat: 6.3,
                destLng: -10.78,
                fare: 350,
                rideType: "Economy",
            }),
        });

        const res = await createRide(req);
        expect(res.status).toBe(200);

        const body = await res.json();
        expect(body.riderId).toBe("rider-user-123");
        expect(mockPrisma.ride.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    riderId: "rider-user-123",
                }),
            })
        );
    });

    it("GET /api/rides/[id]/public returns no-store headers and full state for refresh restore", async () => {
        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-pub-1",
            bookingReference: "AFR-PUB1",
            status: "ASSIGNED",
            rideType: "Economy",
            originAddress: "Sinkor",
            destAddress: "Red Light",
            originLat: 6.3,
            originLng: -10.78,
            destLat: 6.28,
            destLng: -10.7,
            fare: 500,
            paymentStatus: "PENDING",
            paymentMethod: "MOBILE_MONEY",
            paymentAwaitingPassenger: false,
            cancelledAfterStart: false,
            cancellationFare: null,
            isSharingActive: false,
            createdAt: new Date("2026-12-02T10:00:00Z"),
            updatedAt: new Date("2026-12-02T10:02:00Z"),
            stops: [
                {
                    id: "stop-1",
                    address: "ELWA Junction",
                    lat: 6.27,
                    lng: -10.71,
                    order: 1,
                    completed: false,
                },
            ],
            driver: {
                id: "drv-1",
                user: { name: "Driver One", phone: "077000000" },
                vehicleModel: "Toyota Corolla",
                vehicleColor: "Silver",
                vehicleType: "Car",
                licensePlate: "LIB-100",
                rating: 4.9,
                reviewCount: 12,
                currentLat: 6.301,
                currentLng: -10.779,
                speed: 12,
                heading: 90,
            },
        });

        const res = await getPublicRide(
            new Request("http://localhost/api/rides/ride-pub-1/public"),
            { params: Promise.resolve({ id: "ride-pub-1" }) }
        );

        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toContain("no-store");

        const body = await res.json();
        expect(body.bookingReference).toBe("AFR-PUB1");
        expect(body.paymentMethod).toBe("MOBILE_MONEY");
        expect(body.paymentAwaitingPassenger).toBe(false);
        expect(body.stops).toHaveLength(1);
        expect(body.stops[0].address).toBe("ELWA Junction");
        expect(body.driver.currentLat).toBe(6.301);
    });

    it("PATCH /api/rides/guest rejects non-guest rides with 401", async () => {
        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-auth-99",
            status: "PENDING",
            riderId: "user-99",
            guestPhone: null,
            rider: { email: "authenticated@example.com" },
        });

        const req = new Request("http://localhost/api/rides/guest", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                rideId: "ride-auth-99",
                status: "CANCELLED",
            }),
        });

        const res = await patchGuestRide(req);
        expect(res.status).toBe(401);
        expect(mockPrisma.ride.update).not.toHaveBeenCalled();
    });

    it("PATCH /api/rides/guest cancels guest ride cleanly, refunds deposit, expires offers, and emits SSE events", async () => {
        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-guest-1",
            status: "ASSIGNED",
            riderId: "guest-user-1",
            guestPhone: "+231770000001",
            guestName: "Guest Customer",
            bookingReference: "AFR-G1",
            depositDeducted: true,
            driverId: "drv-1",
            rider: { email: "guest@africab.com" },
        });
        mockPrisma.ride.update.mockResolvedValue({
            id: "ride-guest-1",
            status: "CANCELLED",
            driverId: "drv-1",
            driver: {
                id: "drv-1",
                user: { id: "u-drv-1", name: "Driver One", phone: "077000", email: "d@africab.com" },
            },
        });

        const req = new Request("http://localhost/api/rides/guest", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                rideId: "ride-guest-1",
                status: "CANCELLED",
                reason: "Cancelled by guest customer",
            }),
        });

        const res = await patchGuestRide(req);
        expect(res.status).toBe(200);

        expect(mockRefundRideDeposit).toHaveBeenCalledWith("ride-guest-1", expect.any(String));
        expect(mockPrisma.rideOffer.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { rideId: "ride-guest-1", status: "PENDING" },
                data: expect.objectContaining({ status: "EXPIRED" }),
            })
        );
        expect(mockCacheDelete).toHaveBeenCalledWith("ride_details_ride-guest-1");
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "RIDE_CANCELLED",
                rideId: "ride-guest-1",
                driverId: "drv-1",
            })
        );
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "RIDE_UPDATED",
                rideId: "ride-guest-1",
                driverId: "drv-1",
            })
        );
    });
});
