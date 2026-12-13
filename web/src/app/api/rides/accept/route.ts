import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { DispatchEngine } from "@/services/dispatchEngine";
import { rideStreamManager } from "@/lib/sse";

export async function POST(req: Request) {
    try {
        const user = await verifyJWT(req);
        if (!user || user.role !== "DRIVER") {
            return NextResponse.json({ error: "Unauthorized. Driver access only." }, { status: 401 });
        }

        const body = await req.json();
        const { rideId, driverPaymentPhone, lat, lng, heading, speed } = body;

        if (!rideId) {
            return NextResponse.json({ error: "rideId is required." }, { status: 400 });
        }

        let driverProfile = await prisma.driverProfile.findUnique({
            where: { userId: user.userId },
        });

        if (!driverProfile || (driverProfile.approvalStatus && driverProfile.approvalStatus !== "APPROVED")) {
            return NextResponse.json({ 
                error: "Your driver account is pending review or not approved. You cannot accept rides.",
                code: "DRIVER_NOT_APPROVED",
                approvalStatus: driverProfile?.approvalStatus || "PENDING"
            }, { status: 403 });
        }

        const hasLiveCoords =
            typeof lat === "number" &&
            Number.isFinite(lat) &&
            typeof lng === "number" &&
            Number.isFinite(lng);

        if (!driverProfile.isOnline || hasLiveCoords) {
            driverProfile = await prisma.driverProfile.update({
                where: { id: driverProfile.id },
                data: {
                    isOnline: true,
                    ...(hasLiveCoords
                        ? {
                              currentLat: lat,
                              currentLng: lng,
                              ...(typeof heading === "number" && Number.isFinite(heading) ? { heading } : {}),
                              ...(typeof speed === "number" && Number.isFinite(speed) ? { speed } : {}),
                              lastPing: new Date(),
                          }
                        : {}),
                },
            });
        }

        // Verify ride existence and status prior to accepting
        const targetRide = await prisma.ride.findUnique({
            where: { id: rideId },
            select: { id: true, status: true, bookingReference: true, driverId: true, fare: true, depositDeducted: true }
        });

        if (!targetRide) {
            return NextResponse.json({ error: "Ride not found", code: "NOT_FOUND" }, { status: 404 });
        }

        if (targetRide.status === "CANCELLED") {
            return NextResponse.json({
                error: "This ride request was already cancelled by the customer.",
                code: "RIDE_CANCELLED"
            }, { status: 409 });
        }

        // Allow accepting REQUESTED rides (open pool) OR ASSIGNED rides (customer selected this driver)
        const isAssignedToMe = targetRide.status === "ASSIGNED" && targetRide.driverId === driverProfile.id;
        if (targetRide.status !== "REQUESTED" && !isAssignedToMe) {
            return NextResponse.json({
                error: "This ride is no longer available.",
                code: "ALREADY_TAKEN"
            }, { status: 409 });
        }

        // Validate driver wallet eligibility and deposit coverage BEFORE claiming the ride
        const {
            checkDriverEligibility,
            ensureDriverWallet,
            calculateRideDeposit,
            collectRideDepositIfDue,
        } = await import("@/lib/walletService");
        await ensureDriverWallet(driverProfile.id, {
            userId: user.userId,
            email: user.email,
        });
        const depositAmount = await calculateRideDeposit(targetRide.fare);
        const eligibility = await checkDriverEligibility(driverProfile.id);
        const requiredMinimum = Math.max(eligibility.minBalance, depositAmount);

        if (!eligibility.eligible || (!targetRide.depositDeducted && eligibility.balance < depositAmount)) {
            return NextResponse.json({
                error: `Insufficient Wallet Balance. Your balance is ${eligibility.balance.toFixed(2)} LRD. You need at least ${requiredMinimum.toFixed(2)} LRD (including ${depositAmount.toFixed(2)} LRD ride deposit) to accept rides. Please fund your wallet to continue.`,
                code: "INSUFFICIENT_WALLET_BALANCE",
                balance: eligibility.balance,
                minBalance: requiredMinimum,
                depositAmount,
                shortfall: Math.max(0, requiredMinimum - eligibility.balance),
            }, { status: 402 });
        }

        const result = await DispatchEngine.acceptRideOffer(
            rideId,
            driverProfile.id,
            driverPaymentPhone
        );

        if (!result.success) {
            return NextResponse.json(
                { error: result.message, code: result.code },
                { status: result.code === "ALREADY_TAKEN" ? 409 : 400 }
            );
        }

        // Atomically deduct the ride deposit immediately upon acceptance
        const walletCharge = await collectRideDepositIfDue({
            driverProfileId: driverProfile.id,
            rideId,
            fare: (result.ride as { fare?: number | null } | undefined)?.fare ?? targetRide.fare,
            userId: user.userId,
            email: user.email,
            note: `Ride deposit on accept for ${targetRide.bookingReference || rideId}`,
        });

        if (!walletCharge.eligible) {
            await prisma.ride.updateMany({
                where: { id: rideId, driverId: driverProfile.id, status: "ACCEPTED" },
                data: { status: "REQUESTED", driverId: null },
            }).catch(() => {});

            return NextResponse.json({
                error: walletCharge.error || "Insufficient Wallet Balance to cover ride deposit.",
                code: "INSUFFICIENT_WALLET_BALANCE",
                balance: walletCharge.balance,
                minBalance: walletCharge.minBalance,
                depositAmount: walletCharge.depositAmount,
                shortfall: walletCharge.shortfall,
            }, { status: 402 });
        }

        if (result.ride && typeof result.ride === "object") {
            Object.assign(result.ride, {
                depositDeducted: true,
                depositAmount: walletCharge.depositAmount,
            });
        }

        if (walletCharge.deducted) {
            try {
                rideStreamManager.publish({
                    type: "WALLET_UPDATED",
                    driverId: driverProfile.id,
                    data: {
                        driverId: driverProfile.id,
                        balance: walletCharge.balance,
                        deductedAmount: walletCharge.depositAmount,
                        rideId,
                    },
                    timestamp: new Date().toISOString(),
                });
            } catch {}
        }

        return NextResponse.json({
            ...result,
            wallet: {
                deducted: walletCharge.deducted,
                alreadyDeducted: walletCharge.alreadyDeducted,
                depositAmount: walletCharge.depositAmount,
                balance: walletCharge.balance,
            },
        });
    } catch (error) {
        console.error("Ride acceptance API error:", error);
        return NextResponse.json({ error: "Failed to accept ride" }, { status: 500 });
    }
}
