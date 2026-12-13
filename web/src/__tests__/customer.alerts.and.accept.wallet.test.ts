import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyJWT, mockPublish, mockAcceptRideOffer, mockPrisma } = vi.hoisted(() => {
    const prismaObj: any = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        systemConfig: {
            findMany: vi.fn().mockResolvedValue([
                { key: "wallet.rideDepositLRD", value: "200" },
                { key: "wallet.minBalanceLRD", value: "500" },
                { key: "wallet.depositMode", value: "FIXED" },
            ]),
            upsert: vi.fn().mockResolvedValue({}),
        },
        driverProfile: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            update: vi.fn(),
        },
        driverWallet: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
        },
        walletTransaction: {
            findFirst: vi.fn().mockResolvedValue(null),
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn(),
        },
        ride: {
            findUnique: vi.fn(),
            update: vi.fn().mockResolvedValue({}),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        user: {
            findUnique: vi.fn(),
        },
        dispatcherLog: {
            create: vi.fn().mockResolvedValue({ id: "log-1" }),
        },
    };
    prismaObj.$transaction = vi.fn(async (cb: (tx: any) => Promise<any>) => cb(prismaObj));
    return {
        mockVerifyJWT: vi.fn(),
        mockPublish: vi.fn(),
        mockAcceptRideOffer: vi.fn(),
        mockPrisma: prismaObj,
    };
});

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

vi.mock("@/lib/cache", () => ({
    memoryCache: {
        get: vi.fn(),
        set: vi.fn(),
        delete: vi.fn(),
    },
}));

vi.mock("@/services/dispatchEngine", () => ({
    DispatchEngine: {
        acceptRideOffer: mockAcceptRideOffer,
    },
}));

import { POST as acceptRide } from "@/app/api/rides/accept/route";
import { PATCH as patchRide } from "@/app/api/rides/route";
import { evaluateCustomerRideMilestones } from "@/lib/customerRideAlerts";
import {
    playCustomerDriverArrivedSound,
    playCustomerDropoffArrivedSound,
} from "@/lib/alertSound";

