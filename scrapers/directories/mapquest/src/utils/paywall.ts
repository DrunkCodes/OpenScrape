/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. We read them to gate non-paying users — never inventing a
 * signal of our own, and never gating local development.
 *
 * Default behaviour is `limit`: non-paying users get a small free sample
 * (`FREE_TIER_MAX_ITEMS`, `FREE_TIER_MAX_USERS_PER_ACCOUNT`) plus a clear upgrade
 * message, so the free → paid funnel stays open. Set `FREE_TIER_MODE=block` in
 * the Console to export nothing for non-paying users instead.
 *
 * Paying users always get the full, uncapped output.
 *
 * @see https://docs.apify.com/actors/publishing/monetize
 * @see https://docs.apify.com/platform/actors/development/programming-interface/environment-variables
 */

/** All Apify pricing tiers, lowest → highest. `FREE` is the non-paying tier. */
export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

/** How a non-paying user is handled. */
export type FreeTierMode = 'block' | 'limit';

/** Result caps enforced for free users. */
export interface FreeTierLimits {
    /** Global results cap for a free run. */
    maxItems: number;
    /** Results cap per search task for a free run. */
    maxPlacesPerTask: number;
}

/** Sensible free-sample defaults — override with env vars in the Console. */
export const DEFAULT_FREE_TIER_LIMITS: FreeTierLimits = {
    maxItems: 2,
    maxPlacesPerTask: 2,
};

export interface Paywall {
    /** False when the platform env vars are absent (local dev / non-platform). */
    detected: boolean;
    /** True when the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: PricingTier | null;
    /** `block` (no results) or `limit` (capped sample). */
    mode: FreeTierMode;
    /** Caps that apply to free users. */
    limits: FreeTierLimits;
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
    // Named for parity with our other Actors; here it caps results per search task.
    const maxPlacesPerTask = Number.parseInt(process.env.FREE_TIER_MAX_USERS_PER_ACCOUNT ?? '', 10);
    return {
        maxItems: Number.isFinite(maxItems) && maxItems > 0 ? maxItems : DEFAULT_FREE_TIER_LIMITS.maxItems,
        maxPlacesPerTask:
            Number.isFinite(maxPlacesPerTask) && maxPlacesPerTask > 0
                ? maxPlacesPerTask
                : DEFAULT_FREE_TIER_LIMITS.maxPlacesPerTask,
    };
}

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    // Free users get a small sample by default — we want them to see the data
    // quality and upgrade. Only an explicit `block` exports nothing for them.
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
        return { detected: false, isPaying: false, pricingTier: null, mode, limits };
    }

    // Prefer the explicit flag; fall back to the tier (FREE ⇒ not paying).
    const isPaying = isPayingEnv !== null ? isPayingEnv : tier !== null && tier !== 'FREE';

    return { detected: true, isPaying, pricingTier: tier, mode, limits };
}

export interface AppliedPaywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    mode: FreeTierMode;
    /** Free-tier caps were applied to this run. */
    limited: boolean;
    /** The run is short-circuited with no results (block mode). */
    blocked: boolean;
    /** Configured free-tier caps (null when no cap is in force). */
    freeTierMaxItems: number | null;
    freeTierMaxPlacesPerTask: number | null;
    /** The global cap actually in effect after the paywall. */
    effectiveMaxItems: number;
    /** The per-search-task cap actually in effect after the paywall. */
    effectiveMaxPlacesPerTask: number;
}

/**
 * Apply free-tier gating to a run's limits.
 *
 * - Local dev or a paying user → unchanged, no caps.
 * - Free user, `limit` mode → clamp `maxItems` / per-task cap to the free sample.
 * - Free user, `block` mode → `blocked = true`; caller must stop the run.
 */
export function applyFreeTier(maxItems: number, maxPlacesPerTask: number): AppliedPaywall {
    const pw = getPaywall();

    // Local dev or paying user → no caps, no block.
    if (!pw.detected || pw.isPaying) {
        return {
            detected: pw.detected,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            mode: pw.mode,
            limited: false,
            blocked: false,
            freeTierMaxItems: null,
            freeTierMaxPlacesPerTask: null,
            effectiveMaxItems: maxItems,
            effectiveMaxPlacesPerTask: maxPlacesPerTask,
        };
    }

    // Free user + block mode → no results.
    if (pw.mode === 'block') {
        return {
            detected: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            mode: pw.mode,
            limited: false,
            blocked: true,
            freeTierMaxItems: pw.limits.maxItems,
            freeTierMaxPlacesPerTask: pw.limits.maxPlacesPerTask,
            effectiveMaxItems: 0,
            effectiveMaxPlacesPerTask: 0,
        };
    }

    // Free user + limit mode → clamp. `0` (unlimited) is treated as Infinity.
    const requestedItems = maxItems > 0 ? maxItems : Infinity;
    const requestedPerTask = maxPlacesPerTask > 0 ? maxPlacesPerTask : Infinity;
    const effectiveMaxItems = Math.min(requestedItems, pw.limits.maxItems);
    const effectiveMaxPlacesPerTask = Math.min(requestedPerTask, pw.limits.maxPlacesPerTask);

    return {
        detected: true,
        isPaying: false,
        pricingTier: pw.pricingTier,
        mode: pw.mode,
        limited: effectiveMaxItems < requestedItems || effectiveMaxPlacesPerTask < requestedPerTask,
        blocked: false,
        freeTierMaxItems: pw.limits.maxItems,
        freeTierMaxPlacesPerTask: pw.limits.maxPlacesPerTask,
        effectiveMaxItems,
        effectiveMaxPlacesPerTask,
    };
}

/** Human-readable log line describing the gate decision for this run. */
export function describePaywall(pw: Paywall | AppliedPaywall): string {
    const tier = pw.pricingTier ? `, tier: ${pw.pricingTier}` : '';
    if (!pw.detected) return 'Local run — free-tier gating not applied.';
    if (pw.isPaying) return `Paying user — full output${tier}.`;
    if (pw.mode === 'block') {
        return (
            `This Actor is available on paid Apify plans only${tier}. ` +
            'No data was exported — upgrade your Apify plan to access the data.'
        );
    }

    const sample = 'freeTierMaxItems' in pw && pw.freeTierMaxItems ? ` ${pw.freeTierMaxItems} business(es)` : ' a small sample';
    return (
        `Free plan detected${tier} — a free sample of${sample} was exported. ` +
        'Upgrade to a paid Apify plan for the full dataset.'
    );
}
