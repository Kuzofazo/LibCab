/**
 * Admin Driver Wallets API
 * GET  /api/admin/wallets               - List all driver wallets + balances + stats
 * POST /api/admin/wallets               - Update config, adjust balance (+/-), suspend/activate, create wallet
 */

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyJWT } from "@/lib/auth";
import { memoryCache } from "@/lib/cache";
import { rideStreamManager } from "@/lib/sse";
import {
    listAllWallets,
    updateWalletConfig,
    adminAdjustWallet,
    setWalletStatus,
    ensureDriverWallet,
    WalletAdjustmentError,
} from "@/lib/walletService";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
};

export async function GET(req: Request) {
    try {
        const payload = await verifyJWT(req);
        if (!payload || !["ADMIN", "SUPER_ADMIN"].includes(payload.role)) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_CACHE_HEADERS });
        }

        const { searchParams } = new URL(req.url);
        const page = parseInt(searchParams.get("page") ?? "1", 10);
        const limit = parseInt(searchParams.get("limit") ?? "200", 10);
        const filter = searchParams.get("filter") ?? "ALL"; // ALL, ELIGIBLE, INELIGIBLE, SUSPENDED, NO_WALLET
        const search = searchParams.get("search") ?? "";

        const result: any = await listAllWallets(filter, search);
        const driversWithoutWallets = result.driversWithoutWallets ?? [];

        const stats = {
            ...result.stats,
            driversWithoutWallets: result.stats?.driversWithoutWallets ?? driversWithoutWallets.length,
        };

        // Pagination
        const safePage = Number.isFinite(page) && page > 0 ? page : 1;
        const safeLimit = Number.isFinite(limit) && limit > 0 ? limit : 200;
        const skip = (safePage - 1) * safeLimit;
        const walletsList = result.wallets ?? [];
        const paged = walletsList.slice(skip, skip + safeLimit);

        return NextResponse.json({
            wallets: paged,
            driversWithoutWallets,
            stats,
            config: result.config,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total: walletsList.length,
                pages: Math.ceil(walletsList.length / safeLimit),
            },
        }, { headers: NO_CACHE_HEADERS });
    } catch (error) {
        console.error("Admin wallets GET error:", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500, headers: NO_CACHE_HEADERS });
    }
}