describe("Driver Accept Wallet Deduction & Customer Milestone Alerts", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.walletTransaction.findFirst.mockResolvedValue(null);
        mockPrisma.walletTransaction.findMany.mockResolvedValue([]);
    });

    it("deducts ride deposit atomically on POST /api/rides/accept, broadcasts WALLET_UPDATED, and does not double-deduct at IN_PROGRESS", async () => {
        mockVerifyJWT.mockResolvedValue({
            userId: "user-drv-1",
            role: "DRIVER",
            email: "driver1@africab.com",
        });

        let currentWalletBalance = 1500;
        let rideDepositDeducted = false;
        let rideDepositAmount: number | null = null;

        mockPrisma.driverProfile.findUnique.mockResolvedValue({
            id: "dp-1",
            userId: "user-drv-1",
            isOnline: false,
            approvalStatus: "APPROVED",
        });
        mockPrisma.driverProfile.findFirst.mockResolvedValue({ id: "dp-1", userId: "user-drv-1" });

        mockPrisma.driverProfile.update.mockResolvedValue({
            id: "dp-1",
            userId: "user-drv-1",
            isOnline: true,
            approvalStatus: "APPROVED",
            currentLat: 6.305,
            currentLng: -10.785,
            heading: 90,
        });

        mockPrisma.driverWallet.findUnique.mockImplementation(async () => ({
            id: "wal-dp-1",
            driverId: "dp-1",
            balance: currentWalletBalance,
            pendingBalance: 0,
            currency: "LRD",
            status: "ACTIVE",
            totalDeposited: 1500,
            totalDeducted: 1500 - currentWalletBalance,
            createdAt: new Date("2026-12-13T00:00:00Z"),
            updatedAt: new Date("2026-12-13T00:00:00Z"),
            transactions: [],
        }));

        mockPrisma.driverWallet.update.mockImplementation(async ({ data }: any) => {
            currentWalletBalance = data.balance;
            return { id: "wal-dp-1", driverId: "dp-1", balance: currentWalletBalance };
        });

        mockPrisma.walletTransaction.create.mockImplementation(async ({ data }: any) => ({
            ...data,
            createdAt: new Date("2026-12-13T01:00:00Z"),
        }));

        mockPrisma.ride.findUnique.mockImplementation(async () => ({
            id: "ride-acc-1",
            bookingReference: "AC-901",
            status: "REQUESTED",
            driverId: null,
            fare: 12,
            depositDeducted: rideDepositDeducted,
            depositAmount: rideDepositAmount,
        }));

        mockPrisma.ride.update.mockImplementation(async ({ data }: any) => {
            if (typeof data.depositDeducted === "boolean") rideDepositDeducted = data.depositDeducted;
            if (data.depositAmount !== undefined) rideDepositAmount = data.depositAmount;
            return {
                id: "ride-acc-1",
                status: data.status || "ACCEPTED",
                driverId: "dp-1",
                fare: 12,
                depositDeducted: rideDepositDeducted,
                depositAmount: rideDepositAmount,
                rider: { id: "r-1", name: "Martha", phone: "0771", email: "m@test.com" },
                driver: {
                    id: "dp-1",
                    currentLat: 6.305,
                    currentLng: -10.785,
                    user: { id: "user-drv-1", name: "Theo Paye", phone: "0888", email: "t@test.com" },
                },
                stops: [],
            };
        });

        mockAcceptRideOffer.mockResolvedValue({
            success: true,
            code: "SUCCESS",
            message: "Ride accepted successfully!",
            ride: {
                id: "ride-acc-1",
                status: "ACCEPTED",
                driverId: "dp-1",
                fare: 12,
            },
        });

        const acceptRes = await acceptRide(
            new Request("http://localhost/api/rides/accept", {
                method: "POST",
                body: JSON.stringify({
                    rideId: "ride-acc-1",
                    lat: 6.305,
                    lng: -10.785,
                    heading: 90,
                }),
            })
        );

        expect(acceptRes.status).toBe(200);
        const acceptBody = await acceptRes.json();
        expect(acceptBody.success).toBe(true);
        expect(acceptBody.wallet).toEqual(
            expect.objectContaining({
                deducted: true,
                depositAmount: 200,
                balance: 1300,
            })
        );
        expect(currentWalletBalance).toBe(1300);
        expect(rideDepositDeducted).toBe(true);

        // Live GPS stamped on DriverProfile even if driver accepted before toggling Online
        expect(mockPrisma.driverProfile.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    isOnline: true,
                    currentLat: 6.305,
                    currentLng: -10.785,
                    heading: 90,
                }),
            })
        );

        // WALLET_UPDATED broadcast fired immediately on acceptance
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "WALLET_UPDATED",
                driverId: "dp-1",
                data: expect.objectContaining({
                    balance: 1300,
                    deductedAmount: 200,
                    rideId: "ride-acc-1",
                }),
            })
        );

        // Later when driver clicks Start Ride (IN_PROGRESS), must NOT deduct a second time
        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-acc-1",
            driverId: "dp-1",
            depositDeducted: true,
            depositAmount: 200,
            fare: 12,
        });

        const startRes = await patchRide(
            new Request("http://localhost/api/rides", {
                method: "PATCH",
                body: JSON.stringify({
                    id: "ride-acc-1",
                    status: "IN_PROGRESS",
                }),
            })
        );

        expect(startRes.status).toBe(200);
        expect(currentWalletBalance).toBe(1300);
        expect(mockPrisma.walletTransaction.create).toHaveBeenCalledTimes(1);
    });

    it("rejects POST /api/rides/accept with 402 when driver wallet is below required minimum/deposit", async () => {
        mockVerifyJWT.mockResolvedValue({
            userId: "user-drv-low",
            role: "DRIVER",
            email: "low@africab.com",
        });

        mockPrisma.driverProfile.findUnique.mockResolvedValue({
            id: "dp-low",
            userId: "user-drv-low",
            isOnline: true,
            approvalStatus: "APPROVED",
        });
        mockPrisma.driverProfile.findFirst.mockResolvedValue({ id: "dp-low", userId: "user-drv-low" });

        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-acc-2",
            bookingReference: "AC-902",
            status: "REQUESTED",
            driverId: null,
            fare: 15,
            depositDeducted: false,
        });

        mockPrisma.driverWallet.findUnique.mockResolvedValue({
            id: "wal-low",
            driverId: "dp-low",
            balance: 250,
            pendingBalance: 0,
            currency: "LRD",
            status: "ACTIVE",
            totalDeposited: 250,
            totalDeducted: 0,
            createdAt: new Date("2026-12-13T00:00:00Z"),
            updatedAt: new Date("2026-12-13T00:00:00Z"),
            transactions: [],
        });

        const res = await acceptRide(
            new Request("http://localhost/api/rides/accept", {
                method: "POST",
                body: JSON.stringify({ rideId: "ride-acc-2" }),
            })
        );

        expect(res.status).toBe(402);
        const body = await res.json();
        expect(body.code).toBe("INSUFFICIENT_WALLET_BALANCE");
        expect(mockAcceptRideOffer).not.toHaveBeenCalled();
    });

    it("detects customer arrival at pickup and arrival at drop-off from status or 80m GPS proximity", () => {
        const pickupPoint = { lat: 6.3156, lng: -10.8074 };
        const dropoffPoint = { lat: 6.299, lng: -10.779 };

        // Far away while ACCEPTED -> neither triggered
        const enRouteFar = evaluateCustomerRideMilestones({
            rideId: "ride-m1",
            status: "ACCEPTED",
            driverCoords: { lat: 6.311, lng: -10.8074 },
            originCoords: pickupPoint,
            destCoords: dropoffPoint,
        });
        expect(enRouteFar.pickupArrived).toBe(false);
        expect(enRouteFar.dropoffArrived).toBe(false);

        // Within ~35m of pickup while ACCEPTED -> triggers pickup arrival sound/alert automatically
        const nearPickup = evaluateCustomerRideMilestones({
            rideId: "ride-m1",
            status: "ACCEPTED",
            driverCoords: { lat: 6.3159, lng: -10.8074 },
            originCoords: pickupPoint,
            destCoords: dropoffPoint,
        });
        expect(nearPickup.pickupArrived).toBe(true);
        expect(nearPickup.dropoffArrived).toBe(false);

        // Explicit ARRIVED status -> pickupArrived = true
        const explicitArrived = evaluateCustomerRideMilestones({
            rideId: "ride-m1",
            status: "ARRIVED",
            driverCoords: null,
            originCoords: pickupPoint,
            destCoords: dropoffPoint,
        });
        expect(explicitArrived.pickupArrived).toBe(true);

        // Within ~40m of drop-off while IN_PROGRESS -> triggers drop-off arrival alert
        const nearDropoff = evaluateCustomerRideMilestones({
            rideId: "ride-m1",
            status: "IN_PROGRESS",
            driverCoords: { lat: 6.2993, lng: -10.779 },
            originCoords: pickupPoint,
            destCoords: dropoffPoint,
        });
        expect(nearDropoff.dropoffArrived).toBe(true);

        // Cancelled after start must NOT play celebration drop-off chime
        const cancelledTrip = evaluateCustomerRideMilestones({
            rideId: "ride-m1",
            status: "COMPLETED",
            cancelledAfterStart: true,
            originCoords: pickupPoint,
            destCoords: dropoffPoint,
        });
        expect(cancelledTrip.dropoffArrived).toBe(false);
    });

    it("synthesizes and triggers customer arrival and drop-off chimes cleanly without throwing", () => {
        const vibrateMock = vi.fn();
        const playMock = vi.fn().mockResolvedValue(undefined);

        vi.stubGlobal("window", {});
        vi.stubGlobal("navigator", { vibrate: vibrateMock });
        vi.stubGlobal(
            "Audio",
            class MockAudio {
                preload = "auto";
                src = "";
                volume = 1;
                currentTime = 0;
                play = playMock;
                pause = vi.fn();
            }
        );

        expect(() => playCustomerDriverArrivedSound()).not.toThrow();
        expect(() => playCustomerDropoffArrivedSound()).not.toThrow();
        expect(vibrateMock).toHaveBeenCalledTimes(2);
        expect(playMock).toHaveBeenCalledTimes(2);

        vi.unstubAllGlobals();
    });
});
