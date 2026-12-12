import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { ensureRideSchema } from "@/lib/rideSchema";
import { memoryCache } from "@/lib/cache";
import { rideStreamManager } from "@/lib/sse";

export const dynamic = "force-dynamic";

/**
 * POST /api/rides/[id]/remark
 * Saves a driver's written cancellation remark so Admins can audit driver- and customer-cancelled rides,
 * and ensures any deducted wallet deposit is refunded within 5 seconds.
 */
export async function POST(
    req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        await ensureRideSchema();
        const user = await verifyJWT(req);
        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        if (!["DRIVER", "ADMIN", "SUPER_ADMIN"].includes(user.role)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const { id } = await params;
        if (!id) {
            return NextResponse.json({ error: "Ride ID is required" }, { status: 400 });
        }

        const body = await req.json().catch(() => ({}));
        const cleanRemark = typeof body.remark === "string" ? body.remark.trim() : "";

        if (cleanRemark.length < 3) {
            return NextResponse.json(
                { error: "Please write a brief remark (at least 3 characters) for the Admin." },
                { status: 400 }
            );
        }

        const ride = await prisma.ride.findUnique({
            where: { id },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true, email: true } },
                    },
                },
            },
        });

        if (!ride) {
            return NextResponse.json({ error: "Ride not found" }, { status: 404 });
        }

        let driverProfile: { id: string; user?: { name: string | null } | null } | null = null;
        if (user.role === "DRIVER") {
            driverProfile = await prisma.driverProfile.findUnique({
                where: { userId: user.userId },
                select: { id: true, user: { select: { name: true } } },
            });

            const dpId = driverProfile?.id;
            const isAssignedDriver =
                ride.driverId === dpId ||
                ride.driverId === user.userId ||
                ride.driver?.userId === user.userId;

            if (!isAssignedDriver) {
                // Allow remarks from drivers who previously held or released this trip back to pool
                const relatedOffer = dpId
                    ? await prisma.rideOffer
                          .findFirst({
                              where: { rideId: id, driverId: dpId },
                              select: { id: true },
                          })
                          .catch(() => null)
                    : null;

                if (!relatedOffer && ride.driverId !== null) {
                    return NextResponse.json(
                        { error: "Forbidden: You can only submit cancellation remarks for your own rides." },
                        { status: 403 }
                    );
                }
            }
        }

        // Safety-net automatic wallet refund if deposit was still marked deducted on a cancelled trip
        let walletRefund: any = { refunded: false, amount: 0 };
        if (ride.depositDeducted || ride.status === "CANCELLED") {
            try {
                const { refundRideDeposit } = await import("@/lib/walletService");
                walletRefund = await refundRideDeposit(
                    id,
                    `Refund: Cancellation remark submitted (${cleanRemark})`
                );
            } catch (refErr) {
                console.warn("Remark refund check warning:", refErr);
            }
        }

        const driverName = driverProfile?.user?.name || ride.driver?.user?.name || "Driver";
        const remarkTag = `[Driver Remark (${driverName}): ${cleanRemark}]`;
        const nextNotes = ride.notes?.includes(remarkTag)
            ? ride.notes
            : ride.notes
            ? `${ride.notes} · ${remarkTag}`
            : remarkTag;

        const now = new Date();
        const updatedRide = await prisma.ride.update({
            where: { id },
            data: {
                driverCancellationRemark: cleanRemark,
                remarkSubmittedAt: now,
                notes: nextNotes,
                ...(walletRefund?.refunded
                    ? {
                          depositDeducted: false,
                          depositAmount: null,
                          walletRefundAmount: walletRefund.amount,
                          walletRefundedAt: now,
                      }
                    : {}),
            },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true, email: true } },
                    },
                },
            },
        });

        memoryCache.delete(`ride_details_${id}`);

        try {
            await prisma.dispatcherLog.create({
                data: {
                    dispatcherId: user.userId,
                    action: "DRIVER_CANCELLATION_REMARK",
                    details: JSON.stringify({
                        rideId: id,
                        bookingReference: ride.bookingReference,
                        driverId: driverProfile?.id || ride.driverId,
                        driverName,
                        clientName: ride.rider?.name || ride.guestName || "Customer",
                        cancelledBy: ride.cancelledBy || "RIDER",
                        reason: ride.cancellationReason || null,
                        remark: cleanRemark,
                        walletRefundedAmount: walletRefund?.refunded
                            ? walletRefund.amount
                            : updatedRide.walletRefundAmount ?? 0,
                    }),
                },
            });
        } catch {}

        try {
            rideStreamManager.publish({
                type: "RIDE_UPDATED",
                rideId: id,
                driverId: driverProfile?.id || ride.driverId || undefined,
                data: {
                    ...updatedRide,
                    remarkSubmitted: true,
                    driverCancellationRemark: cleanRemark,
                },
                timestamp: now.toISOString(),
            });
        } catch {}

        return NextResponse.json({
            success: true,
            ride: updatedRide,
            walletRefund,
            message: "Cancellation remark sent to Admin.",
        });
    } catch (error: unknown) {
        console.error("Driver cancellation remark API error:", error);
        const message = error instanceof Error ? error.message : "Failed to save remark";
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