export async function POST(req: Request) {
    try {
        const payload = await verifyJWT(req);
        if (!payload || !["ADMIN", "SUPER_ADMIN"].includes(payload.role)) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_CACHE_HEADERS });
        }

        const body = await req.json();
        const { action } = body;

        if (action === "UPDATE_CONFIG") {
            const { minBalance, depositAmount, depositMode, depositPercent } = body;
            const updated = await updateWalletConfig({
                minBalance: minBalance !== undefined ? parseFloat(minBalance) : undefined,
                depositAmount: depositAmount !== undefined ? parseFloat(depositAmount) : undefined,
                depositMode: depositMode || undefined,
                depositPercent: depositPercent !== undefined ? parseFloat(depositPercent) : undefined,
            });

            // Audit log
            try {
                await prisma.dispatcherLog.create({
                    data: {
                        dispatcherId: payload.userId,
                        action: "WALLET_CONFIG_UPDATED",
                        details: JSON.stringify({ updated, adminId: payload.userId, adminRole: payload.role }),
                    },
                });
            } catch { }

            return NextResponse.json({
                success: true,
                message: "Wallet configuration updated successfully.",
                config: updated,
            }, { headers: NO_CACHE_HEADERS });
        }

        if (action === "ADJUST_WALLET") {
            const { driverProfileId, driverId, userId, amount, operation, note } = body;
            const targetDriverId = driverProfileId || driverId || userId;
            const parsedAmount = typeof amount === "number" ? amount : parseFloat(String(amount ?? ""));

            if (!targetDriverId || !Number.isFinite(parsedAmount) || parsedAmount === 0) {
                return NextResponse.json(
                    { error: "driverProfileId and a non-zero numeric amount are required." },
                    { status: 400, headers: NO_CACHE_HEADERS }
                );
            }

            const op = typeof operation === "string" ? operation.toLowerCase() : "";
            const signedAmount =
                op === "subtract" || op === "deduct" || op === "debit"
                    ? -Math.abs(parsedAmount)
                    : op === "add" || op === "credit"
                        ? Math.abs(parsedAmount)
                        : parsedAmount;

            const txn = await adminAdjustWallet({
                driverProfileId: targetDriverId,
                amount: signedAmount,
                note: typeof note === "string" ? note : "",
                adminUserId: payload.userId,
            });

            try {
                memoryCache.delete("admin_drivers_list");
            } catch { }

            // Broadcast live wallet update to driver session
            try {
                const resolvedProfileId = txn.walletId?.startsWith("wallet_")
                    ? txn.walletId.slice("wallet_".length)
                    : targetDriverId;
                rideStreamManager.publish({
                    type: "WALLET_UPDATED",
                    driverId: resolvedProfileId,
                    data: {
                        driverId: resolvedProfileId,
                        balance: txn.balanceAfter,
                        amount: signedAmount,
                        provider: "ADMIN",
                    },
                    timestamp: new Date().toISOString(),
                });
            } catch { }

            // Audit log
            try {
                await prisma.dispatcherLog.create({
                    data: {
                        dispatcherId: payload.userId,
                        action: "WALLET_ADJUSTED",
                        details: JSON.stringify({
                            driverProfileId: targetDriverId,
                            amount: signedAmount,
                            balanceBefore: txn.balanceBefore,
                            balanceAfter: txn.balanceAfter,
                            note: txn.note,
                            adminId: payload.userId,
                            adminRole: payload.role,
                        }),
                    },
                });
            } catch { }

            return NextResponse.json({
                success: true,
                transaction: txn,
                balanceBefore: txn.balanceBefore,
                newBalance: txn.balanceAfter,
                message: `Wallet ${signedAmount > 0 ? "credited" : "debited"} by ${Math.abs(signedAmount).toFixed(2)} LRD. New balance: ${txn.balanceAfter.toFixed(2)} LRD.`,
            }, { headers: NO_CACHE_HEADERS });
        }

        if (action === "SUSPEND_WALLET") {
            const { driverProfileId } = body;
            if (!driverProfileId) {
                return NextResponse.json({ error: "driverProfileId is required." }, { status: 400, headers: NO_CACHE_HEADERS });
            }
            await setWalletStatus(driverProfileId, "SUSPENDED");
            try { memoryCache.delete("admin_drivers_list"); } catch { }

            try {
                await prisma.dispatcherLog.create({
                    data: {
                        dispatcherId: payload.userId,
                        action: "WALLET_SUSPENDED",
                        details: JSON.stringify({ driverProfileId, adminId: payload.userId, adminRole: payload.role }),
                    },
                });
            } catch { }

            return NextResponse.json({ success: true, message: "Wallet suspended successfully." }, { headers: NO_CACHE_HEADERS });
        }

        if (action === "ACTIVATE_WALLET") {
            const { driverProfileId } = body;
            if (!driverProfileId) {
                return NextResponse.json({ error: "driverProfileId is required." }, { status: 400, headers: NO_CACHE_HEADERS });
            }
            await setWalletStatus(driverProfileId, "ACTIVE");
            try { memoryCache.delete("admin_drivers_list"); } catch { }

            try {
                await prisma.dispatcherLog.create({
                    data: {
                        dispatcherId: payload.userId,
                        action: "WALLET_ACTIVATED",
                        details: JSON.stringify({ driverProfileId, adminId: payload.userId, adminRole: payload.role }),
                    },
                });
            } catch { }

            return NextResponse.json({ success: true, message: "Wallet activated successfully." }, { headers: NO_CACHE_HEADERS });
        }

        if (action === "CREATE_WALLET") {
            const { driverProfileId } = body;
            if (!driverProfileId) {
                return NextResponse.json({ error: "driverProfileId is required." }, { status: 400, headers: NO_CACHE_HEADERS });
            }
            const wallet = await ensureDriverWallet(driverProfileId);
            return NextResponse.json({ success: true, wallet }, { headers: NO_CACHE_HEADERS });
        }

        return NextResponse.json({ error: "Unknown action" }, { status: 400, headers: NO_CACHE_HEADERS });
    } catch (error: any) {
        if (error instanceof WalletAdjustmentError || error?.name === "WalletAdjustmentError") {
            return NextResponse.json(
                { error: error.message },
                { status: error.statusCode || 400, headers: NO_CACHE_HEADERS }
            );
        }
        console.error("Admin wallets POST error:", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500, headers: NO_CACHE_HEADERS });
    }
}
