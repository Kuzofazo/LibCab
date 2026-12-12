import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { memoryCache } from "@/lib/cache";
import { rideStreamManager } from "@/lib/sse";
import { DispatchEngine } from "@/services/dispatchEngine";
import { ensureRideSchema } from "@/lib/rideSchema";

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

        const { id } = await params;
        if (!id) {
            return NextResponse.json({ error: "Ride ID is required" }, { status: 400 });
        }

        const body = await req.json().catch(() => ({}));
        const { reason = "", remark = "", returnToPool = false, cancelledBy: requestedCancelledBy } = body;

        const ride = await prisma.ride.findUnique({
            where: { id },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true, email: true } }
                    }
                }
            }
        });

        if (!ride) {
            return NextResponse.json({ error: "Ride not found" }, { status: 404 });
        }

        if (ride.status === "COMPLETED") {
            return NextResponse.json({ error: "Cannot cancel a ride that has already been completed." }, { status: 400 });
        }

        if (ride.status === "CANCELLED") {
            return NextResponse.json({ error: "This ride is already cancelled.", ride }, { status: 200 });
        }

        const callerRole = user.role;
        const callerUserId = user.userId;

        // Invalidate in-memory cache
        memoryCache.delete(`ride_details_${id}`);

        // ─────────────────────────────────────────────────────────────────────
        // CASE 1: DRIVER CANCELLATION
        // ─────────────────────────────────────────────────────────────────────
        if (callerRole === "DRIVER") {
            let driverProfile = await prisma.driverProfile.findUnique({
                where: { userId: callerUserId },
                include: { user: { select: { name: true, phone: true } } }
            });

            if (!driverProfile) {
                driverProfile = await prisma.driverProfile.findUnique({
                    where: { id: callerUserId },
                    include: { user: { select: { name: true, phone: true } } }
                });
            }

            const driverProfileId = driverProfile?.id;
            const driverName = driverProfile?.user?.name || "Driver";
            const cleanRemark = (typeof remark === "string" && remark.trim()) ? remark.trim() : (typeof reason === "string" ? reason.trim() : "");
            const finalReason = (typeof reason === "string" && reason.trim()) ? reason.trim() : (cleanRemark || "Driver released trip");
            const now = new Date();

            // Refund any deducted deposit immediately (< 5s) before updating Ride status/driverId
            let walletRefund: { refunded: boolean; amount?: number; balance?: number; message?: string } = { refunded: false, amount: 0 };
            if (ride.depositDeducted || ride.driverId) {
                try {
                    const { refundRideDeposit } = await import("@/lib/walletService");
                    walletRefund = await refundRideDeposit(id, `Refund: Driver cancelled trip (${cleanRemark || finalReason})`);
                } catch (refErr) {
                    console.error("Failed to refund deposit on driver cancellation:", refErr);
                }
            }

            const noteEntry = cleanRemark && cleanRemark !== finalReason
                ? `[Driver ${driverName} (${returnToPool !== false ? "released trip" : "cancelled"}): ${finalReason} | Remark: ${cleanRemark}]`
                : `[Driver ${driverName} (${returnToPool !== false ? "released trip" : "cancelled"}): ${finalReason}]`;

            // If returnToPool is true (or default for driver cancel):
            // Reset the trip back to REQUESTED with driverId: null so another driver can take it!
            if (returnToPool !== false) {
                // Update ride: reset driverId to null, status back to REQUESTED
                const updatedRide = await prisma.ride.update({
                    where: { id },
                    data: {
                        driverId: null,
                        status: "REQUESTED",
                        startedAt: null,
                        depositDeducted: false,
                        depositAmount: null,
                        cancelledBy: "DRIVER",
                        cancellationReason: finalReason,
                        driverCancellationRemark: cleanRemark || null,
                        remarkSubmittedAt: cleanRemark ? now : undefined,
                        cancelledAt: now,
                        ...(walletRefund?.refunded
                            ? { walletRefundAmount: walletRefund.amount, walletRefundedAt: now }
                            : {}),
                        notes: ride.notes
                            ? `${ride.notes} · ${noteEntry}`
                            : noteEntry,
                    },
                    include: {
                        rider: { select: { id: true, name: true, phone: true, email: true } },
                        driver: {
                            include: {
                                user: { select: { id: true, name: true, phone: true, email: true } }
                            }
                        }
                    }
                });

                // Mark this driver's offer as DECLINED so they aren't immediately offered it again
                if (driverProfileId) {
                    await prisma.rideOffer.updateMany({
                        where: { rideId: id, driverId: driverProfileId },
                        data: { status: "DECLINED", respondedAt: now }
                    }).catch(() => {});
                }

                // Create audit log
                try {
                    await prisma.dispatcherLog.create({
                        data: {
                            dispatcherId: callerUserId,
                            action: "DRIVER_CANCELLED_RETURNED_TO_POOL",
                            details: JSON.stringify({
                                rideId: id,
                                bookingReference: ride.bookingReference,
                                driverId: driverProfileId,
                                driverName,
                                reason: finalReason,
                                remark: cleanRemark || finalReason,
                                walletRefundedAmount: walletRefund?.refunded ? walletRefund.amount : 0,
                                clientName: ride.rider?.name || ride.guestName,
                                pickup: ride.originAddress,
                                destination: ride.destAddress,
                            })
                        }
                    });
                } catch {}

                // Broadcast SSE:
                // 1. Tell this specific driver: ride is cancelled/cleared from their queue + refund confirmation
                rideStreamManager.publish({
                    type: "RIDE_CANCELLED",
                    rideId: id,
                    driverId: driverProfileId,
                    data: {
                        ...updatedRide,
                        cancelledBy: "DRIVER",
                        driverReleased: true,
                        reason: finalReason,
                        driverCancellationRemark: cleanRemark || null,
                        walletRefund,
                        message: "Trip cancelled and returned to dispatch queue."
                    },
                    timestamp: now.toISOString()
                });

                // 2. Tell the customer: searching for another driver
                rideStreamManager.publish({
                    type: "RIDE_UPDATED",
                    rideId: id,
                    data: {
                        ...updatedRide,
                        status: "REQUESTED",
                        driver: null,
                        driverId: null,
                        message: "Your driver had to cancel. Re-matching you with another nearby driver..."
                    },
                    timestamp: now.toISOString()
                });

                // 3. Re-dispatch to other nearby online drivers & notify Dispatch dashboard
                rideStreamManager.publish({
                    type: "RIDE_REQUESTED",
                    rideId: id,
                    data: updatedRide,
                    timestamp: now.toISOString()
                });

                let redispatchTimer: ReturnType<typeof setTimeout> | undefined;
                try {
                    await Promise.race([
                        DispatchEngine.autoDispatchRide(id),
                        new Promise<void>((resolve) => {
                            redispatchTimer = setTimeout(resolve, 3500);
                        }),
                    ]);
                } catch (err) {
                    console.error("Auto-redispatch error after driver release:", err);
                } finally {
                    if (redispatchTimer) clearTimeout(redispatchTimer);
                }

                return NextResponse.json({
                    success: true,
                    action: "RETURNED_TO_POOL",
                    message: "Trip cancelled and returned to dispatch pool for reassignment.",
                    walletRefund,
                    ride: updatedRide
                });
            } else {
                // Driver requested terminal cancellation (e.g. Passenger No-Show / Fraud)
                const updatedRide = await prisma.ride.update({
                    where: { id },
                    data: {
                        status: "CANCELLED",
                        depositDeducted: false,
                        depositAmount: null,
                        cancelledBy: "DRIVER",
                        cancellationReason: finalReason,
                        driverCancellationRemark: cleanRemark || null,
                        remarkSubmittedAt: cleanRemark ? now : undefined,
                        cancelledAt: now,
                        ...(walletRefund?.refunded
                            ? { walletRefundAmount: walletRefund.amount, walletRefundedAt: now }
                            : {}),
                        notes: ride.notes
                            ? `${ride.notes} · ${noteEntry}`
                            : noteEntry,
                    },
                    include: {
                        rider: { select: { id: true, name: true, phone: true, email: true } },
                        driver: {
                            include: {
                                user: { select: { id: true, name: true, phone: true, email: true } }
                            }
                        }
                    }
                });

                await prisma.rideOffer.updateMany({
                    where: { rideId: id, status: "PENDING" },
                    data: { status: "EXPIRED", respondedAt: now }
                }).catch(() => {});

                try {
                    await prisma.dispatcherLog.create({
                        data: {
                            dispatcherId: callerUserId,
                            action: "DRIVER_CANCELLED",
                            details: JSON.stringify({
                                rideId: id,
                                bookingReference: ride.bookingReference,
                                driverId: driverProfileId,
                                driverName,
                                reason: finalReason,
                                remark: cleanRemark || finalReason,
                                walletRefundedAmount: walletRefund?.refunded ? walletRefund.amount : 0,
                                clientName: ride.rider?.name || ride.guestName,
                            })
                        }
                    });
                } catch {}

                rideStreamManager.publish({
                    type: "RIDE_CANCELLED",
                    rideId: id,
                    driverId: driverProfileId,
                    data: {
                        ...updatedRide,
                        cancelledBy: "DRIVER",
                        reason: finalReason,
                        driverCancellationRemark: cleanRemark || null,
                        walletRefund,
                    },
                    timestamp: now.toISOString()
                });

                return NextResponse.json({
                    success: true,
                    action: "CANCELLED",
                    message: "Trip has been cancelled.",
                    walletRefund,
                    ride: updatedRide
                });
            }
        }

        // ─────────────────────────────────────────────────────────────────────
        // CASE 2: CUSTOMER / RIDER CANCELLATION
        // ─────────────────────────────────────────────────────────────────────
        const previousDriverId = ride.driverId;
        const customerName = ride.rider?.name || ride.guestName || "Customer";
        const isAfterStart = Boolean(ride.startedAt || ride.status === "IN_PROGRESS");
        const cleanCustomerReason = (typeof reason === "string" && reason.trim()) ? reason.trim() : (isAfterStart ? "Cancelled after trip started" : "Customer cancelled");
        const now = new Date();

        // Refund any deducted driver wallet deposit immediately (< 5s), whether pre-start or after-start
        let walletRefund: { refunded: boolean; amount?: number; balance?: number; message?: string } = { refunded: false, amount: 0 };
        if (ride.depositDeducted || previousDriverId) {
            try {
                const { refundRideDeposit } = await import("@/lib/walletService");
                walletRefund = await refundRideDeposit(id, `Refund: Customer cancelled trip (${cleanCustomerReason})`);
            } catch (refundErr) {
                console.error("Refund on customer cancellation error:", refundErr);
            }
        }

        // Scenario B: In-Progress Cancellation (Ride already started)
        if (isAfterStart) {
            const cancellationFare = body.cancellationFare !== undefined 
                ? Number(body.cancellationFare) 
                : Math.max(5.00, Math.round(((ride.fare || 25.0) * 0.5) * 100) / 100);

            const updatedRide = await prisma.ride.update({
                where: { id },
                data: {
                    cancelledAfterStart: true,
                    cancellationFare,
                    paymentAwaitingPassenger: true,
                    cancelledBy: "RIDER",
                    cancellationReason: cleanCustomerReason,
                    cancelledAt: now,
                    ...(walletRefund?.refunded
                        ? { depositDeducted: false, depositAmount: null, walletRefundAmount: walletRefund.amount, walletRefundedAt: now }
                        : {}),
                    actualDistanceTravelled: body.actualDistanceTravelled ? Number(body.actualDistanceTravelled) : undefined,
                    notes: ride.notes
                        ? `${ride.notes} · [In-progress cancel requested: ${cleanCustomerReason}]`
                        : `[In-progress cancel requested: ${cleanCustomerReason}]`,
                },
                include: {
                    rider: { select: { id: true, name: true, phone: true, email: true } },
                    driver: {
                        include: {
                            user: { select: { id: true, name: true, phone: true, email: true } }
                        }
                    },
                    stops: { orderBy: { sequence: "asc" } }
                }
            });

            // Broadcast PAYMENT_REQUESTED to passenger and driver
            const paymentPayload = {
                rideId: id,
                bookingReference: ride.bookingReference,
                fare: cancellationFare,
                cancellationFare,
                cancellationType: "AFTER_START",
                reason: cleanCustomerReason,
                originAddress: ride.originAddress,
                destAddress: ride.destAddress,
                driverName: ride.driver?.user?.name || "Driver",
                paymentAwaitingPassenger: true,
                walletRefund,
                message: `Trip cancelled mid-journey. Cancellation fare of $${cancellationFare.toFixed(2)} is due.`
            };

            rideStreamManager.publish({
                type: "PAYMENT_REQUESTED",
                rideId: id,
                driverId: previousDriverId || undefined,
                data: paymentPayload,
                timestamp: now.toISOString()
            });

            rideStreamManager.publish({
                type: "RIDE_UPDATED",
                rideId: id,
                driverId: previousDriverId || undefined,
                data: updatedRide,
                timestamp: now.toISOString()
            });

            // Audit log
            try {
                await prisma.dispatcherLog.create({
                    data: {
                        dispatcherId: callerUserId,
                        action: "CUSTOMER_CANCELLED_AFTER_START_PAYMENT_PENDING",
                        details: JSON.stringify({
                            rideId: id,
                            bookingReference: ride.bookingReference,
                            clientName: customerName,
                            reason: cleanCustomerReason,
                            cancellationFare,
                            assignedDriverId: previousDriverId,
                            walletRefundedAmount: walletRefund?.refunded ? walletRefund.amount : 0,
                        })
                    }
                });
            } catch {}

            return NextResponse.json({
                success: true,
                requiresPayment: true,
                cancellationFare,
                action: "PAYMENT_REQUIRED",
                message: "Trip was cancelled after start. Please settle the cancellation fare.",
                walletRefund,
                ride: updatedRide
            });
        }

        const updatedRide = await prisma.ride.update({
            where: { id },
            data: {
                status: "CANCELLED",
                cancelledBy: requestedCancelledBy || "RIDER",
                cancellationReason: cleanCustomerReason,
                cancelledAt: now,
                ...(walletRefund?.refunded
                    ? { depositDeducted: false, depositAmount: null, walletRefundAmount: walletRefund.amount, walletRefundedAt: now }
                    : {}),
                notes: ride.notes
                    ? `${ride.notes} · [Customer cancelled: ${cleanCustomerReason}]`
                    : `[Customer cancelled: ${cleanCustomerReason}]`,
            },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true, email: true } }
                    }
                }
            }
        });

        // Expire all pending offers
        await prisma.rideOffer.updateMany({
            where: { rideId: id, status: "PENDING" },
            data: { status: "EXPIRED", respondedAt: now }
        }).catch(() => {});

        // Create audit log
        try {
            await prisma.dispatcherLog.create({
                data: {
                    dispatcherId: callerUserId,
                    action: "CUSTOMER_CANCELLED",
                    details: JSON.stringify({
                        rideId: id,
                        bookingReference: ride.bookingReference,
                        clientName: customerName,
                        reason: cleanCustomerReason,
                        assignedDriverId: previousDriverId,
                        assignedDriverName: ride.driver?.user?.name,
                        walletRefundedAmount: walletRefund?.refunded ? walletRefund.amount : 0,
                    })
                }
            });
        } catch {}

        // Broadcast RIDE_CANCELLED to:
        // 1. General stream (All dashboards, Dispatch, Available trips queue)
        // 2. Targeted driver channel (so the assigned driver receives high priority alert & writes remark)
        rideStreamManager.publish({
            type: "RIDE_CANCELLED",
            rideId: id,
            driverId: previousDriverId || undefined,
            data: {
                ...updatedRide,
                cancelledBy: requestedCancelledBy || "RIDER",
                reason: cleanCustomerReason,
                walletRefund,
                message: `Passenger ${customerName} has cancelled ride #${ride.bookingReference || id.slice(-6).toUpperCase()}.`
            },
            timestamp: now.toISOString()
        });

        return NextResponse.json({
            success: true,
            action: "CANCELLED",
            message: "Ride cancelled successfully.",
            walletRefund,
            ride: updatedRide
        });

    } catch (error: any) {
        console.error("Cancellation API error:", error);
        return NextResponse.json({
            error: "Failed to process cancellation",
            details: error.message || String(error)
        }, { status: 500 });
    }
}
