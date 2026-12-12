import { prisma } from "@/lib/db";

let rideSchemaEnsured = false;

/**
 * Ensures newly added columns on the "Ride" table exist on PostgreSQL before
 * Prisma queries all model columns. Cached per warm server instance.
 * Safe no-op in mocked Vitest environments without $executeRawUnsafe.
 */
export async function ensureRideSchema(): Promise<void> {
    if (rideSchemaEnsured) return;

    const executeRaw = (prisma as any)?.$executeRawUnsafe;
    if (typeof executeRaw !== "function") {
        rideSchemaEnsured = true;
        return;
    }

    try {
        await executeRaw.call(
            prisma,
            `
            DO $$
            BEGIN
                ALTER TABLE "Ride"
                    ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT FALSE,
                    ADD COLUMN IF NOT EXISTS "isScheduled" BOOLEAN NOT NULL DEFAULT FALSE,
                    ADD COLUMN IF NOT EXISTS "scheduledFor" TIMESTAMP(3),
                    ADD COLUMN IF NOT EXISTS "scheduledStatus" TEXT DEFAULT 'CONFIRMED',
                    ADD COLUMN IF NOT EXISTS "bookingReference" TEXT,
                    ADD COLUMN IF NOT EXISTS "notes" TEXT,
                    ADD COLUMN IF NOT EXISTS "promoCode" TEXT,
                    ADD COLUMN IF NOT EXISTS "discountAmount" DOUBLE PRECISION DEFAULT 0,
                    ADD COLUMN IF NOT EXISTS "originalFare" DOUBLE PRECISION,
                    ADD COLUMN IF NOT EXISTS "shareToken" TEXT,
                    ADD COLUMN IF NOT EXISTS "shareExpiresAt" TIMESTAMP(3),
                    ADD COLUMN IF NOT EXISTS "isSharingActive" BOOLEAN NOT NULL DEFAULT TRUE,
                    ADD COLUMN IF NOT EXISTS "depositDeducted" BOOLEAN NOT NULL DEFAULT FALSE,
                    ADD COLUMN IF NOT EXISTS "depositAmount" DOUBLE PRECISION,
                    ADD COLUMN IF NOT EXISTS "acPreference" TEXT DEFAULT 'AC_ON',
                    ADD COLUMN IF NOT EXISTS "atmospherePreference" TEXT DEFAULT 'NORMAL',
                    ADD COLUMN IF NOT EXISTS "luggageAssistance" BOOLEAN NOT NULL DEFAULT FALSE,
                    ADD COLUMN IF NOT EXISTS "cancelledAfterStart" BOOLEAN NOT NULL DEFAULT FALSE,
                    ADD COLUMN IF NOT EXISTS "cancellationFare" DOUBLE PRECISION,
                    ADD COLUMN IF NOT EXISTS "actualDistanceTravelled" DOUBLE PRECISION,
                    ADD COLUMN IF NOT EXISTS "paymentConfirmedAt" TIMESTAMP(3),
                    ADD COLUMN IF NOT EXISTS "paymentAwaitingPassenger" BOOLEAN NOT NULL DEFAULT FALSE,
                    ADD COLUMN IF NOT EXISTS "cancelledBy" TEXT,
                    ADD COLUMN IF NOT EXISTS "cancellationReason" TEXT,
                    ADD COLUMN IF NOT EXISTS "driverCancellationRemark" TEXT,
                    ADD COLUMN IF NOT EXISTS "remarkSubmittedAt" TIMESTAMP(3),
                    ADD COLUMN IF NOT EXISTS "cancelledAt" TIMESTAMP(3),
                    ADD COLUMN IF NOT EXISTS "walletRefundedAt" TIMESTAMP(3),
                    ADD COLUMN IF NOT EXISTS "walletRefundAmount" DOUBLE PRECISION;
            EXCEPTION WHEN others THEN
                -- Preserve availability even if DDL privileges are restricted
                NULL;
            END $$;
            `
        );
        rideSchemaEnsured = true;
    } catch {
        // Do not block API requests in restricted or offline test environments
        rideSchemaEnsured = true;
    }
}
