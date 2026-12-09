/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. Free accounts get a small sample (default: 2 results)
 * plus a clear upgrade nudge; paying users get the full, uncapped output.
 *
 * When the platform env vars are absent (local dev / non-platform run)
 * nothing is gated.
 */

export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

export type FreeTierMode = 'limit' | 'block';

export interface FreeTierLimits {
    maxItems: number;
}

export const DEFAULT_FREE_TIER_LIMITS: FreeTierLimits = {
    maxItems: 2,
};

export interface Paywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    limits: FreeTierLimits;
    mode: FreeTierMode;
}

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

export function getPaywall(): Paywall {
    const isPayingEnv = envBool('APIFY_USER_IS_PAYING');
    const tier = resolvePricingTier();
    const limits = resolveFreeTierLimits();
    const mode = resolveFreeTierMode();

    if (isPayingEnv === null && tier === null) {
        return { detected: false, isPaying: false, pricingTier: null, limits, mode };
    }

    const isPaying = isPayingEnv !== null ? isPayingEnv : tier !== null && tier !== 'FREE';

    return { detected: true, isPaying, pricingTier: tier, limits, mode };
}

export interface AppliedPaywall {
    limited: boolean;
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    mode: FreeTierMode;
    freeTierMaxItems: number | null;
    effectiveMaxItems: number;
}

export function applyFreeTier(maxItems: number): AppliedPaywall {
    const pw = getPaywall();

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
