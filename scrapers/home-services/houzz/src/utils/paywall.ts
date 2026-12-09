/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. We read them to *limit* non-paying users rather than
 * block them — the pattern Apify recommends, so the free → paid funnel stays
 * open while the paid version is worth paying for.
 *
 * Non-paying users get a small sample per run; paying users get the full,
 * uncapped output. Limits are owner-configurable through environment variables
 * so they can be tuned from the Console without a code change.
 *
 * @see https://docs.apify.com/actors/publishing/monetize#handle-free-users
 * @see https://docs.apify.com/actors/development/programming-interface/environment-variables#apify-platform-variables
 */

/** All Apify pricing tiers, lowest → highest. `FREE` is the non-paying tier. */
export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

/** How a non-paying user is handled. */
export type FreeTierMode = 'limit' | 'block';

/** Default results cap for a free run — override with FREE_TIER_MAX_ITEMS. */
export const DEFAULT_FREE_TIER_MAX_ITEMS = 2;

export interface Paywall {
    /** False when the platform env vars are absent (local dev / non-platform). */
    detected: boolean;
    /** True when the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: PricingTier | null;
    /** Results cap for a free run. */
    maxItems: number;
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

function resolveFreeTierMaxItems(): number {
    const parsed = Number.parseInt(process.env.FREE_TIER_MAX_ITEMS ?? '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_FREE_TIER_MAX_ITEMS;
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
    const maxItems = resolveFreeTierMaxItems();
    const mode = resolveFreeTierMode();

    // Both signals absent ⇒ not a platform run (local dev) → don't gate.
    if (isPayingEnv === null && tier === null) {
        return { detected: false, isPaying: false, pricingTier: null, maxItems, mode };
    }

    // Prefer the explicit flag; fall back to the tier (FREE ⇒ not paying).
    const isPaying = isPayingEnv !== null ? isPayingEnv : tier !== null && tier !== 'FREE';

    return { detected: true, isPaying, pricingTier: tier, maxItems, mode };
}

export interface AppliedPaywall {
    /** True when free-tier caps were applied to this run. */
    limited: boolean;
    /** True when the run was short-circuited with no results (block mode). */
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    /** Configured free-tier cap (null when no cap is in force). */
    freeTierMaxItems: number | null;
    /** The global cap actually in effect after the paywall. */
    effectiveMaxItems: number;
}

/**
 * Apply free-tier gating to a run's max-items limit.
 *
 * - Local dev or a paying user → unchanged, no caps.
 * - Non-paying user, `limit` mode → clamp `maxItems` to the free sample.
 * - Non-paying user, `block` mode → `blocked = true`; caller stops the run.
 */
export function applyFreeTier(maxItems: number): AppliedPaywall {
    const pw = getPaywall();

    if (!pw.detected || pw.isPaying) {
        return {
            limited: false,
            blocked: false,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            detected: pw.detected,
            freeTierMaxItems: null,
            effectiveMaxItems: maxItems,
        };
    }

    if (pw.mode === 'block') {
        return {
            limited: false,
            blocked: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            detected: true,
            freeTierMaxItems: pw.maxItems,
            effectiveMaxItems: 0,
        };
    }

    const effectiveMaxItems = Math.min(maxItems, pw.maxItems);
    return {
        limited: effectiveMaxItems < maxItems,
        blocked: false,
        isPaying: false,
        pricingTier: pw.pricingTier,
        detected: true,
        freeTierMaxItems: pw.maxItems,
        effectiveMaxItems,
    };
}
