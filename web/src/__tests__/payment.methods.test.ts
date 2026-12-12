import { describe, it, expect, vi, beforeEach } from "vitest";
import {
    isDisallowedPaymentMethod,
    normalizePaymentMethod,
    normalizePreferredPaymentMethod,
    formatPaymentMethodLabel,
} from "@/lib/payments";
import { POST as payRidePost } from "@/app/api/rides/[id]/pay/route";
import { POST as fundWalletPost } from "@/app/api/driver/wallet/fund/route";
import { POST as guestRidePost } from "@/app/api/rides/guest/route";
import { POST as ridesPost } from "@/app/api/rides/route";
import { POST as orangeWebhookPost } from "@/app/api/payments/orange/webhook/route";
import { verifyJWT } from "@/lib/auth";
import { prisma } from "@/lib/db";

vi.mock("@/lib/auth", () => ({
    verifyJWT: vi.fn(),
}));

vi.mock("@/lib/rideSchema", () => ({
    ensureRideSchema: vi.fn(async () => {}),
}));

vi.mock("@/lib/walletService", () => ({
    ensureDriverWallet: vi.fn(async () => ({})),
    creditWallet: vi.fn(async () => ({ id: "tx-1", balanceAfter: 500 })),
    getDriverWallet: vi.fn(async () => ({ wallet: { balance: 500 } })),
}));

vi.mock("@/lib/db", () => ({
    prisma: {
        ride: {
            findUnique: vi.fn(),
            update: vi.fn(),
            create: vi.fn(),
        },
        paymentTransaction: {
            create: vi.fn(),
        },
        driverProfile: {
            findUnique: vi.fn(),
            findFirst: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
        },
        systemConfig: {
            findMany: vi.fn().mockResolvedValue([]),
        },
        guestSession: {
            upsert: vi.fn().mockResolvedValue({ id: "gs-1" }),
            findUnique: vi.fn(),
        },
        user: {
            findUnique: vi.fn(),
            create: vi.fn(),
        },
        dispatcherLog: {
            create: vi.fn(),
        },
        rideOffer: {
            upsert: vi.fn(),
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
        },
    },
}));

