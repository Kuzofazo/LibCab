import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyJWT, mockPublish, mockAutoDispatch, mockCacheDelete, mockPrisma } = vi.hoisted(() => {
    const prismaObj: any = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        ride: {
            findUnique: vi.fn(),
            findMany: vi.fn(),
            update: vi.fn(),
        },
        driverProfile: {
            findUnique: vi.fn(),
        },
        driverWallet: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
        },
        walletTransaction: {
            findFirst: vi.fn(),
            findMany: vi.fn(),
            create: vi.fn(),
        },
        rideOffer: {
            findFirst: vi.fn(),
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        dispatcherLog: {
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockResolvedValue({ id: "log-1" }),
        },
    };
    prismaObj.$transaction = vi.fn(async (cb: (tx: any) => Promise<any>) => cb(prismaObj));
    return {
        mockVerifyJWT: vi.fn(),
        mockPublish: vi.fn(),
        mockAutoDispatch: vi.fn().mockResolvedValue(undefined),
        mockCacheDelete: vi.fn(),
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
        delete: mockCacheDelete,
    },
}));

vi.mock("@/services/dispatchEngine", () => ({
    DispatchEngine: {
        autoDispatchRide: mockAutoDispatch,
    },
}));

import { refundRideDeposit } from "@/lib/walletService";
import { POST as cancelRide } from "@/app/api/rides/[id]/cancel/route";
import { POST as submitRemark } from "@/app/api/rides/[id]/remark/route";
import { GET as getAdminCancellations } from "@/app/api/admin/cancellations/route";

