import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyJWT, mockPublish, mockNotifyDrivers, mockAutoDispatch, mockCheckEligibility, mockPrisma } = vi.hoisted(() => ({
    mockVerifyJWT: vi.fn(),
    mockPublish: vi.fn(),
    mockNotifyDrivers: vi.fn().mockResolvedValue(undefined),
    mockAutoDispatch: vi.fn().mockResolvedValue(true),
    mockCheckEligibility: vi.fn().mockResolvedValue({
        eligible: true,
        balance: 5000,
        minBalance: 500,
        shortfall: 0,
        walletStatus: "ACTIVE",
    }),
    mockPrisma: {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        guestSession: {
            findUnique: vi.fn(),
            upsert: vi.fn().mockResolvedValue({ id: "sess-1", phone: "0880000000", isActive: true }),
        },
        user: {
            findUnique: vi.fn(),
            create: vi.fn(),
        },
        driverProfile: {
            findFirst: vi.fn(),
            findUnique: vi.fn(),
        },
        ride: {
            create: vi.fn(),
            findMany: vi.fn(),
            findFirst: vi.fn(),
        },
        rideOffer: {
            upsert: vi.fn().mockResolvedValue({ id: "offer-1" }),
            findMany: vi.fn(),
            findFirst: vi.fn(),
        },
        dispatcherLog: {
            create: vi.fn().mockResolvedValue({ id: "log-1" }),
        },
        rideStop: {},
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
        autoDispatchRide: mockAutoDispatch,
    },
}));

vi.mock("@/services/pushNotificationService", () => ({
    PushNotificationService: {
        notifyDriversOfRideRequest: mockNotifyDrivers,
    },
}));

vi.mock("@/lib/walletService", () => ({
    checkDriverEligibility: mockCheckEligibility,
    ensureDriverWallet: vi.fn().mockResolvedValue(null),
}));

import { POST as createGuestRide } from "@/app/api/rides/guest/route";
import { GET as getRides } from "@/app/api/rides/route";
import { GET as getDriverPendingOffers } from "@/app/api/driver/pending-offers/route";
import { GET as getRidesPendingOffers } from "@/app/api/rides/pending-offers/route";

