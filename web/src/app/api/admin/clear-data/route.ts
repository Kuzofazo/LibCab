import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { memoryCache } from "@/lib/cache";
import { rideStreamManager } from "@/lib/sse";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
    try {
        const user = await verifyJWT(req);

        if (!user || (user.role !== "SUPER_ADMIN" && user.role !== "ADMIN")) {
            return NextResponse.json({ error: "Unauthorized access" }, { status: 403 });
        }

        // Only SUPER_ADMIN can perform global/destructive wipe actions
        const body = await req.json();
        const { actionType, filter } = body;

        if (!actionType) {
            return NextResponse.json({ error: "Missing action type" }, { status: 400 });
        }

        if (user.role !== "SUPER_ADMIN") {
            return NextResponse.json({ error: "Super Admin privileges required" }, { status: 403 });
        }

        // actionType: "CLEAR_REQUESTS" | "CLEAR_HISTORY" | "CLEAR_ALL_DRIVERS" | "CLEAR_ALL"
        let updatedCount = 0;
        let expiredOffersCount = 0;
        let details = "";

        if (actionType === "CLEAR_REQUESTS") {
            if (filter === "CANCELLED") {
                const res = await prisma.ride.updateMany({
                    where: {
                        status: "CANCELLED",
                        isArchived: false,
                    },
                    data: { isArchived: true },
                });
                updatedCount = res.count;
                details = `Archived ${updatedCount} cancelled requests.`;
            } else if (filter === "ALL") {
                const openStatuses = ["REQUESTED", "PENDING", "ASSIGNED", "AWAITING_CONFIRMATION"];
                const [openRes, finishedRes, offersRes] = await Promise.all([
                    prisma.ride.updateMany({
                        where: { isArchived: false, status: { in: openStatuses } },
                        data: { status: "CANCELLED", isArchived: true },
                    }),
                    prisma.ride.updateMany({
                        where: { isArchived: false, status: { in: ["CANCELLED", "COMPLETED"] } },
                        data: { isArchived: true },
                    }),
                    prisma.rideOffer.updateMany({
                        where: { status: "PENDING" },
                        data: { status: "EXPIRED", respondedAt: new Date() },
                    }),
                ]);
                updatedCount = openRes.count + finishedRes.count;
                expiredOffersCount = offersRes.count;
                details = `Archived ${updatedCount} requests/completed rides and expired ${expiredOffersCount} pending offers.`;
            } else {
                return NextResponse.json({ error: "Invalid filter for CLEAR_REQUESTS" }, { status: 400 });
            }
        } else if (actionType === "CLEAR_HISTORY") {
            const { driverId, riderId } = filter || {};
            if (driverId) {
                const [res, offersRes] = await Promise.all([
                    prisma.ride.updateMany({
                        where: { driverId, isArchived: false },
                        data: { isArchived: true },
                    }),
                    prisma.rideOffer.updateMany({
                        where: { driverId, status: "PENDING" },
                        data: { status: "EXPIRED", respondedAt: new Date() },
                    }),
                ]);
                updatedCount = res.count;
                expiredOffersCount = offersRes.count;
                details = `Archived ${updatedCount} ride records and expired ${expiredOffersCount} offers for driver ${driverId}.`;
            } else if (riderId) {
                const res = await prisma.ride.updateMany({
                    where: { riderId, isArchived: false },
                    data: { isArchived: true },
                });
                updatedCount = res.count;
                details = `Archived ${updatedCount} ride records for rider ${riderId}.`;
            } else {
                return NextResponse.json({ error: "No target user provided for CLEAR_HISTORY" }, { status: 400 });
            }
        } else if (actionType === "CLEAR_ALL_DRIVERS" || actionType === "CLEAR_ALL") {
            const openStatuses = ["REQUESTED", "PENDING", "ASSIGNED", "AWAITING_CONFIRMATION", "ACCEPTED", "EN_ROUTE", "ARRIVED", "IN_PROGRESS"];
            const [cancelledOpenRes, archivedRestRes, offersRes] = await Promise.all([
                prisma.ride.updateMany({
                    where: {
                        isArchived: false,
                        status: { in: openStatuses },
                    },
                    data: {
                        status: "CANCELLED",
                        isArchived: true,
                    },
                }),
                prisma.ride.updateMany({
                    where: { isArchived: false },
                    data: { isArchived: true },
                }),
                prisma.rideOffer.updateMany({
                    where: { status: "PENDING" },
                    data: { status: "EXPIRED", respondedAt: new Date() },
                }),
            ]);

            updatedCount = cancelledOpenRes.count + archivedRestRes.count;
            expiredOffersCount = offersRes.count;
            details = `Cleared ${updatedCount} driver ride requests/history records and expired ${expiredOffersCount} pending offers across all drivers.`;
        } else {
            return NextResponse.json({ error: "Unknown actionType" }, { status: 400 });
        }

        try {
            memoryCache.delete("admin_recent_rides");
            memoryCache.delete("admin_drivers_list");
            memoryCache.delete("fleet_drivers_all");
        } catch {}

        try {
            rideStreamManager.publish({
                type: "RIDE_UPDATED",
                data: { event: "DRIVER_DATA_CLEARED", actionType, clearedRides: updatedCount },
                timestamp: new Date().toISOString(),
            });
        } catch {}

        try {
            await prisma.dispatcherLog.create({
                data: {
                    dispatcherId: user.userId || "System",
                    action: actionType,
                    details,
                },
            });
        } catch {}

        return NextResponse.json({
            success: true,
            count: updatedCount,
            expiredOffers: expiredOffersCount,
            details,
        });
    } catch (error) {
        console.error("Data clearance error:", error);
        return NextResponse.json({ error: "Failed to clear data" }, { status: 500 });
    }
}
