import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyJWT, mockPublish, mockCacheDelete, mockPrisma } = vi.hoisted(() => ({
    mockVerifyJWT: vi.fn(),
    mockPublish: vi.fn(),
    mockCacheDelete: vi.fn(),
    mockPrisma: {
        ride: {
            updateMany: vi.fn(),
        },
        rideOffer: {
            updateMany: vi.fn(),
        },
        driverProfile: {
            findUnique: vi.fn(),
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

vi.mock("@/lib/cache", () => ({
    memoryCache: {
        delete: mockCacheDelete,
    },
}));

import { POST as clearData } from "@/app/api/admin/clear-data/route";

describe("Admin clear-data endpoint (clear driver requests & history)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("rejects non-SUPER_ADMIN callers with 403", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "admin-1", role: "ADMIN" });

        const res = await clearData(
            new Request("http://localhost/api/admin/clear-data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ actionType: "CLEAR_ALL_DRIVERS" }),
            })
        );
        expect(res.status).toBe(403);
    });

    it("CLEAR_ALL_DRIVERS cancels open rides, archives all rides, expires pending offers, clears caches, and emits SSE", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN" });
        mockPrisma.ride.updateMany
            .mockResolvedValueOnce({ count: 2 }) // open requests cancelled & archived
            .mockResolvedValueOnce({ count: 8 }); // remaining unarchived rides archived
        mockPrisma.rideOffer.updateMany.mockResolvedValue({ count: 4 });

        const res = await clearData(
            new Request("http://localhost/api/admin/clear-data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ actionType: "CLEAR_ALL_DRIVERS" }),
            })
        );

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.count).toBe(10);
        expect(body.expiredOffers).toBe(4);

        expect(mockPrisma.rideOffer.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { status: "PENDING" },
                data: expect.objectContaining({ status: "EXPIRED" }),
            })
        );
        expect(mockCacheDelete).toHaveBeenCalledWith("admin_recent_rides");
        expect(mockCacheDelete).toHaveBeenCalledWith("admin_drivers_list");
        expect(mockCacheDelete).toHaveBeenCalledWith("fleet_drivers_all");
        expect(mockPublish).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "RIDE_UPDATED",
                data: expect.objectContaining({ event: "DRIVER_DATA_CLEARED" }),
            })
        );
    });
});
