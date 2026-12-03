import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { ensureRideSchema } from "@/lib/rideSchema";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
};

/**
 * GET /api/rides/pending-offers
 *
 * Returns the first active (non-expired, PENDING status) RideOffer or directly
 * assigned ride for the authenticated driver, ensuring missed SSE events or
 * customer-selected assignments always surface immediately.
 */
export async function GET(req: Request) {
    try {
        await ensureRideSchema();
        const user = await verifyJWT(req);
        if (!user || user.role !== "DRIVER") {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_CACHE });
        }

        // Resolve driverProfile from userId
        const driverProfile = await prisma.driverProfile.findUnique({
            where: { userId: user.userId },
        });

        if (!driverProfile) {
            return NextResponse.json({ offer: null, ride: null }, { headers: NO_CACHE });
        }

        // Find first non-expired PENDING offer for a non-archived, active request/assignment
        const offer = await prisma.rideOffer.findFirst({
            where: {
                driverId: driverProfile.id,
                status: "PENDING",
                expiresAt: { gt: new Date() },
                ride: {
                    isArchived: false,
                    status: { in: ["REQUESTED", "ASSIGNED", "PENDING"] },
                    OR: [
                        { driverId: null },
                        { driverId: driverProfile.id },
                    ],
                },
            },
            orderBy: { offeredAt: "desc" },
            include: {
                ride: {
                    include: {
                        rider: { select: { id: true, name: true, phone: true, email: true } },
                        driver: {
                            include: {
                                user: { select: { id: true, name: true, phone: true } },
                            },
                        },
                    },
                },
            },
        });

        if (offer) {
            const rideData = (offer as any).ride ?? null;
            return NextResponse.json({
                offer: {
                    id: offer.id,
                    rideId: offer.rideId,
                    driverId: offer.driverId,
                    status: offer.status,
                    expiresAt: offer.expiresAt,
                    offeredAt: offer.offeredAt,
                },
                ride: rideData,
            }, { headers: NO_CACHE });
        }

        // Fallback: if a ride is still directly ASSIGNED / PENDING to this driver even after 60s
        const directRide = await prisma.ride.findFirst({
            where: {
                driverId: driverProfile.id,
                isArchived: false,
                status: { in: ["ASSIGNED", "PENDING"] },
            },
            orderBy: { createdAt: "desc" },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true } },
                    },
                },
            },
        });

        if (directRide) {
            return NextResponse.json({
                offer: {
                    id: `direct-${directRide.id}`,
                    rideId: directRide.id,
                    driverId: driverProfile.id,
                    status: "PENDING",
                    expiresAt: new Date(Date.now() + 60_000).toISOString(),
                    offeredAt: directRide.createdAt,
                },
                ride: directRide,
            }, { headers: NO_CACHE });
        }

        return NextResponse.json({ offer: null, ride: null }, { headers: NO_CACHE });
    } catch (error) {
        console.error("Pending offers API error:", error);
        return NextResponse.json({ error: "Failed to fetch pending offers" }, { status: 500, headers: NO_CACHE });
    }
}
