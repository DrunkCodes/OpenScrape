/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. We read them to gate non-paying (free plan) users while
 * leaving paying users and local development completely untouched.
 *
 * - `limit` (default): cap results to a small free sample of
 *   `FREE_TIER_MAX_ITEMS` (default 2), then finish gracefully with an upgrade
 *   nudge. This keeps the free → paid funnel open.
 * - `block`: export nothing and exit gracefully with an upgrade nudge.
 *
 * Limits are owner-configurable through environment variables so they can be
 * tuned from the Console without a code change.
 *
 * @see https://docs.apify.com/actors/publishing/monetize#handle-free-users
 */

/** All Apify pricing tiers, lowest → highest. `FREE` is the non-paying tier. */
export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

/** How a non-paying user is handled. */
export type FreeTierMode = 'limit' | 'block';

/** Result caps enforced for free users. */
export interface FreeTierLimits {
    /** Global results cap for a free run. */
    maxItems: number;
    /** Per-market cap for a free run. */
    maxUsersPerAccount: number;
}

/** Small free-sample defaults (2 results) — override with env vars in the Console. */
export const DEFAULT_FREE_TIER_LIMITS: FreeTierLimits = {
    maxItems: 2,
    maxUsersPerAccount: 2,
};

export interface Paywall {
    /** False when the platform env vars are absent (local dev / non-platform). */
    detected: boolean;
    /** True when the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: PricingTier | null;
    /** Caps that apply to free users. */
    limits: FreeTierLimits;
    /** `limit` (cap results) or `block` (no results). */
    mode: FreeTierMode;
}

/** Parsed booleans accept true/1/yes (case-insensitive). */
function envBool(name: string): boolean | null {
    const raw = process.env[name]?.trim().toLowerCase();
    if (raw === undefined || raw === '') return null;
    return raw === 'true' || raw === '1' || raw === 'yes';
}

function resolvePricingTier(): PricingTier | null {
    const raw = process.env.APIFY_USER_PRICING_TIER?.trim().toUpperCase();
    if (!raw) return null;
    return (PRICING_TIERS as readonly string[]).includes(raw) ? (raw as PricingTier) : null;
}

function resolveFreeTierLimits(): FreeTierLimits {
    const maxItems = Number.parseInt(process.env.FREE_TIER_MAX_ITEMS ?? '', 10);
    const maxPerMarket = Number.parseInt(process.env.FREE_TIER_MAX_USERS_PER_ACCOUNT ?? '', 10);
    return {
        maxItems: Number.isFinite(maxItems) && maxItems > 0 ? maxItems : DEFAULT_FREE_TIER_LIMITS.maxItems,
        maxUsersPerAccount:
            Number.isFinite(maxPerMarket) && maxPerMarket > 0
                ? maxPerMarket
                : DEFAULT_FREE_TIER_LIMITS.maxUsersPerAccount,
    };
}

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    return raw === 'block' ? 'block' : 'limit';
}

/**
 * Inspect the Apify platform env vars to decide this run's pay status.
 * When both signals are absent (local dev / `apify run`), nothing is gated.
 */
export function getPaywall(): Paywall {
    const isPayingEnv = envBool('APIFY_USER_IS_PAYING');
    const tier = resolvePricingTier();
    const limits = resolveFreeTierLimits();
    const mode = resolveFreeTierMode();

    // Both signals absent ⇒ not a platform run (local dev) → don't gate.
    if (isPayingEnv === null && tier === null) {
        return { detected: false, isPaying: false, pricingTier: null, limits, mode };
    }

    // Prefer the explicit flag; fall back to the tier (FREE ⇒ not paying).
    const isPaying = isPayingEnv !== null ? isPayingEnv : tier !== null && tier !== 'FREE';

    return { detected: true, isPaying, pricingTier: tier, limits, mode };
}

export interface AppliedPaywall {
    limited: boolean;
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    freeTierMaxItems: number | null;
    freeTierMaxUsersPerAccount: number | null;
    /** The global cap actually in effect after the paywall. */
    effectiveMaxItems: number;
    /** The per-market cap actually in effect after the paywall. */
    effectiveMaxPerTask: number;
}

/**
 * Apply free-tier gating to a run's limits.
 *
 * - Local dev or a paying user → unchanged, no caps.
 * - Free user, `limit` mode (default) → clamp `maxItems` / `maxPerTask` to the sample.
 * - Free user, `block` mode → `blocked = true`; caller should stop the run.
 */
export function applyFreeTier(maxItems: number, maxPerTask: number): AppliedPaywall {
    const pw = getPaywall();

    if (!pw.detected || pw.isPaying) {
        return {
            limited: false,
            blocked: false,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            detected: pw.detected,
            freeTierMaxItems: null,
            freeTierMaxUsersPerAccount: null,
            effectiveMaxItems: maxItems,
            effectiveMaxPerTask: maxPerTask,
        };
    }

    if (pw.mode === 'block') {
        return {
            limited: false,
            blocked: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            detected: true,
            freeTierMaxItems: pw.limits.maxItems,
            freeTierMaxUsersPerAccount: pw.limits.maxUsersPerAccount,
            effectiveMaxItems: 0,
            effectiveMaxPerTask: 0,
        };
    }

    // Free user + limit mode → clamp. `0` (unlimited) is treated as Infinity.
    const requestedItems = maxItems > 0 ? maxItems : Number.POSITIVE_INFINITY;
    const requestedPerTask = maxPerTask > 0 ? maxPerTask : Number.POSITIVE_INFINITY;
    const effectiveMaxItems = Math.min(requestedItems, pw.limits.maxItems);
    const effectiveMaxPerTask = Math.min(requestedPerTask, pw.limits.maxUsersPerAccount);

    return {
        limited: effectiveMaxItems < requestedItems || effectiveMaxPerTask < requestedPerTask,
        blocked: false,
        isPaying: false,
        pricingTier: pw.pricingTier,
        detected: true,
        freeTierMaxItems: pw.limits.maxItems,
        freeTierMaxUsersPerAccount: pw.limits.maxUsersPerAccount,
        effectiveMaxItems,
        effectiveMaxPerTask,
    };
}
