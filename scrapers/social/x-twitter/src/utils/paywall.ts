/**
 * Free-tier paywall gating for the Apify platform.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. We read them at the start of the run and branch:
 *
 * - Paying users → full, uncapped output (no changes).
 * - Free (non-paying) users → blocked by default: no results, graceful exit
 *   with a clear "upgrade to a paid Apify plan" message. Optionally limited
 *   to a small free sample instead (`FREE_TIER_MODE=limit`).
 * - Neither signal present → local dev / non-platform run → not gated.
 *
 * Behavior is owner-configurable via environment variables so it can be
 * tuned from the Apify Console without a code change.
 *
 * @see https://docs.apify.com/actors/publishing/monetize
 * @see https://docs.apify.com/actors/development/programming-interface/environment-variables
 */

/** All Apify pricing tiers, lowest → highest. `FREE` is the non-paying tier. */
export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

/** How a non-paying user is handled. `block` = no results; `limit` = free sample. */
export type FreeTierMode = 'block' | 'limit';

/** Result caps enforced for free users in `limit` mode. */
export interface FreeTierLimits {
    /** Global results cap for a free run. */
    maxItems: number;
    /** Per-account cap for a free run (profiles/timelines/network per source). */
    maxUsersPerAccount: number;
}

/** Sensible free-sample defaults — override with env vars in the Console. */
export const DEFAULT_FREE_TIER_LIMITS: FreeTierLimits = {
    maxItems: 5,
    maxUsersPerAccount: 5,
};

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
    const maxUsers = Number.parseInt(process.env.FREE_TIER_MAX_USERS_PER_ACCOUNT ?? '', 10);
    return {
        maxItems: Number.isFinite(maxItems) && maxItems > 0 ? maxItems : DEFAULT_FREE_TIER_LIMITS.maxItems,
        maxUsersPerAccount:
            Number.isFinite(maxUsers) && maxUsers > 0 ? maxUsers : DEFAULT_FREE_TIER_LIMITS.maxUsersPerAccount,
    };
}

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    return raw === 'limit' ? 'limit' : 'block';
}

/** Paywall decision for this run, exposed in the KV OUTPUT for transparency. */
export interface PaywallInfo {
    /** False when the platform env vars are absent (local dev / non-platform). */
    detected: boolean;
    /** True when the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: PricingTier | null;
    /** Owner-configured handling of free users. */
    mode: FreeTierMode;
    /** True when the run was short-circuited with no results (free + block). */
    blocked: boolean;
    /** True when free-tier caps were applied to this run (free + limit). */
    limited: boolean;
    /** Caps in force for free users (null when not gated). */
    freeTierMaxItems: number | null;
    freeTierMaxUsersPerAccount: number | null;
}

interface DetectedPaywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    limits: FreeTierLimits;
    mode: FreeTierMode;
}

/**
 * Inspect the Apify platform env vars to decide this run's pay status.
 * When both signals are absent (local dev / `apify run`), nothing is gated.
 */
function getPaywall(): DetectedPaywall {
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

/**
 * Evaluate the paywall gate for this run. Call once, right after input
 * validation and before any scraping or per-result charging.
 *
 * - Local dev or a paying user → unchanged, no caps.
 * - Free user, `block` mode → `blocked = true`; caller should stop the run.
 * - Free user, `limit` mode → `limited = true` with the caps to apply.
 */
export function evaluatePaywall(): PaywallInfo {
    const pw = getPaywall();

    // Local dev or paying user → full output, no caps, no block.
    if (!pw.detected || pw.isPaying) {
        return {
            detected: pw.detected,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            mode: pw.mode,
            blocked: false,
            limited: false,
            freeTierMaxItems: null,
            freeTierMaxUsersPerAccount: null,
        };
    }

    // Free user + block mode → no results.
    if (pw.mode === 'block') {
        return {
            detected: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            mode: 'block',
            blocked: true,
            limited: false,
            freeTierMaxItems: null,
            freeTierMaxUsersPerAccount: null,
        };
    }

    // Free user + limit mode → cap to the free sample.
    return {
        detected: true,
        isPaying: false,
        pricingTier: pw.pricingTier,
        mode: 'limit',
        blocked: false,
        limited: true,
        freeTierMaxItems: pw.limits.maxItems,
        freeTierMaxUsersPerAccount: pw.limits.maxUsersPerAccount,
    };
}

