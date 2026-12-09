/**
 * Free-tier gating for the Apify Store — adapted from the approved
 * `paywall.ts` reference implementation.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. Free (non-paying) users are capped to a small sample of
 * results per run; paying users get the full, uncapped output. Limits are
 * owner-configurable via Console environment variables.
 *
 * @see https://docs.apify.com/actors/publishing/monetize#handle-free-users
 */

export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

export type FreeTierMode = 'limit' | 'block';

export const FREE_TIER_MAX_ITEMS = 2;
export const FREE_TIER_MAX_PLACES_PER_TASK = 2;

export interface Paywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    mode: FreeTierMode;
    maxItems: number;
    maxPlacesPerTask: number;
}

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

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    return raw === 'block' ? 'block' : 'limit';
}

function resolveFreeTierMaxItems(): number {
    const parsed = Number.parseInt(process.env.FREE_TIER_MAX_ITEMS ?? '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : FREE_TIER_MAX_ITEMS;
}

export function getPaywall(): Paywall {
    const isPayingEnv = envBool('APIFY_USER_IS_PAYING');
    const tier = resolvePricingTier();
    const mode = resolveFreeTierMode();
    const maxItems = resolveFreeTierMaxItems();
    const maxPlacesPerTask = Math.min(FREE_TIER_MAX_PLACES_PER_TASK, maxItems);

    if (isPayingEnv === null && tier === null) {
        return { detected: false, isPaying: false, pricingTier: null, mode, maxItems, maxPlacesPerTask };
    }

    const isPaying = isPayingEnv !== null ? isPayingEnv : tier !== null && tier !== 'FREE';

    return { detected: true, isPaying, pricingTier: tier, mode, maxItems, maxPlacesPerTask };
}

export interface AppliedPaywall {
    limited: boolean;
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    mode: FreeTierMode;
    freeTierMaxItems: number | null;
    freeTierMaxPlacesPerTask: number | null;
    effectiveMaxItems: number;
    effectiveMaxPlacesPerTask: number;
}

export function applyFreeTier(maxItems: number, placesPerTask = maxItems): AppliedPaywall {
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
            freeTierMaxPlacesPerTask: null,
            effectiveMaxItems: maxItems,
            effectiveMaxPlacesPerTask: placesPerTask,
        };
    }

    if (pw.mode === 'block') {
        return {
            limited: false,
            blocked: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            detected: true,
            mode: 'block',
            freeTierMaxItems: pw.maxItems,
            freeTierMaxPlacesPerTask: pw.maxPlacesPerTask,
            effectiveMaxItems: 0,
            effectiveMaxPlacesPerTask: 0,
        };
    }

    const effectiveMaxItems = Math.min(maxItems, pw.maxItems);
    const effectiveMaxPlacesPerTask = Math.min(placesPerTask, pw.maxPlacesPerTask);
    const limited = effectiveMaxItems < maxItems || effectiveMaxPlacesPerTask < placesPerTask;

    return {
        limited,
        blocked: false,
        isPaying: false,
        pricingTier: pw.pricingTier,
        detected: true,
        mode: 'limit',
        freeTierMaxItems: pw.maxItems,
        freeTierMaxPlacesPerTask: pw.maxPlacesPerTask,
        effectiveMaxItems,
        effectiveMaxPlacesPerTask,
    };
}

export function describePaywall(paywall: AppliedPaywall): string {
    if (!paywall.detected) return 'Local dev — paywall gating disabled.';
    if (paywall.isPaying) {
        return `Paying user (${paywall.pricingTier ?? 'ACTIVE'}) — full output.`;
    }
    if (paywall.blocked) {
        return 'Free tier (block mode) — Upgrade your Apify plan to access live Apple Maps data.';
    }
    return `Free plan detected — export capped at ${paywall.effectiveMaxItems} business(es). Upgrade your Apify plan for unlimited results.`;
}
