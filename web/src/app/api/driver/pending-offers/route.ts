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

export async function GET() {
    try {
        await ensureRideSchema();
        const user = await verifyJWT();
        if (!user || user.role !== "DRIVER") {
            return NextResponse.json({ error: "Unauthorized. Driver access only." }, { status: 401, headers: NO_CACHE });
        }

        const driverProfile = await prisma.driverProfile.findUnique({
            where: { userId: user.userId },
        });

        if (!driverProfile) {
            return NextResponse.json({ offers: [] }, { headers: NO_CACHE });
        }

        const now = new Date();

        // Find active offers for open-pool (REQUESTED, driverId: null) OR directly assigned (ASSIGNED/PENDING to this driver)
        const offers = await prisma.rideOffer.findMany({
            where: {
                driverId: driverProfile.id,
                status: "PENDING",
                expiresAt: { gt: now },
                ride: {
                    isArchived: false,
                    status: { in: ["REQUESTED", "ASSIGNED", "PENDING"] },
                    OR: [
                        { driverId: null },
                        { driverId: driverProfile.id },
                    ],
                },
            },
            include: {
                ride: {
                    include: {
                        rider: { select: { name: true, phone: true } },
                    },
                },
            },
            orderBy: { offeredAt: "desc" },
            take: 5,
        });

        const formatted = offers.map((offer) => ({
            id: offer.id,
            rideId: offer.rideId,
            status: offer.status,
            distanceKm: offer.distanceKm,
            etaMinutes: offer.etaMinutes,
            expiresAt: offer.expiresAt,
            offeredAt: offer.offeredAt,
            remainingSeconds: Math.max(0, Math.floor((offer.expiresAt.getTime() - now.getTime()) / 1000)),
            ride: offer.ride,
        }));

        // Fallback: surface directly assigned rides whose offer record expired or was missed
        if (formatted.length === 0) {
            const directRide = await prisma.ride.findFirst({
                where: {
                    driverId: driverProfile.id,
                    isArchived: false,
                    status: { in: ["ASSIGNED", "PENDING"] },
                },
                include: {
                    rider: { select: { name: true, phone: true } },
                },
                orderBy: { createdAt: "desc" },
            });
            if (directRide) {
                formatted.push({
                    id: `direct-${directRide.id}`,
                    rideId: directRide.id,
                    status: "PENDING",
                    distanceKm: null,
                    etaMinutes: null,
                    expiresAt: new Date(Date.now() + 60_000),
                    offeredAt: directRide.createdAt,
                    remainingSeconds: 60,
                    ride: directRide,
                });
            }
        }

        return NextResponse.json({ offers: formatted }, { headers: NO_CACHE });
    } catch (error) {
        console.error("Pending offers fetch error:", error);
        return NextResponse.json({ error: "Failed to fetch pending offers" }, { status: 500, headers: NO_CACHE });
    }
}
