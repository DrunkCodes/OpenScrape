/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. We read them to *limit* free users rather than block
 * them — free accounts get a small sample (default: 2 results) plus a clear
 * upgrade nudge, paying users get the full, uncapped output. Limits are
 * owner-configurable via environment variables so they can be tuned from the
 * Console without touching code.
 *
 * When the platform env vars are absent (local dev / non-platform run) nothing
 * is gated.
 *
 * Ported from the approved reference implementation (paywall.ts of the
 * X Followers & Following Scraper), adapted to this actor's caps.
 *
 * @see https://docs.apify.com/actors/publishing/monetize
 * @see https://docs.apify.com/actors/development/programming-interface/environment-variables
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
}

/** Sensible free-sample defaults — override with env vars in the Console. */
export const DEFAULT_FREE_TIER_LIMITS: FreeTierLimits = {
    maxItems: 2,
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
    /** `limit` (cap results, default) or `block` (no results). */
    mode: FreeTierMode;
}

/** Parsed booleans accept true/1/yes (case-insensitive). */
function envBool(name: string): boolean | null {
    const raw = process.env[name]?.trim().toLowerCase();
    if (raw === undefined || raw === '') return null;
    if (raw === 'true' || raw === '1' || raw === 'yes') return true;
    if (raw === 'false' || raw === '0' || raw === 'no') return false;
    return null;
}

function resolvePricingTier(): PricingTier | null {
    const raw = process.env.APIFY_USER_PRICING_TIER?.trim().toUpperCase();
    if (!raw) return null;
    return (PRICING_TIERS as readonly string[]).includes(raw) ? (raw as PricingTier) : null;
}

function resolveFreeTierLimits(): FreeTierLimits {
    const maxItems = Number.parseInt(process.env.FREE_TIER_MAX_ITEMS ?? '', 10);
    return {
        maxItems: Number.isFinite(maxItems) && maxItems > 0 ? maxItems : DEFAULT_FREE_TIER_LIMITS.maxItems,
    };
}

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    return raw === 'block' ? 'block' : 'limit';
}

/**
 * Inspect the Apify platform env vars to decide this run's pay status.
 * When the vars are absent (local dev / `apify run`), nothing is gated.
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
    /** True when the free-sample cap applies to this run. */
    limited: boolean;
    /** True when the run was short-circuited with no results (block mode). */
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    mode: FreeTierMode;
    /** Configured free-tier cap (null when no cap is in force). */
    freeTierMaxItems: number | null;
    /** The global cap actually in effect after the paywall. */
    effectiveMaxItems: number;
}

/**
 * Apply free-tier gating to a run's item cap.
 *
 * - Local dev or a paying user → unchanged, no caps.
 * - Free user, `limit` mode (default) → clamp `maxItems` to the free sample.
 * - Free user, `block` mode → `blocked = true`; caller stops the run.
 */
export function applyFreeTier(maxItems: number): AppliedPaywall {
    const pw = getPaywall();

    // Local dev or paying user → no caps, no block.
    if (!pw.detected || pw.isPaying) {
        return {
            limited: false,
            blocked: false,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            detected: pw.detected,
            mode: pw.mode,
            freeTierMaxItems: null,
            effectiveMaxItems: maxItems,
        };
    }

    // Free user + block mode → no results.
    if (pw.mode === 'block') {
        return {
            limited: false,
            blocked: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            detected: true,
            mode: pw.mode,
            freeTierMaxItems: pw.limits.maxItems,
            effectiveMaxItems: 0,
        };
    }

    // Free user + limit mode → clamp to the free sample. `0` (unlimited) becomes the finite free cap.
    const requestedItems = maxItems > 0 ? maxItems : Infinity;
    const effectiveMaxItems = Math.min(requestedItems, pw.limits.maxItems);

    return {
        limited: true,
        blocked: false,
        isPaying: false,
        pricingTier: pw.pricingTier,
        detected: true,
        mode: pw.mode,
        freeTierMaxItems: pw.limits.maxItems,
        effectiveMaxItems,
    };
}