describe("Payment Method Policy (Mobile Money & Cash Only)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("flags Orange Money and Card/Stripe payment methods as disallowed", () => {
        expect(isDisallowedPaymentMethod("ORANGE")).toBe(true);
        expect(isDisallowedPaymentMethod("ORANGE_MONEY")).toBe(true);
        expect(isDisallowedPaymentMethod("CARD")).toBe(true);
        expect(isDisallowedPaymentMethod("STRIPE")).toBe(true);
        expect(isDisallowedPaymentMethod("Visa")).toBe(true);
        expect(isDisallowedPaymentMethod("MasterCard")).toBe(true);

        expect(isDisallowedPaymentMethod("MOMO")).toBe(false);
        expect(isDisallowedPaymentMethod("MOBILE_MONEY")).toBe(false);
        expect(isDisallowedPaymentMethod("MTN")).toBe(false);
        expect(isDisallowedPaymentMethod("CASH")).toBe(false);
    });

    it("normalizes and formats only Mobile Money and Cash", () => {
        expect(normalizePaymentMethod("CASH")).toBe("CASH");
        expect(normalizePaymentMethod("MOMO")).toBe("MOMO");
        expect(normalizePaymentMethod("MTN")).toBe("MOMO");
        expect(normalizePaymentMethod("ORANGE")).toBe("MOMO");
        expect(normalizePaymentMethod("CARD")).toBe("MOMO");

        expect(normalizePreferredPaymentMethod("CASH")).toBe("CASH");
        expect(normalizePreferredPaymentMethod("MOBILE_MONEY")).toBe("MOBILE_MONEY");
        expect(normalizePreferredPaymentMethod("CARD")).toBe("MOBILE_MONEY");

        expect(formatPaymentMethodLabel("CASH")).toBe("Cash");
        expect(formatPaymentMethodLabel("MOMO")).toBe("Mobile Money (MTN MoMo)");
        expect(formatPaymentMethodLabel("ORANGE")).toBe("Mobile Money (MTN MoMo)");
    });

    it("rejects Orange Money and Card in POST /api/rides/[id]/pay and allows MOMO & CASH", async () => {
        vi.mocked(verifyJWT).mockResolvedValue({ userId: "u-1", email: "r@test.com", role: "RIDER" } as any);

        const orangeReq = new Request("http://localhost/api/rides/r1/pay", {
            method: "POST",
            body: JSON.stringify({ paymentMethod: "ORANGE" }),
        });
        const orangeRes = await payRidePost(orangeReq, { params: Promise.resolve({ id: "r1" }) });
        expect(orangeRes.status).toBe(400);

        const cardReq = new Request("http://localhost/api/rides/r1/pay", {
            method: "POST",
            body: JSON.stringify({ paymentMethod: "CARD" }),
        });
        const cardRes = await payRidePost(cardReq, { params: Promise.resolve({ id: "r1" }) });
        expect(cardRes.status).toBe(400);

        vi.mocked(prisma.ride.findUnique).mockResolvedValue({
            id: "r1",
            fare: 15,
            riderId: "u-1",
            driverId: "d1",
            originAddress: "A",
            destAddress: "B",
            stops: [],
            rider: { id: "u-1", name: "Rider", phone: "088123", email: "r@test.com" },
            driver: { user: { id: "du-1", name: "Driver", phone: "088999", email: "d@test.com" } },
        } as any);
        vi.mocked(prisma.paymentTransaction.create).mockResolvedValue({ id: "pt-1" } as any);
        vi.mocked(prisma.ride.update).mockResolvedValue({
            id: "r1",
            status: "COMPLETED",
            paymentStatus: "PAID",
            paymentMethod: "CASH",
        } as any);

        const cashReq = new Request("http://localhost/api/rides/r1/pay", {
            method: "POST",
            body: JSON.stringify({ paymentMethod: "CASH" }),
        });
        const cashRes = await payRidePost(cashReq, { params: Promise.resolve({ id: "r1" }) });
        expect(cashRes.status).toBe(200);
        expect(prisma.paymentTransaction.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ provider: "CASH" }),
            })
        );
    });

    it("rejects ORANGE provider on POST /api/driver/wallet/fund and accepts MTN Mobile Money", async () => {
        vi.mocked(verifyJWT).mockResolvedValue({ userId: "d-user-1", email: "drv@test.com", role: "DRIVER" } as any);

        const orangeFundReq = new Request("http://localhost/api/driver/wallet/fund", {
            method: "POST",
            body: JSON.stringify({ amount: 500, provider: "ORANGE", phoneNumber: "0770000000" }),
        });
        const orangeFundRes = await fundWalletPost(orangeFundReq);
        expect(orangeFundRes.status).toBe(400);

        vi.mocked(prisma.driverProfile.findUnique).mockResolvedValue({ id: "dp-1" } as any);
        const momoFundReq = new Request("http://localhost/api/driver/wallet/fund", {
            method: "POST",
            body: JSON.stringify({ amount: 500, provider: "MOMO", phoneNumber: "0880000000" }),
        });
        const momoFundRes = await fundWalletPost(momoFundReq);
        expect(momoFundRes.status).toBe(200);
    });

    it("rejects Orange Money and Card in POST /api/rides/guest and POST /api/rides", async () => {
        const guestCardReq = new Request("http://localhost/api/rides/guest", {
            method: "POST",
            body: JSON.stringify({ pickup: "Sinkor", destination: "Red Light", payment: "STRIPE" }),
        });
        const guestCardRes = await guestRidePost(guestCardReq);
        expect(guestCardRes.status).toBe(400);

        vi.mocked(verifyJWT).mockResolvedValue({ userId: "u-1", role: "RIDER" } as any);
        const rideOrangeReq = new Request("http://localhost/api/rides", {
            method: "POST",
            body: JSON.stringify({ originAddress: "Sinkor", destAddress: "Broad Street", paymentMethod: "ORANGE" }),
        });
        const rideOrangeRes = await ridesPost(rideOrangeReq);
        expect(rideOrangeRes.status).toBe(400);
    });

    it("returns 410 Gone for removed Orange Money webhook", async () => {
        const res = await orangeWebhookPost();
        expect(res.status).toBe(410);
    });
});
