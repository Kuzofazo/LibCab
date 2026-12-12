import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import bcrypt from "bcryptjs";
import { rideStreamManager } from "@/lib/sse";
import { DispatchEngine } from "@/services/dispatchEngine";
import { ensureRideSchema } from "@/lib/rideSchema";
import { isDisallowedPaymentMethod, normalizePaymentMethod } from "@/lib/payments";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(req: Request) {
    try {
        await ensureRideSchema();
        const body = await req.json();
        const {
            sessionId,
            pickup,
            destination,
            payment,
            guestName,
            rideCategory,
            driverId,
            vehicleType,
            fare,
            originLat,
            originLng,
            destLat,
            destLng,
            phone
        } = body;

        if (!pickup || !destination) {
            return NextResponse.json({ error: "Missing required fields: pickup and destination are required" }, { status: 400 });
        }

        if (isDisallowedPaymentMethod(payment)) {
            return NextResponse.json({ error: "Only Mobile Money and Cash payments are supported on this platform." }, { status: 400 });
        }

        // 1. Resolve or Create Session
        let guestPhone = phone || "0880000000";
        let activeSessionId = sessionId;

        if (sessionId && sessionId !== "GUEST-SESSION") {
            try {
                const existingSession = await prisma.guestSession.findUnique({
                    where: { id: sessionId }
                });
                if (existingSession && existingSession.isActive) {
                    guestPhone = existingSession.phone;
                }
            } catch (err) {
                console.warn("Session lookup skipped:", err);
            }
        }

        // Ensure a valid guestSession exists in database so subsequent lookups succeed
        try {
            const upsertedSession = await prisma.guestSession.upsert({
                where: { phone: guestPhone },
                update: { isActive: true },
                create: { phone: guestPhone, isActive: true }
            });
            activeSessionId = upsertedSession.id;
        } catch (sessErr) {
            console.warn("Guest session upsert warning:", sessErr);
        }

        // 2. Find or create placeholder guest user
        let guestUser = await prisma.user.findUnique({ where: { email: "guest@africab.com" } });
        if (!guestUser) {
            const hashedPlaceholder = await bcrypt.hash("guest_placeholder_" + Math.random(), 10);
            guestUser = await prisma.user.create({
                data: {
                    email: "guest@africab.com",
                    name: "Guest User",
                    password: hashedPlaceholder,
                    role: "RIDER",
                    phone: guestPhone
                }
            });
        }
        const guestUserId = guestUser.id;

        // 3. Safely resolve selected driver to prevent Foreign Key constraint errors with mock/sample drivers
        let resolvedDriverProfileId: string | null = null;
        let initialStatus = "REQUESTED";

        if (driverId) {
            const driverProfile = await prisma.driverProfile.findFirst({
                where: {
                    OR: [
                        { id: driverId },
                        { userId: driverId }
                    ]
                }
            });
            if (driverProfile) {
                resolvedDriverProfileId = driverProfile.id;
                // Keep ASSIGNED so driver must accept via the ride-offer alert
                initialStatus = "ASSIGNED";
            }
        }

        // 4. Generate reference & share tokens then create Ride
        const cryptoModule = await import("crypto");
        const shareToken = cryptoModule.randomBytes(16).toString("hex");
        const shareExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const randomRefSuffix = cryptoModule.randomBytes(3).toString("hex").toUpperCase();
        const bookingReference = `AC-${randomRefSuffix}`;

        const ride = await prisma.ride.create({
            data: {
                riderId: guestUserId,
                driverId: resolvedDriverProfileId,
                guestPhone,
                guestName: guestName || "Guest Customer",
                originAddress: pickup,
                destAddress: destination,
                vehicleType: vehicleType || "Car",
                rideCategory: rideCategory || "Regular",
                paymentMethod: normalizePaymentMethod(payment),
                customerPaymentPhone: phone || guestPhone,
                status: initialStatus,
                paymentStatus: "PENDING",
                shareToken,
                shareExpiresAt,
                isSharingActive: true,
                bookingReference,
                fare: fare !== undefined && fare !== null ? parseFloat(String(fare)) : null,
                originLat: (originLat !== undefined && originLat !== null && !isNaN(Number(originLat)) && Number(originLat) !== 0) ? parseFloat(String(originLat)) : 6.3156,
                originLng: (originLng !== undefined && originLng !== null && !isNaN(Number(originLng)) && Number(originLng) !== 0) ? parseFloat(String(originLng)) : -10.8074,
                destLat: (destLat !== undefined && destLat !== null && !isNaN(Number(destLat)) && Number(destLat) !== 0) ? parseFloat(String(destLat)) : 6.3000,
                destLng: (destLng !== undefined && destLng !== null && !isNaN(Number(destLng)) && Number(destLng) !== 0) ? parseFloat(String(destLng)) : -10.7900,
            },
            include: {
                rider: { select: { id: true, name: true, phone: true, email: true } },
                driver: {
                    include: {
                        user: { select: { id: true, name: true, phone: true } }
                    }
                }
            }
        });

        // Create Dispatcher Log so Admin notification bell alerts immediately
        try {
            await prisma.dispatcherLog.create({
                data: {
                    action: "RIDE_REQUESTED",
                    details: JSON.stringify({
                        rideId: ride.id,
                        bookingReference: ride.bookingReference,
                        clientName: ride.guestName || "Guest Customer",
                        guestPhone: ride.guestPhone,
                        originAddress: ride.originAddress,
                        destAddress: ride.destAddress,
                        vehicleType: ride.vehicleType,
                        rideCategory: ride.rideCategory,
                        paymentMethod: ride.paymentMethod,
                        driverId: resolvedDriverProfileId,
                        driverName: ride.driver?.user?.name,
                        fare: ride.fare,
                    })
                }
            });
        } catch (logErr) {
            console.warn("Guest dispatcherLog notice:", logErr);
        }

        // 5. Broadcast to live SSE stream for real-time dispatchers & admins
        try {
            if (!resolvedDriverProfileId) {
                // No driver selected: broadcast to all for auto-dispatch
                rideStreamManager.publish({
                    type: "RIDE_REQUESTED",
                    rideId: ride.id,
                    data: ride,
                    timestamp: new Date().toISOString()
                });
            } else {
                // Driver was manually selected:
                // Create a RideOffer so the driver gets the Accept prompt
                const offerExpiresAt = new Date(Date.now() + 60_000);
                await prisma.rideOffer.upsert({
                    where: { rideId_driverId: { rideId: ride.id, driverId: resolvedDriverProfileId } },
                    create: {
                        rideId: ride.id,
                        driverId: resolvedDriverProfileId,
                        status: "PENDING",
                        expiresAt: offerExpiresAt,
                    },
                    update: {
                        status: "PENDING",
                        expiresAt: offerExpiresAt,
                    },
                }).catch((err) => console.error("Failed to create guest RideOffer:", err));

                // Fire RIDE_OFFER_RECEIVED so the driver's dashboard shows the Accept button
                rideStreamManager.publish({
                    type: "RIDE_OFFER_RECEIVED",
                    rideId: ride.id,
                    driverId: resolvedDriverProfileId,
                    data: {
                        ride,
                        offerExpiresAt: offerExpiresAt.toISOString(),
                        countdownSeconds: 60,
                    },
                    timestamp: new Date().toISOString()
                });

                // Also fire DRIVER_ASSIGNED & RIDE_REQUESTED for Admin Dispatch & Driver awareness
                rideStreamManager.publish({
                    type: "DRIVER_ASSIGNED",
                    rideId: ride.id,
                    driverId: resolvedDriverProfileId,
                    data: ride,
                    timestamp: new Date().toISOString()
                });

                rideStreamManager.publish({
                    type: "RIDE_REQUESTED",
                    rideId: ride.id,
                    driverId: resolvedDriverProfileId,
                    data: ride,
                    timestamp: new Date().toISOString()
                });

                // Push notification to the selected driver
                try {
                    const dp = await prisma.driverProfile.findUnique({
                        where: { id: resolvedDriverProfileId },
                        select: { pushToken: true, fcmToken: true, soundEnabled: true, vibrationEnabled: true },
                    });
                    if (dp) {
                        const { PushNotificationService } = await import("@/services/pushNotificationService");
                        await PushNotificationService.notifyDriversOfRideRequest(
                            [{
                                id: resolvedDriverProfileId,
                                pushToken: dp.pushToken,
                                fcmToken: dp.fcmToken,
                                soundEnabled: dp.soundEnabled !== false,
                                vibrationEnabled: dp.vibrationEnabled !== false,
                            }],
                            {
                                rideId: ride.id,
                                originAddress: ride.originAddress,
                                destAddress: ride.destAddress,
                                originLat: ride.originLat || 0,
                                originLng: ride.originLng || 0,
                                destLat: ride.destLat || 0,
                                destLng: ride.destLng || 0,
                                distanceKm: 0,
                                etaMinutes: 0,
                                fare: ride.fare || 0,
                                vehicleType: ride.vehicleType ?? undefined,
                                rideCategory: ride.rideCategory ?? undefined,
                                expiresAt: offerExpiresAt.toISOString(),
                            }
                        ).catch(() => {});
                    }
                } catch (pushErr) {
                    console.warn("Guest driver assignment push notification error:", pushErr);
                }
            }
        } catch (streamErr) {
            console.error("SSE stream broadcast error:", streamErr);
        }

        // 6. Trigger automatic driver dispatch engine if no driver directly selected
        // Await bounded dispatch before returning so serverless runtimes do not cancel RideOffer creation
        if (!resolvedDriverProfileId) {
            let dispatchTimer: ReturnType<typeof setTimeout> | undefined;
            try {
                await Promise.race([
                    DispatchEngine.autoDispatchRide(ride.id),
                    new Promise<void>((resolve) => {
                        dispatchTimer = setTimeout(resolve, 4000);
                    }),
                ]);
            } catch (err) {
                console.error("Guest ride auto-dispatch error:", err);
            } finally {
                if (dispatchTimer) clearTimeout(dispatchTimer);
            }
        }

        return NextResponse.json({ ...ride, sessionId: activeSessionId });

    } catch (error: any) {
        console.error("Create Guest Ride Error:", error);
        return NextResponse.json({
            error: "Failed to create ride",
            details: error.message || String(error),
            meta: (error as any).meta,
            code: (error as any).code
        }, { status: 500 });
    }
}

