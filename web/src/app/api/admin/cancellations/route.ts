import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { ensureRideSchema } from "@/lib/rideSchema";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    Pragma: "no-cache",
    Expires: "0",
};

/**
 * GET /api/admin/cancellations
 * Returns all cancelled and driver-released rides together with driver remarks
 * and wallet refund audit details for Admin inspection.
 */
export async function GET(req: Request) {
    try {
        await ensureRideSchema();
        const user = await verifyJWT(req);
        if (!user || !["ADMIN", "SUPER_ADMIN"].includes(user.role)) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_CACHE_HEADERS });
        }

        const cancelledRides = await prisma.ride.findMany({
            where: {
                isArchived: false,
                OR: [
                    { status: "CANCELLED" },
                    { cancelledBy: { not: null } },
                    { driverCancellationRemark: { not: null } },
                    { notes: { contains: "released trip" } },
                    { notes: { contains: "cancelled" } },
                    { notes: { contains: "Driver Remark" } },
                ],
            },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true, email: true } },
                    },
                },
            },
            orderBy: { createdAt: "desc" },
            take: 100,
        });

        const rideIds = cancelledRides.map((r) => r.id);

        const [walletTxs, dispatchLogs] = await Promise.all([
            rideIds.length > 0 && typeof (prisma as any)?.walletTransaction?.findMany === "function"
                ? prisma.walletTransaction
                      .findMany({
                          where: {
                              rideId: { in: rideIds },
                              category: { in: ["RIDE_DEPOSIT", "RIDE_REFUND"] },
                          },
                          orderBy: { createdAt: "desc" },
                      })
                      .catch(() => [])
                : Promise.resolve([]),
            typeof (prisma as any)?.dispatcherLog?.findMany === "function"
                ? prisma.dispatcherLog
                      .findMany({
                          where: {
                              action: {
                                  in: [
                                      "DRIVER_CANCELLED",
                                      "DRIVER_CANCELLED_RETURNED_TO_POOL",
                                      "CUSTOMER_CANCELLED",
                                      "CUSTOMER_CANCELLED_AFTER_START_PAYMENT_PENDING",
                                      "DRIVER_CANCELLATION_REMARK",
                                  ],
                              },
                          },
                          orderBy: { createdAt: "desc" },
                          take: 200,
                      })
                      .catch(() => [])
                : Promise.resolve([]),
        ]);

        // Index logs by rideId so released-to-pool rides retain releasing driver attribution
        const logsByRideId = new Map<string, any[]>();
        for (const log of dispatchLogs) {
            if (!log.details) continue;
            try {
                const parsed = JSON.parse(log.details);
                if (parsed?.rideId) {
                    const existing = logsByRideId.get(parsed.rideId) || [];
                    existing.push({ ...parsed, action: log.action, loggedAt: log.createdAt });
                    logsByRideId.set(parsed.rideId, existing);
                }
            } catch {}
        }

        const txsByRideId = new Map<string, any[]>();
        for (const tx of walletTxs) {
            if (!tx.rideId) continue;
            const existing = txsByRideId.get(tx.rideId) || [];
            existing.push(tx);
            txsByRideId.set(tx.rideId, existing);
        }

        const items = cancelledRides.map((ride) => {
            const rideLogs = logsByRideId.get(ride.id) || [];
            const remarkLog = rideLogs.find((l) => l.action === "DRIVER_CANCELLATION_REMARK") || rideLogs[0];
            const driverReleaseLog = rideLogs.find(
                (l) => l.action === "DRIVER_CANCELLED" || l.action === "DRIVER_CANCELLED_RETURNED_TO_POOL"
            );

            const rideTxs = txsByRideId.get(ride.id) || [];
            const debitTx = rideTxs.find((t) => t.type === "DEBIT" && t.category === "RIDE_DEPOSIT");
            const refundTx = rideTxs.find((t) => t.type === "CREDIT" && t.category === "RIDE_REFUND");

            const deductedAmount = debitTx?.amount ?? (ride.depositDeducted ? ride.depositAmount ?? 0 : 0);
            const refundedAmount = refundTx?.amount ?? ride.walletRefundAmount ?? 0;
            const refundedAt = refundTx?.createdAt ?? ride.walletRefundedAt ?? null;

            let refundStatus: "REFUNDED" | "PENDING_REFUND" | "NOT_DEDUCTED" = "NOT_DEDUCTED";
            if (refundedAmount > 0) refundStatus = "REFUNDED";
            else if (deductedAmount > 0) refundStatus = "PENDING_REFUND";

            let refundDelaySeconds: number | null = null;
            if (refundedAt && ride.cancelledAt) {
                refundDelaySeconds = Math.max(
                    0,
                    Number(((new Date(refundedAt).getTime() - new Date(ride.cancelledAt).getTime()) / 1000).toFixed(2))
                );
            }

            const driverRemark =
                ride.driverCancellationRemark ||
                remarkLog?.remark ||
                driverReleaseLog?.remark ||
                null;

            return {
                id: ride.id,
                bookingReference: ride.bookingReference || ride.id.slice(-6).toUpperCase(),
                status: ride.status,
                originAddress: ride.originAddress,
                destAddress: ride.destAddress,
                fare: ride.fare ?? 0,
                passengerName: ride.rider?.name || ride.guestName || "Passenger",
                passengerPhone: ride.rider?.phone || ride.guestPhone || null,
                driverId: ride.driverId || driverReleaseLog?.driverId || remarkLog?.driverId || null,
                driverName:
                    ride.driver?.user?.name ||
                    driverReleaseLog?.driverName ||
                    remarkLog?.driverName ||
                    null,
                driverPhone: ride.driver?.user?.phone || null,
                licensePlate: ride.driver?.licensePlate || null,
                cancelledBy:
                    ride.cancelledBy ||
                    (driverReleaseLog ? "DRIVER" : ride.status === "CANCELLED" ? "RIDER" : "DRIVER"),
                cancellationReason:
                    ride.cancellationReason ||
                    driverReleaseLog?.reason ||
                    remarkLog?.reason ||
                    null,
                driverRemark,
                remarkSubmittedAt: ride.remarkSubmittedAt || remarkLog?.loggedAt || null,
                cancelledAt: ride.cancelledAt || ride.createdAt,
                notes: ride.notes,
                deductedAmount,
                refundedAmount,
                refundStatus,
                refundedAt,
                refundDelaySeconds,
                createdAt: ride.createdAt,
            };
        });

        const stats = {
            total: items.length,
            byDriver: items.filter((i) => i.cancelledBy === "DRIVER").length,
            byCustomer: items.filter((i) => i.cancelledBy === "RIDER").length,
            withRemark: items.filter((i) => Boolean(i.driverRemark)).length,
            awaitingRemark: items.filter((i) => !i.driverRemark).length,
            totalRefundedLRD: items.reduce((sum, i) => sum + Number(i.refundedAmount || 0), 0),
            refundedCount: items.filter((i) => i.refundStatus === "REFUNDED").length,
        };

        return NextResponse.json({ items, stats }, { headers: NO_CACHE_HEADERS });
    } catch (error: unknown) {
        console.error("Admin cancellations API error:", error);
        const message = error instanceof Error ? error.message : "Failed to fetch cancellation logs";
        return NextResponse.json({ error: message }, { status: 500, headers: NO_CACHE_HEADERS });
    }
}