describe("Customer -> Admin Dispatch -> Driver Real-Time Visibility", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("guest booking with selected driver creates ASSIGNED offer, logs DispatcherLog, and notifies Admin & Driver", async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: "guest-u1", email: "guest@africab.com" });
        mockPrisma.driverProfile.findFirst.mockResolvedValue({ id: "dp-1", userId: "drv-u1" });
        mockPrisma.driverProfile.findUnique.mockResolvedValue({
            pushToken: null,
            fcmToken: null,
            soundEnabled: true,
            vibrationEnabled: true,
        });
        mockPrisma.ride.create.mockResolvedValue({
            id: "ride-guest-1",
            status: "ASSIGNED",
            driverId: "dp-1",
            guestName: "Alice",
            guestPhone: "0881234567",
            originAddress: "Sinkor",
            destAddress: "Broad Street",
            fare: 12,
            vehicleType: "Car",
            rideCategory: "Regular",
            paymentMethod: "MOMO",
            bookingReference: "AC-ABC123",
            driver: { id: "dp-1", user: { id: "drv-u1", name: "Oscar", phone: "0770000001" } },
        });

        const res = await createGuestRide(
            new Request("http://localhost/api/rides/guest", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    pickup: "Sinkor",
                    destination: "Broad Street",
                    guestName: "Alice",
                    phone: "0881234567",
                    driverId: "dp-1",
                    fare: 12,
                }),
            })
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.status).toBe("ASSIGNED");
        expect(mockPrisma.rideOffer.upsert).toHaveBeenCalledTimes(1);
        expect(mockPrisma.dispatcherLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ action: "RIDE_REQUESTED" }),
            })
        );

        const eventTypes = mockPublish.mock.calls.map((c) => c[0].type);
        expect(eventTypes).toContain("RIDE_OFFER_RECEIVED");
        expect(eventTypes).toContain("DRIVER_ASSIGNED");
        expect(eventTypes).toContain("RIDE_REQUESTED");
    });

    it("GET /api/driver/pending-offers includes directly ASSIGNED rides and direct fallback", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "drv-u1", role: "DRIVER" });
        mockPrisma.driverProfile.findUnique.mockResolvedValue({ id: "dp-1", userId: "drv-u1" });
        mockPrisma.rideOffer.findMany.mockResolvedValue([]);
        mockPrisma.ride.findFirst.mockResolvedValue({
            id: "ride-assigned-1",
            status: "ASSIGNED",
            driverId: "dp-1",
            originAddress: "Mamba Point",
            destAddress: "ELWA",
            createdAt: new Date(),
            rider: { name: "Bob", phone: "+231770000002" },
        });

        const res = await getDriverPendingOffers();
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.offers).toHaveLength(1);
        expect(data.offers[0].rideId).toBe("ride-assigned-1");

        // Verify query does not exclude ASSIGNED rides with driverId set
        const offerWhere = mockPrisma.rideOffer.findMany.mock.calls[0][0].where;
        expect(offerWhere.ride.status.in).toContain("ASSIGNED");
        expect(offerWhere.ride.OR).toEqual([{ driverId: null }, { driverId: "dp-1" }]);
    });

    it("GET /api/rides/pending-offers recovers ASSIGNED ride when offer expired or missing", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "drv-u1", role: "DRIVER" });
        mockPrisma.driverProfile.findUnique.mockResolvedValue({ id: "dp-1", userId: "drv-u1" });
        mockPrisma.rideOffer.findFirst.mockResolvedValue(null);
        mockPrisma.ride.findFirst.mockResolvedValue({
            id: "ride-direct-2",
            status: "ASSIGNED",
            driverId: "dp-1",
            originAddress: "Congo Town",
            destAddress: "Red Light",
            createdAt: new Date(),
            rider: { id: "r1", name: "Sam", phone: "077111222", email: "sam@example.com" },
        });

        const res = await getRidesPendingOffers(new Request("http://localhost/api/rides/pending-offers"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.ride?.id).toBe("ride-direct-2");
        expect(data.offer?.status).toBe("PENDING");
    });

    it("GET /api/rides returns unarchived customer rides to ADMIN and assigned rides to DRIVER", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "adm-1", role: "ADMIN" });
        mockPrisma.ride.findMany.mockResolvedValue([
            { id: "r-req", status: "REQUESTED", isArchived: false },
            { id: "r-asg", status: "ASSIGNED", driverId: "dp-1", isArchived: false },
        ]);

        const adminRes = await getRides(new Request("http://localhost/api/rides"));
        expect(adminRes.status).toBe(200);
        const adminRides = await adminRes.json();
        expect(adminRides).toHaveLength(2);
        expect(mockPrisma.ride.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { isArchived: false },
            })
        );
    });

    it("unassigned guest ride awaits DispatchEngine.autoDispatchRide before returning HTTP 200", async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: "guest-u2", email: "guest@africab.com" });
        mockPrisma.ride.create.mockResolvedValue({
            id: "ride-guest-pool-1",
            status: "REQUESTED",
            driverId: null,
            guestName: "Mary",
            guestPhone: "0889999999",
            originAddress: "Paynesville Red Light",
            destAddress: "Waterside",
            fare: 10,
            vehicleType: "Car",
            rideCategory: "Regular",
            paymentMethod: "CASH",
            bookingReference: "AC-POOL01",
            driver: null,
        });

        let dispatchCompleted = false;
        mockAutoDispatch.mockImplementation(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25));
            dispatchCompleted = true;
            return true;
        });

        const res = await createGuestRide(
            new Request("http://localhost/api/rides/guest", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    pickup: "Paynesville Red Light",
                    destination: "Waterside",
                    guestName: "Mary",
                    phone: "0889999999",
                    fare: 10,
                }),
            })
        );

        expect(res.status).toBe(200);
        expect(mockAutoDispatch).toHaveBeenCalledWith("ride-guest-pool-1");
        expect(dispatchCompleted).toBe(true);
    });
});