export async function PATCH(req: Request) {
    try {
        await ensureRideSchema();
        const body = await req.json();
        const { rideId, sessionId, status, reason } = body;

        if (!rideId || !status) {
            return NextResponse.json({ error: "Missing parameters" }, { status: 400 });
        }

        // Only allow CONFIRMED or CANCELLED status changes for this vector
        if (status !== "CONFIRMED" && status !== "CANCELLED") {
            return NextResponse.json({ error: "Invalid status command for client" }, { status: 400 });
        }

        const validRide = await prisma.ride.findUnique({
            where: { id: rideId },
            include: {
                rider: { select: { id: true, email: true, name: true, phone: true } },
            }
        });

        if (!validRide) {
            return NextResponse.json({ error: "Ride not found" }, { status: 404 });
        }

        // Scope unauthenticated updates to guest-created rides only
        const isGuestRide =
            validRide.rider?.email === "guest@africab.com" ||
            Boolean(validRide.guestPhone) ||
            !validRide.riderId;
        if (!isGuestRide) {
            return NextResponse.json({ error: "Unauthorized to modify authenticated ride without session" }, { status: 401 });
        }

        const now = new Date();
        let walletRefund: { refunded: boolean; amount?: number; balance?: number; message?: string } = { refunded: false, amount: 0 };
        const cleanReason = (typeof reason === "string" && reason.trim()) ? reason.trim() : "Cancelled by guest customer";

        if (status === "CANCELLED") {
            if (validRide.status === "COMPLETED") {
                return NextResponse.json({ error: "Cannot cancel a ride that has already been completed." }, { status: 400 });
            }
            if (validRide.status === "CANCELLED") {
                return NextResponse.json(validRide);
            }

            if (validRide.depositDeducted || validRide.driverId) {
                try {
                    const { refundRideDeposit } = await import("@/lib/walletService");
                    walletRefund = await refundRideDeposit(rideId, `Refund: Guest customer cancelled trip (${cleanReason})`);
                } catch (refundErr) {
                    console.error("Refund on guest ride cancellation error:", refundErr);
                }
            }
        }

        const updatedRide = await prisma.ride.update({
            where: { id: rideId },
            data: {
                status,
                ...(status === "CANCELLED" ? {
                    cancelledBy: "RIDER",
                    cancellationReason: cleanReason,
                    cancelledAt: now,
                    depositDeducted: false,
                    depositAmount: null,
                    ...(walletRefund?.refunded
                        ? { walletRefundAmount: walletRefund.amount, walletRefundedAt: now }
                        : {}),
                    notes: validRide.notes
                        ? `${validRide.notes} · [Guest cancelled: ${cleanReason}]`
                        : `[Guest cancelled: ${cleanReason}]`,
                } : {})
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

        if (status === "CANCELLED") {
            await prisma.rideOffer?.updateMany?.({
                where: { rideId, status: "PENDING" },
                data: { status: "EXPIRED", respondedAt: now },
            })?.catch?.(() => {});
        }

        try {
            const { memoryCache } = await import("@/lib/cache");
            memoryCache.delete(`ride_details_${rideId}`);
        } catch {}

        try {
            if (status === "CANCELLED") {
                rideStreamManager.publish({
                    type: "RIDE_CANCELLED",
                    rideId: updatedRide.id,
                    driverId: updatedRide.driverId || undefined,
                    data: {
                        ...updatedRide,
                        cancelledBy: "RIDER",
                        reason: cleanReason,
                        walletRefund,
                        message: `Guest passenger ${validRide.guestName || "Customer"} cancelled ride #${validRide.bookingReference || rideId.slice(-6).toUpperCase()}.`
                    },
                    timestamp: now.toISOString()
                });
            }

            rideStreamManager.publish({
                type: "RIDE_UPDATED",
                rideId: updatedRide.id,
                driverId: updatedRide.driverId || undefined,
                data: updatedRide,
                timestamp: now.toISOString()
            });
        } catch {}

        if (status === "CONFIRMED") {
            try {
                await prisma.dispatcherLog.create({
                    data: {
                        action: "CUSTOMER_CONFIRMED",
                        details: JSON.stringify({ rideId, guestName: validRide.guestName })
                    }
                });
            } catch {}
        }
        if (status === "CANCELLED") {
            try {
                await prisma.dispatcherLog.create({
                    data: {
                        action: "CUSTOMER_CANCELLED",
                        details: JSON.stringify({
                            rideId,
                            guestName: validRide.guestName,
                            reason: cleanReason,
                            assignedDriverId: validRide.driverId,
                            walletRefundedAmount: walletRefund?.refunded ? walletRefund.amount : 0,
                            sessionId: sessionId || undefined,
                        })
                    }
                });
            } catch {}
        }

        return NextResponse.json(updatedRide);

    } catch (error: any) {
        return NextResponse.json({ error: "Failed to patch state", details: error.message }, { status: 500 });
    }
}