describe("Cancellation Driver Remarks & Instant 5s Wallet Refund", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("refundRideDeposit refunds PostgreSQL RIDE_DEPOSIT atomically and emits WALLET_UPDATED", async () => {
        mockPrisma.walletTransaction.findFirst
            .mockResolvedValueOnce(null) // no existing refund outside tx
            .mockResolvedValueOnce({
                id: "tx-debit-1",
                walletId: "wallet_dp-1",
                rideId: "ride-pg-1",
                type: "DEBIT",
                category: "RIDE_DEPOSIT",
                amount: 200,
                status: "SUCCESS",
                wallet: { id: "wallet_dp-1", driverId: "dp-1", balance: 4800 },
            })
            .mockResolvedValueOnce(null); // no raced refund inside tx

        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-pg-1",
            driverId: "dp-1",
            depositDeducted: true,
            depositAmount: 200,
        });
        mockPrisma.driverWallet.findUnique.mockResolvedValue({
            id: "wallet_dp-1",
            driverId: "dp-1",
            balance: 4800,
            totalDeducted: 200,
            currency: "LRD",
        });
        mockPrisma.driverWallet.update.mockResolvedValue({});
        mockPrisma.walletTransaction.create.mockResolvedValue({
            id: "TXN-REFUND-1",
            walletId: "wallet_dp-1",
            rideId: "ride-pg-1",
            type: "CREDIT",
            category: "RIDE_REFUND",
            amount: 200,
            balanceBefore: 4800,
            balanceAfter: 5000,
            currency: "LRD",
            provider: "SYSTEM",
            status: "SUCCESS",
            createdAt: new Date(),
        });
        mockPrisma.ride.update.mockResolvedValue({});

        const startedAt = Date.now();
        const res = await refundRideDeposit("ride-pg-1", "Customer cancelled ride");
        const elapsedMs = Date.now() - startedAt;

        expect(elapsedMs).toBeLessThan(5000);
        expect(res.refunded).toBe(true);
        expect(res.amount).toBe(200);
        expect(res.balance).toBe(5000);

        expect(mockPrisma.driverWallet.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "wallet_dp-1" },
                data: expect.objectContaining({
                    balance: 5000,
                    totalDeducted: 0,
                }),
            })
        );
        expect(mockPrisma.walletTransaction.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    rideId: "ride-pg-1",
                    type: "CREDIT",
                    category: "RIDE_REFUND",
                    amount: 200,
                    balanceAfter: 5000,
                }),
            })
        );
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "WALLET_UPDATED",
                driverId: "dp-1",
                data: expect.objectContaining({
                    balance: 5000,
                    refundedAmount: 200,
                    category: "RIDE_REFUND",
                }),
            })
        );
    });

    it("refundRideDeposit is idempotent and does not double-refund when RIDE_REFUND already exists", async () => {
        mockPrisma.walletTransaction.findFirst.mockResolvedValueOnce({
            id: "TXN-REFUND-EXISTING",
            walletId: "wallet_dp-1",
            rideId: "ride-pg-1",
            type: "CREDIT",
            category: "RIDE_REFUND",
            amount: 200,
            balanceBefore: 4800,
            balanceAfter: 5000,
            currency: "LRD",
            status: "SUCCESS",
            createdAt: new Date("2026-12-12T02:00:00Z"),
            wallet: { driverId: "dp-1", balance: 5000 },
        });
        mockPrisma.ride.update.mockResolvedValue({});

        const res = await refundRideDeposit("ride-pg-1");

        expect(res.refunded).toBe(true);
        expect(res.amount).toBe(200);
        expect(mockPrisma.driverWallet.update).not.toHaveBeenCalled();
        expect(mockPrisma.walletTransaction.create).not.toHaveBeenCalled();
    });

    it("POST /api/rides/[id]/cancel saves driver remark and refunds deducted wallet on driver cancel", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "drv-u1", role: "DRIVER", email: "theo@africab.com" });
        mockPrisma.driverProfile.findUnique.mockResolvedValue({
            id: "dp-theo",
            userId: "drv-u1",
            user: { name: "Theo Paye", phone: "0888000001" },
        });
        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-cancel-drv",
            bookingReference: "AC-DRV1",
            status: "IN_PROGRESS",
            driverId: "dp-theo",
            depositDeducted: true,
            depositAmount: 200,
            originAddress: "Congo Town",
            destAddress: "Waterside",
            rider: { id: "r-1", name: "Alice", phone: "077000111", email: "a@test.com" },
            driver: { id: "dp-theo", user: { id: "drv-u1", name: "Theo Paye", phone: "0888000001", email: "theo@africab.com" } },
        });

        mockPrisma.walletTransaction.findFirst
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
                id: "tx-debit-2",
                walletId: "wallet_dp-theo",
                rideId: "ride-cancel-drv",
                type: "DEBIT",
                category: "RIDE_DEPOSIT",
                amount: 200,
                status: "SUCCESS",
                wallet: { id: "wallet_dp-theo", driverId: "dp-theo", balance: 4800 },
            })
            .mockResolvedValueOnce(null);
        mockPrisma.driverWallet.findUnique.mockResolvedValue({
            id: "wallet_dp-theo",
            driverId: "dp-theo",
            balance: 4800,
            totalDeducted: 200,
            currency: "LRD",
        });
        mockPrisma.driverWallet.update.mockResolvedValue({});
        mockPrisma.walletTransaction.create.mockResolvedValue({
            id: "TXN-REF-2",
            walletId: "wallet_dp-theo",
            rideId: "ride-cancel-drv",
            type: "CREDIT",
            category: "RIDE_REFUND",
            amount: 200,
            balanceBefore: 4800,
            balanceAfter: 5000,
            currency: "LRD",
            provider: "SYSTEM",
            status: "SUCCESS",
            createdAt: new Date(),
        });
        mockPrisma.ride.update.mockResolvedValue({
            id: "ride-cancel-drv",
            status: "CANCELLED",
            driverId: "dp-theo",
            driverCancellationRemark: "Waited 15 mins at pickup, passenger switched off phone",
            walletRefundAmount: 200,
        });

        const req = new Request("http://localhost/api/rides/ride-cancel-drv/cancel", {
            method: "POST",
            body: JSON.stringify({
                reason: "Passenger no-show / uncontactable",
                remark: "Waited 15 mins at pickup, passenger switched off phone",
                returnToPool: false,
                cancelledBy: "DRIVER",
            }),
        });

        const res = await cancelRide(req, { params: Promise.resolve({ id: "ride-cancel-drv" }) });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.walletRefund.refunded).toBe(true);
        expect(body.walletRefund.amount).toBe(200);

        expect(mockPrisma.ride.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    cancelledBy: "DRIVER",
                    driverCancellationRemark: "Waited 15 mins at pickup, passenger switched off phone",
                    walletRefundAmount: 200,
                }),
            })
        );
    });

    it("POST /api/rides/[id]/remark saves driver remark on customer-cancelled ride for Admin view", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "drv-u1", role: "DRIVER", email: "theo@africab.com" });
        mockPrisma.driverProfile.findUnique.mockResolvedValue({
            id: "dp-theo",
            user: { name: "Theo Paye" },
        });
        mockPrisma.ride.findUnique.mockResolvedValue({
            id: "ride-cust-1",
            bookingReference: "AC-CUST1",
            status: "CANCELLED",
            driverId: "dp-theo",
            depositDeducted: false,
            cancelledBy: "RIDER",
            cancellationReason: "Customer cancelled",
            notes: "[Customer cancelled: Customer cancelled]",
            rider: { id: "r-2", name: "Bob", phone: "077222333", email: "bob@test.com" },
            driver: { id: "dp-theo", userId: "drv-u1", user: { id: "drv-u1", name: "Theo Paye", phone: "0888000001", email: "theo@africab.com" } },
        });
        mockPrisma.ride.update.mockResolvedValue({
            id: "ride-cust-1",
            status: "CANCELLED",
            driverCancellationRemark: "Reached gate before passenger cancelled for another cab",
        });

        const badRes = await submitRemark(
            new Request("http://localhost/api/rides/ride-cust-1/remark", {
                method: "POST",
                body: JSON.stringify({ remark: "no" }),
            }),
            { params: Promise.resolve({ id: "ride-cust-1" }) }
        );
        expect(badRes.status).toBe(400);

        const res = await submitRemark(
            new Request("http://localhost/api/rides/ride-cust-1/remark", {
                method: "POST",
                body: JSON.stringify({ remark: "Reached gate before passenger cancelled for another cab" }),
            }),
            { params: Promise.resolve({ id: "ride-cust-1" }) }
        );
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(mockPrisma.ride.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    driverCancellationRemark: "Reached gate before passenger cancelled for another cab",
                }),
            })
        );
        expect(mockPrisma.dispatcherLog.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    action: "DRIVER_CANCELLATION_REMARK",
                }),
            })
        );
    });

    it("GET /api/admin/cancellations exposes driver remarks and refund delay telemetry to Admin only", async () => {
        mockVerifyJWT.mockResolvedValueOnce({ userId: "drv-u1", role: "DRIVER" });
        const unauthRes = await getAdminCancellations(new Request("http://localhost/api/admin/cancellations"));
        expect(unauthRes.status).toBe(401);

        mockVerifyJWT.mockResolvedValueOnce({ userId: "adm-1", role: "ADMIN" });
        const cancelledAt = new Date("2026-12-12T02:00:00.000Z");
        const refundedAt = new Date("2026-12-12T02:00:00.450Z");

        mockPrisma.ride.findMany.mockResolvedValue([
            {
                id: "ride-adm-1",
                bookingReference: "AC-ADM1",
                status: "CANCELLED",
                originAddress: "Sinkor",
                destAddress: "Red Light",
                fare: 20,
                driverId: "dp-theo",
                depositDeducted: false,
                depositAmount: null,
                cancelledBy: "RIDER",
                cancellationReason: "Changed travel plans",
                driverCancellationRemark: "Arrived at pickup and waited 5 minutes before customer cancelled.",
                remarkSubmittedAt: new Date("2026-12-12T02:00:10.000Z"),
                cancelledAt,
                walletRefundAmount: 200,
                walletRefundedAt: refundedAt,
                createdAt: cancelledAt,
                notes: "[Customer cancelled] · [Driver Remark (Theo Paye): Arrived at pickup...]",
                rider: { id: "r-1", name: "Alice Rider", phone: "077000111", email: "a@test.com" },
                driver: {
                    id: "dp-theo",
                    licensePlate: "A24245",
                    user: { id: "drv-u1", name: "Theo Paye", phone: "0888000001", email: "theo@africab.com" },
                },
            },
        ]);
        mockPrisma.walletTransaction.findMany.mockResolvedValue([
            { id: "d1", rideId: "ride-adm-1", type: "DEBIT", category: "RIDE_DEPOSIT", amount: 200, createdAt: cancelledAt },
            { id: "r1", rideId: "ride-adm-1", type: "CREDIT", category: "RIDE_REFUND", amount: 200, createdAt: refundedAt },
        ]);
        mockPrisma.dispatcherLog.findMany.mockResolvedValue([]);

        const res = await getAdminCancellations(new Request("http://localhost/api/admin/cancellations"));
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.items).toHaveLength(1);
        expect(data.items[0].driverRemark).toContain("Arrived at pickup");
        expect(data.items[0].refundStatus).toBe("REFUNDED");
        expect(data.items[0].refundedAmount).toBe(200);
        expect(data.items[0].refundDelaySeconds).toBeLessThan(5);
        expect(data.stats.totalRefundedLRD).toBe(200);
    });
});
