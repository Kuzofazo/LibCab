import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
};

export async function GET(req: Request) {
    try {
        const url = new URL(req.url);
        const sinceParam = url.searchParams.get("since");
        const parsedSince = sinceParam ? parseInt(sinceParam, 10) : NaN;
        const nowMs = Date.now();
        const oneHourAgo = nowMs - 60 * 60 * 1000;
        const defaultSince = nowMs - 90_000;
        // Never allow client clock skew in the future to hide newly created server events
        const effectiveSinceMs = Number.isFinite(parsedSince)
            ? Math.min(nowMs - 1000, Math.max(oneHourAgo, parsedSince))
            : defaultSince;
        const sinceDate = new Date(effectiveSinceMs);

        const [logs, recentRides] = await Promise.all([
            prisma.dispatcherLog.findMany({
                where: {
                    action: {
                        in: [
                            "SECURITY_INTRUSION_ALERT",
                            "EMERGENCY_SOS_PANIC",
                            "DRIVER_ARRIVED",
                            "RIDE_STARTED",
                            "RIDE_COMPLETED",
                            "RIDE_REQUESTED",
                            "RIDE_ACCEPTED",
                        ],
                    },
                    createdAt: { gt: sinceDate },
                },
                orderBy: { createdAt: "asc" },
            }),
            prisma.ride
                .findMany({
                    where: {
                        createdAt: { gt: sinceDate },
                        isArchived: false,
                        status: { in: ["REQUESTED", "ASSIGNED", "PENDING", "ACCEPTED"] },
                    },
                    include: {
                        rider: { select: { name: true, phone: true } },
                        driver: {
                            include: {
                                user: { select: { name: true, phone: true } },
                            },
                        },
                    },
                    orderBy: { createdAt: "asc" },
                })
                .catch(() => []),
        ]);

        const seenRequestedRideIds = new Set<string>();
        const events = logs.map((log) => {
            let parsedOpts: Record<string, any> = {};
            try {
                parsedOpts = JSON.parse(log.details || "{}");
            } catch {}

            if (log.action === "RIDE_REQUESTED" && parsedOpts.rideId) {
                seenRequestedRideIds.add(String(parsedOpts.rideId));
            }

            return {
                id: log.id,
                action: log.action,
                createdAt: log.createdAt,
                details: parsedOpts,
            };
        });

        // Synthesize fallback RIDE_REQUESTED event for any fresh ride without a DispatcherLog row
        if (Array.isArray(recentRides)) {
            for (const ride of recentRides as any[]) {
                if (seenRequestedRideIds.has(ride.id)) continue;
                events.push({
                    id: `ride-fallback-${ride.id}`,
                    action: "RIDE_REQUESTED",
                    createdAt: ride.createdAt,
                    details: {
                        rideId: ride.id,
                        bookingReference: ride.bookingReference,
                        clientName: ride.guestName || ride.rider?.name || "Client",
                        guestPhone: ride.guestPhone || ride.rider?.phone,
                        originAddress: ride.originAddress,
                        destAddress: ride.destAddress,
                        vehicleType: ride.vehicleType,
                        rideCategory: ride.rideCategory,
                        paymentMethod: ride.paymentMethod,
                        driverId: ride.driverId,
                        driverName: ride.driver?.user?.name,
                        fare: ride.fare,
                    },
                });
            }
        }

        return NextResponse.json(
            {
                timestamp: Date.now(),
                events,
            },
            { headers: NO_CACHE_HEADERS }
        );
    } catch (error) {
        console.error("Notifications API Error:", error);
        return NextResponse.json(
            { error: "Failed to fetch notifications" },
            { status: 500, headers: NO_CACHE_HEADERS }
        );
    }
}
