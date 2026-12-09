/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. Free (non-paying) users are capped to a small sample of
 * results per run; paying users get the full, uncapped output. When the
 * platform variables are absent — local dev / CLI testing — nothing is gated.
 *
 * Limits are owner-configurable via Console env vars:
 *   FREE_TIER_MODE       = "limit" (default) | "block"
 *   FREE_TIER_MAX_ITEMS  = 2 (default)
 */

export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

/** How a non-paying user is handled. */
export type FreeTierMode = 'limit' | 'block';

/** Default free-sample cap — override with FREE_TIER_MAX_ITEMS. */
export const FREE_TIER_MAX_ITEMS = 2;
export const DEFAULT_FREE_TIER_MODE: FreeTierMode = 'limit';

export interface Paywall {
    /** False when the platform env vars are absent (local dev / non-platform). */
    detected: boolean;
    /** True when the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: PricingTier | null;
    /** How free users are handled: cap results or block entirely. */
    mode: FreeTierMode;
    /** Cap that applies to free users. */
    freeTierMaxItems: number;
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
    return Number.isFinite(parsed) && parsed > 0 ? parsed : FREE_TIER_MAX_ITEMS;
}

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    return raw === 'block' ? 'block' : 'limit';
}

/**
 * Inspect the Apify platform env vars to decide this run's pay status.
 * When both signals are absent (local dev), nothing is gated.
 */
export function getPaywall(): Paywall {
    const isPayingEnv = envBool('APIFY_USER_IS_PAYING');
    const tier = resolvePricingTier();

    // Both signals absent ⇒ not a platform run (local dev) → don't gate.
    if (isPayingEnv === null && tier === null) {
        return {
            detected: false,
            isPaying: false,
            pricingTier: null,
            mode: resolveFreeTierMode(),
            freeTierMaxItems: resolveFreeTierMaxItems(),
        };
    }

    // Prefer the explicit flag; fall back to the tier (FREE ⇒ not paying).
    const isPaying = isPayingEnv !== null ? isPayingEnv : tier !== null && tier !== 'FREE';

    return {
        detected: true,
        isPaying,
        pricingTier: tier,
        mode: resolveFreeTierMode(),
        freeTierMaxItems: resolveFreeTierMaxItems(),
    };
}

export interface AppliedPaywall {
    limited: boolean;
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    freeTierMaxItems: number | null;
    /** The global cap actually in effect after the paywall. */
    effectiveMaxItems: number;
}

/**
 * Apply free-tier gating to a run's item cap.
 * - Local dev or a paying user → unchanged, no caps.
 * - Free user, `limit` mode → clamp the cap to the free-tier sample.
 * - Free user, `block` mode → `blocked = true`; caller should stop the run.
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
            freeTierMaxItems: pw.freeTierMaxItems,
            effectiveMaxItems: 0,
        };
    }

    const requested = maxItems > 0 ? maxItems : Number.POSITIVE_INFINITY;
    const effectiveMaxItems = Math.min(requested, pw.freeTierMaxItems);
    return {
        limited: effectiveMaxItems < requested,
        blocked: false,
        isPaying: false,
        pricingTier: pw.pricingTier,
        detected: true,
        freeTierMaxItems: pw.freeTierMaxItems,
        effectiveMaxItems,
    };
}
