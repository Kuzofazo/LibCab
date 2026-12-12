import { NextResponse } from "next/server";

/**
 * POST /api/payments/orange/webhook
 * Deprecated: Orange Money has been removed from the platform.
 * Only Mobile Money (MTN MoMo) and Cash are supported.
 */
export async function POST() {
    return NextResponse.json(
        {
            error: "Orange Money has been removed from the platform. Only Mobile Money (MTN MoMo) and Cash are supported.",
        },
        { status: 410 }
    );
}
