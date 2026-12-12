import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { memoryCache } from "@/lib/cache";
import { ensureRideSchema } from "@/lib/rideSchema";

const RECENT_RIDES_KEY = "admin_recent_rides";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// Lightweight endpoint: returns the 6 most recent rides for the dashboard
export async function GET() {
    try {
        await ensureRideSchema();
        const user = await verifyJWT();
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const rides = await prisma.ride.findMany({
            where: { isArchived: false },
            select: {
                id: true,
                bookingReference: true,
                status: true,
                fare: true,
                guestName: true,
                createdAt: true,
                originAddress: true,
                destAddress: true,
                cancelledBy: true,
                cancellationReason: true,
                driverCancellationRemark: true,
                walletRefundAmount: true,
                walletRefundedAt: true,
                notes: true,
                rider: { select: { name: true, phone: true } },
                driver: {
                    select: {
                        id: true,
                        vehicleModel: true,
                        licensePlate: true,
                        user: { select: { name: true, phone: true } },
                    },
                },
            },
            orderBy: { createdAt: "desc" },
            take: 6,
        });

        memoryCache.set(RECENT_RIDES_KEY, rides, 5);
        return NextResponse.json(rides, {
            headers: {
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
            },
        });
    } catch (error) {
        console.error("Recent rides error (using fallback):", error);
        return NextResponse.json([]);
    }
}
