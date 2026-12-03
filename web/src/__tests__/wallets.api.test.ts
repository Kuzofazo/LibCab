import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyJWT, mockPublish, mockCacheDelete, mockPrisma } = vi.hoisted(() => {
    const prismaObj: any = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        systemConfig: {
            findMany: vi.fn().mockResolvedValue([]),
            upsert: vi.fn().mockResolvedValue({}),
        },
        user: {
            findMany: vi.fn(),
            findUnique: vi.fn(),
        },
        driverProfile: {
            findFirst: vi.fn(),
            findMany: vi.fn(),
            create: vi.fn(),
        },
        driverWallet: {
            findUnique: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
        },
        walletTransaction: {
            create: vi.fn(),
        },
        dispatcherLog: {
            create: vi.fn().mockResolvedValue({ id: "log-1" }),
        },
    };
    prismaObj.$transaction = vi.fn(async (cb: (tx: any) => Promise<any>) => cb(prismaObj));

    return {
        mockVerifyJWT: vi.fn(),
        mockPublish: vi.fn(),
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
        invalidate: vi.fn(),
    },
}));

import { GET as getAdminWallets, POST as postAdminWallets } from "@/app/api/admin/wallets/route";
import { GET as getUsers } from "@/app/api/users/route";

describe("Super Admin Driver Wallet Management", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("GET /api/admin/wallets rejects unauthorized non-admin callers with 401", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "drv-u1", role: "DRIVER" });

        const res = await getAdminWallets(new Request("http://localhost/api/admin/wallets"));
        expect(res.status).toBe(401);
    });

    it("GET /api/admin/wallets returns all database drivers and wallet balances for SUPER_ADMIN", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN", email: "super@africab.com" });
        mockPrisma.user.findMany.mockResolvedValue([
            {
                id: "u-drv-1",
                name: "Emmanuel Kollie",
                email: "driver1@africab.com",
                phone: "0888000001",
                role: "DRIVER",
                isActive: true,
                createdAt: new Date("2026-10-01T10:00:00Z"),
                driverProfile: {
                    id: "dp-1",
                    approvalStatus: "APPROVED",
                    isOnline: true,
                    vehicleModel: "Toyota Corolla",
                    licensePlate: "LB-101",
                    wallet: {
                        id: "wallet_dp-1",
                        driverId: "dp-1",
                        balance: 1500,
                        pendingBalance: 0,
                        currency: "LRD",
                        status: "ACTIVE",
                        totalDeposited: 2000,
                        totalDeducted: 500,
                        createdAt: new Date("2026-10-01T10:00:00Z"),
                        updatedAt: new Date("2026-12-01T10:00:00Z"),
                        transactions: [],
                    },
                },
            },
            {
                id: "u-drv-2",
                name: "New Driver Without Wallet",
                email: "driver2@africab.com",
                phone: "0770000002",
                role: "DRIVER",
                isActive: true,
                createdAt: new Date("2026-12-02T10:00:00Z"),
                driverProfile: {
                    id: "dp-2",
                    approvalStatus: "APPROVED",
                    isOnline: false,
                    vehicleModel: "Nissan Almera",
                    licensePlate: "LB-202",
                    wallet: null,
                },
            },
        ]);

        const res = await getAdminWallets(new Request("http://localhost/api/admin/wallets?filter=ALL"));
        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toContain("no-store");

        const body = await res.json();
        expect(body.wallets).toHaveLength(2);
        expect(body.wallets[0].balance).toBe(1500);
        expect(body.wallets[0].driver.user.name).toBe("Emmanuel Kollie");
        expect(body.wallets[1].balance).toBe(0);
        expect(body.wallets[1].hasWallet).toBe(false);
        expect(body.stats.totalDrivers).toBe(2);
        expect(body.stats.totalBalance).toBe(1500);
        expect(body.stats.driversWithoutWallets).toBe(1);
    });

    it("POST /api/admin/wallets allows SUPER_ADMIN to add balance atomically in PostgreSQL", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN" });
        mockPrisma.driverProfile.findFirst.mockResolvedValue({ id: "dp-1" });
        mockPrisma.driverWallet.findUnique.mockResolvedValue({
            id: "wallet_dp-1",
            driverId: "dp-1",
            balance: 1000,
            pendingBalance: 0,
            currency: "LRD",
            status: "ACTIVE",
            totalDeposited: 1000,
            totalDeducted: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
        });
        mockPrisma.driverWallet.update.mockResolvedValue({});
        mockPrisma.walletTransaction.create.mockResolvedValue({
            id: "TXN-WAL-ADD-1",
            walletId: "wallet_dp-1",
            type: "CREDIT",
            category: "ADMIN_ADJUSTMENT",
            amount: 500,
            balanceBefore: 1000,
            balanceAfter: 1500,
            currency: "LRD",
            provider: "ADMIN",
            status: "SUCCESS",
            note: "[Admin: super-1] Top-up bonus",
            createdAt: new Date("2026-12-03T12:00:00Z"),
        });

        const res = await postAdminWallets(
            new Request("http://localhost/api/admin/wallets", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "ADJUST_WALLET",
                    driverProfileId: "dp-1",
                    operation: "add",
                    amount: 500,
                    note: "Top-up bonus",
                }),
            })
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.newBalance).toBe(1500);

        expect(mockPrisma.driverWallet.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "wallet_dp-1" },
                data: expect.objectContaining({
                    balance: 1500,
                    totalDeposited: { increment: 500 },
                }),
            })
        );
        expect(mockPrisma.walletTransaction.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    type: "CREDIT",
                    category: "ADMIN_ADJUSTMENT",
                    amount: 500,
                    balanceBefore: 1000,
                    balanceAfter: 1500,
                }),
            })
        );
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "WALLET_UPDATED",
                driverId: "dp-1",
                data: expect.objectContaining({ balance: 1500 }),
            })
        );
        expect(mockPrisma.dispatcherLog.create).toHaveBeenCalled();
    });

    it("POST /api/admin/wallets allows SUPER_ADMIN to subtract balance and persists audit trail", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN" });
        mockPrisma.driverProfile.findFirst.mockResolvedValue({ id: "dp-1" });
        mockPrisma.driverWallet.findUnique.mockResolvedValue({
            id: "wallet_dp-1",
            driverId: "dp-1",
            balance: 1000,
            pendingBalance: 0,
            currency: "LRD",
            status: "ACTIVE",
            totalDeposited: 1000,
            totalDeducted: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
        });
        mockPrisma.driverWallet.update.mockResolvedValue({});
        mockPrisma.walletTransaction.create.mockResolvedValue({
            id: "TXN-WAL-SUB-1",
            walletId: "wallet_dp-1",
            type: "DEBIT",
            category: "ADMIN_ADJUSTMENT",
            amount: 300,
            balanceBefore: 1000,
            balanceAfter: 700,
            currency: "LRD",
            provider: "ADMIN",
            status: "SUCCESS",
            note: "[Admin: super-1] Fee recovery",
            createdAt: new Date("2026-12-03T12:05:00Z"),
        });

        const res = await postAdminWallets(
            new Request("http://localhost/api/admin/wallets", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "ADJUST_WALLET",
                    driverProfileId: "dp-1",
                    operation: "subtract",
                    amount: 300,
                    note: "Fee recovery",
                }),
            })
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.newBalance).toBe(700);

        expect(mockPrisma.driverWallet.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: "wallet_dp-1" },
                data: expect.objectContaining({
                    balance: 700,
                    totalDeducted: { increment: 300 },
                }),
            })
        );
        expect(mockPrisma.walletTransaction.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({
                    type: "DEBIT",
                    amount: 300,
                    balanceBefore: 1000,
                    balanceAfter: 700,
                }),
            })
        );
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "WALLET_UPDATED",
                driverId: "dp-1",
                data: expect.objectContaining({ balance: 700 }),
            })
        );
    });

    it("POST /api/admin/wallets rejects subtracting more than current wallet balance with 400", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN" });
        mockPrisma.driverProfile.findFirst.mockResolvedValue({ id: "dp-1" });
        mockPrisma.driverWallet.findUnique.mockResolvedValue({
            id: "wallet_dp-1",
            driverId: "dp-1",
            balance: 200,
            pendingBalance: 0,
            currency: "LRD",
            status: "ACTIVE",
            totalDeposited: 200,
            totalDeducted: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
        });

        const res = await postAdminWallets(
            new Request("http://localhost/api/admin/wallets", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "ADJUST_WALLET",
                    driverProfileId: "dp-1",
                    operation: "subtract",
                    amount: 500,
                    note: "Over-deduct attempt",
                }),
            })
        );

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error).toContain("Cannot subtract 500.00 LRD");
        expect(mockPrisma.driverWallet.update).not.toHaveBeenCalled();
    });

    it("GET /api/users exposes driver wallet balances to SUPER_ADMIN", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN" });
        mockPrisma.user.findMany.mockResolvedValue([
            {
                id: "u-drv-1",
                email: "drv1@africab.com",
                name: "Driver One",
                phone: "0770000111",
                role: "DRIVER",
                isActive: true,
                preferredPaymentMethod: "MOBILE_MONEY",
                createdAt: new Date(),
                updatedAt: new Date(),
                driverProfile: {
                    id: "dp-1",
                    userId: "u-drv-1",
                    vehicleType: "Car",
                    vehicleModel: "Toyota Corolla",
                    vehicleColor: "Silver",
                    licensePlate: "LB-101",
                    driverLicense: null,
                    approvalStatus: "APPROVED",
                    isOnline: true,
                    rating: 5.0,
                    wallet: {
                        id: "wallet_dp-1",
                        balance: 2750,
                        pendingBalance: 0,
                        currency: "LRD",
                        status: "ACTIVE",
                        totalDeposited: 3000,
                        totalDeducted: 250,
                    },
                },
            },
        ]);

        const res = await getUsers(new Request("http://localhost/api/users"));
        expect(res.status).toBe(200);
        const users = await res.json();
        expect(users[0].driverProfile.wallet.balance).toBe(2750);
    });
});
