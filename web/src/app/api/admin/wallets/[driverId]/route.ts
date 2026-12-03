/**
 * GET /api/admin/wallets/[driverId]
 * Returns full transaction history and wallet details for a specific driver
 */

import { NextResponse } from "next/server";
import { verifyJWT } from "@/lib/auth";
import { ensureDriverWallet, getDriverWallet } from "@/lib/walletService";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
};

export async function GET(req: Request, { params }: { params: Promise<{ driverId: string }> }) {
    try {
        const payload = await verifyJWT(req);
        if (!payload || !["ADMIN", "SUPER_ADMIN"].includes(payload.role)) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_CACHE_HEADERS });
        }

        const { driverId } = await params;
        if (!driverId) {
            return NextResponse.json({ error: "driverId is required" }, { status: 400, headers: NO_CACHE_HEADERS });
        }

        let { wallet, transactions } = await getDriverWallet(driverId);

        if (!wallet) {
            await ensureDriverWallet(driverId);
            const reloaded = await getDriverWallet(driverId);
            wallet = reloaded.wallet;
            transactions = reloaded.transactions;
        }

        if (!wallet) {
            return NextResponse.json({ error: "Wallet not found" }, { status: 404, headers: NO_CACHE_HEADERS });
        }

        return NextResponse.json({
            ...wallet,
            transactions,
        }, { headers: NO_CACHE_HEADERS });
    } catch (error) {
        console.error("Admin wallet details GET error:", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500, headers: NO_CACHE_HEADERS });
    }
}
