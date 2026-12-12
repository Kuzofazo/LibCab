export type AllowedPaymentMethod = "MOMO" | "CASH";
export type AllowedPreferredPaymentMethod = "MOBILE_MONEY" | "CASH";

const DISALLOWED_PAYMENT_PATTERNS = [
    "ORANGE",
    "CARD",
    "STRIPE",
    "VISA",
    "MASTERCARD",
    "DEBIT",
    "CREDIT",
];

/**
 * Returns true if a payment method string explicitly references a removed method
 * (Orange Money or Debit/Credit Card / Stripe).
 */
export function isDisallowedPaymentMethod(raw?: string | null): boolean {
    if (!raw || typeof raw !== "string") return false;
    const upper = raw.trim().toUpperCase();
    return DISALLOWED_PAYMENT_PATTERNS.some((p) => upper === p || upper.includes(p));
}

/**
 * Normalizes supported ride/booking payment methods strictly to MOMO or CASH.
 */
export function normalizePaymentMethod(raw?: string | null): AllowedPaymentMethod {
    if (!raw || typeof raw !== "string") return "MOMO";
    const upper = raw.trim().toUpperCase();
    if (upper === "CASH") return "CASH";
    return "MOMO";
}

/**
 * Normalizes user preferredPaymentMethod values strictly to MOBILE_MONEY or CASH.
 */
export function normalizePreferredPaymentMethod(raw?: string | null): AllowedPreferredPaymentMethod {
    if (!raw || typeof raw !== "string") return "MOBILE_MONEY";
    return raw.trim().toUpperCase() === "CASH" ? "CASH" : "MOBILE_MONEY";
}

/**
 * Formats any stored or live payment method for clean UI display without legacy Card/Orange labels.
 */
export function formatPaymentMethodLabel(raw?: string | null): string {
    if (raw && raw.trim().toUpperCase() === "CASH") return "Cash";
    return "Mobile Money (MTN MoMo)";
}
