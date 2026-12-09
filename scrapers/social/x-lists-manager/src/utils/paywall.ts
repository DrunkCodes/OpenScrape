/**
 * Free-plan paywall for X Lists Manager.
 *
 * Apify injects the run owner's pay status into every platform run:
 *  - APIFY_USER_IS_PAYING   ("true" / "false" — parsed truthy: true/1/yes, case-insensitive)
 *  - APIFY_USER_PRICING_TIER (FREE | BRONZE | SILVER | GOLD | PLATINUM | DIAMOND)
 *
 * Policy (transparent by design — never looks like a bug):
 *  - Paying user → full output, no restrictions.
 *  - Free user + FREE_TIER_MODE=block (default) → no data at all; the run finishes
 *    gracefully right after input validation with a clear upgrade message.
 *  - Free user + FREE_TIER_MODE=limit → capped to a small sample
 *    (FREE_TIER_MAX_ITEMS total rows, FREE_TIER_MAX_USERS_PER_ACCOUNT per-list
 *    member/follower rows), clearly flagged in logs and the run summary.
 *  - Neither env var present → local-dev / non-platform run → NOT gated.
 */

/** Effective behavior for free (non-paying) users. */
export type FreeTierMode = 'block' | 'limit';

/** Owner-tunable defaults for FREE_TIER_MODE=limit (override via env). */
export const DEFAULT_FREE_TIER_MAX_ITEMS = 20;
export const DEFAULT_FREE_TIER_MAX_USERS_PER_ACCOUNT = 10;

/** Shown to free users when they are blocked (log warning + exit status message). */
export const UPGRADE_MESSAGE =
    'This Actor is paid-only: accounts on the Apify Free plan cannot access the data. ' +
    'Upgrade to a paid Apify plan to use it.';

/** Gate decision for this run — surfaced in the OUTPUT summary as `paywall`. */
export interface PaywallStatus {
    /** True when Apify injected at least one pay-status env var (platform run). */
    detected: boolean;
    /** True when the owner is on a paid plan — or on a local/non-platform run. */
    isPaying: boolean;
    /** Raw pricing tier from APIFY_USER_PRICING_TIER (uppercased), or null. */
    pricingTier: string | null;
    /** Effective FREE_TIER_MODE ('block' is the default). */
    mode: FreeTierMode;
    /** True when this run must produce no results (free user + block mode). */
    blocked: boolean;
    /** True when this run is capped to a small sample (free user + limit mode). */
    limited: boolean;
    /** Total-row cap in limit mode (FREE_TIER_MAX_ITEMS). */
    maxItems: number;
    /** Per-list member/follower row cap in limit mode (FREE_TIER_MAX_USERS_PER_ACCOUNT). */
    maxUsersPerAccount: number;
}

const TRUTHY_VALUES = new Set(['true', '1', 'yes']);

function isTruthy(value: string | undefined): boolean {
    return typeof value === 'string' && TRUTHY_VALUES.has(value.trim().toLowerCase());
}

function isPresent(value: string | undefined): value is string {
    return typeof value === 'string' && value.trim() !== '';
}

function positiveInt(value: string | undefined): number | null {
    if (!isPresent(value)) return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/**
 * Resolve the gate from env vars (defensive parsing throughout).
 * Only gates when the platform pay-status vars are actually present.
 */
export function resolvePaywall(env: NodeJS.ProcessEnv = process.env): PaywallStatus {
    const payingRaw = env.APIFY_USER_IS_PAYING;
    const tierRaw = env.APIFY_USER_PRICING_TIER;

    const detected = isPresent(payingRaw) || isPresent(tierRaw);

    // IS_PAYING wins when present; otherwise fall back to the tier.
    let isPaying = true;
    if (isPresent(payingRaw)) {
        isPaying = isTruthy(payingRaw);
    } else if (isPresent(tierRaw)) {
        isPaying = tierRaw.trim().toUpperCase() !== 'FREE';
    }

    const mode: FreeTierMode = env.FREE_TIER_MODE?.trim().toLowerCase() === 'limit' ? 'limit' : 'block';
    const gated = detected && !isPaying;

    return {
        detected,
        isPaying,
        pricingTier: isPresent(tierRaw) ? tierRaw.trim().toUpperCase() : null,
        mode,
        blocked: gated && mode === 'block',
        limited: gated && mode === 'limit',
        maxItems: positiveInt(env.FREE_TIER_MAX_ITEMS) ?? DEFAULT_FREE_TIER_MAX_ITEMS,
        maxUsersPerAccount:
            positiveInt(env.FREE_TIER_MAX_USERS_PER_ACCOUNT) ?? DEFAULT_FREE_TIER_MAX_USERS_PER_ACCOUNT,
    };
}

/** Thrown in limit mode when the free-sample item cap stops collection cleanly. */
export class FreeTierLimitReachedError extends Error {
    constructor(message = 'Free-tier sample cap reached') {
        super(message);
        this.name = 'FreeTierLimitReachedError';
    }
}
