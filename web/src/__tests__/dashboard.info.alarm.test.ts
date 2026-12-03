import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockVerifyJWT, mockBroadcast, mockPrisma } = vi.hoisted(() => ({
    mockVerifyJWT: vi.fn(),
    mockBroadcast: vi.fn(),
    mockPrisma: {
        user: {
            findMany: vi.fn(),
            count: vi.fn(),
        },
        driverProfile: {
            count: vi.fn(),
        },
        ride: {
            count: vi.fn(),
            aggregate: vi.fn(),
        },
        dispatcherLog: {
            create: vi.fn().mockResolvedValue({ id: "sec-log-1" }),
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
        broadcast: mockBroadcast,
        publish: vi.fn(),
    },
}));

import { GET as getAdminDrivers } from "@/app/api/admin/drivers/route";
import { GET as getAdminStats } from "@/app/api/admin/stats/route";
import { middleware } from "@/middleware";
import { inspectSecurityThreats, reportSecurityIntrusion } from "@/lib/securityGuard";

function makeDummyAdminJwt(role = "SUPER_ADMIN") {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64");
    const payload = Buffer.from(
        JSON.stringify({ role, email: "admin@africab.com", exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString("base64");
    return `${header}.${payload}.sig`;
}

describe("Dashboard driver info & alarm loop fixes", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("GET /api/admin/drivers returns full driver vehicle, approval, contact, and wallet details with no-store headers", async () => {
        mockPrisma.user.findMany.mockResolvedValue([
            {
                id: "u-drv-1",
                name: "Moses Weah",
                email: "moses@africab.com",
                phone: "+231770001122",
                createdAt: new Date("2026-11-20T10:00:00Z"),
                driverProfile: {
                    id: "dp-1",
                    isOnline: true,
                    approvalStatus: null,
                    rejectionReason: null,
                    rating: 4.8,
                    reviewCount: 15,
                    vehicleType: "SUV",
                    vehicleModel: "Toyota RAV4",
                    vehicleColor: "Black",
                    licensePlate: "LB-404",
                    driverLicense: "DL-9981",
                    lastPing: new Date("2026-12-03T18:00:00Z"),
                    currentLat: 6.31,
                    currentLng: -10.8,
                    wallet: {
                        id: "wallet_dp-1",
                        balance: 1850,
                        currency: "LRD",
                        status: "ACTIVE",
                    },
                },
            },
        ]);

        const res = await getAdminDrivers();
        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toContain("no-store");

        const data = await res.json();
        expect(data).toHaveLength(1);
        expect(data[0]).toMatchObject({
            id: "u-drv-1",
            driverProfileId: "dp-1",
            name: "Moses Weah",
            phone: "+231770001122",
            status: "ONLINE",
            isOnline: true,
            approvalStatus: "PENDING",
            vehicleType: "SUV",
            vehicleModel: "Toyota RAV4",
            vehicleColor: "Black",
            licensePlate: "LB-404",
            driverLicense: "DL-9981",
            rating: 4.8,
            reviewCount: 15,
            walletBalance: 1850,
            walletCurrency: "LRD",
        });
    });

    it("GET /api/admin/stats returns driver breakdown alongside platform metrics", async () => {
        mockVerifyJWT.mockResolvedValue({ userId: "super-1", role: "SUPER_ADMIN" });
        mockPrisma.user.count.mockResolvedValueOnce(40).mockResolvedValueOnce(12);
        mockPrisma.driverProfile.count.mockResolvedValueOnce(10).mockResolvedValueOnce(4);
        mockPrisma.ride.count.mockResolvedValueOnce(3).mockResolvedValueOnce(25);
        mockPrisma.ride.aggregate.mockResolvedValue({ _sum: { fare: 950 } });

        const res = await getAdminStats(new Request("http://localhost/api/admin/stats"));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body).toEqual({
            totalUsers: 40,
            totalDrivers: 12,
            approvedDrivers: 10,
            activeDrivers: 4,
            pendingRides: 3,
            completedRides: 25,
            totalRevenue: 950,
        });
    });

    it("middleware allows legitimate admin search terms like 'Union' or 'Update' and returns clean 401 without alarm for missing auth", async () => {
        const token = makeDummyAdminJwt("SUPER_ADMIN");

        // 1. Valid admin request searching for "Union Bank" should pass without SQLi false-positive
        const okReq = new NextRequest("http://localhost/api/fleet/drivers?q=Union", {
            headers: { Authorization: `Bearer ${token}` },
        });
        const okRes = await middleware(okReq);
        expect(okRes.status).toBe(200);

        // 2. Unauthenticated /api/admin/stats should return 401 cleanly (no 403 alarm breach)
        const unauthReq = new NextRequest("http://localhost/api/admin/stats");
        const unauthRes = await middleware(unauthReq);
        expect(unauthRes.status).toBe(401);

        // 3. Genuine SQLi and honeypot patterns still trigger threat detection and 403 block
        expect(inspectSecurityThreats("/api/fleet/drivers", "?q=1 UNION SELECT password FROM User").isThreat).toBe(true);
        const sqliReq = new NextRequest("http://localhost/api/fleet/drivers?q=1%20UNION%20SELECT%20*%20FROM%20User", {
            headers: { Authorization: `Bearer ${token}` },
        });
        const sqliRes = await middleware(sqliReq);
        expect(sqliRes.status).toBe(403);
    });

    it("reportSecurityIntrusion deduplicates repeated alerts per IP and attack type within cooldown", async () => {
        const incident = {
            ip: "203.0.113.55",
            city: "Monrovia",
            region: "Montserrado",
            country: "LR",
            deviceFingerprint: "FP-TEST1234",
            userAgent: "TestScanner/1.0",
            attackType: "HONEYPOT_PROBE" as const,
            targetUrl: "/wp-admin",
            requestMethod: "GET",
            maliciousPayload: "/wp-admin",
            severity: "CRITICAL" as const,
        };

        await reportSecurityIntrusion(incident);
        await reportSecurityIntrusion(incident);

        expect(mockPrisma.dispatcherLog.create).toHaveBeenCalledTimes(1);
        expect(mockBroadcast).toHaveBeenCalledTimes(1);
    });
});
