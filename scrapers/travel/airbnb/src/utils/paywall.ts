/**
 * Free-tier gating for the Apify Store.
 *
 * Apify injects `APIFY_USER_IS_PAYING` (and `APIFY_USER_PRICING_TIER`) into
 * every platform run. We read them to keep the free → paid funnel open:
 * non-paying users receive a tiny sample plus a clear upgrade message, and
 * paying users get the full, uncapped output.
 *
 * When *both* signals are absent the run is treated as local dev / non-platform
 * and nothing is gated.
 *
 * @see https://docs.apify.com/actors/publishing/monetize
 */

import type { FreeTierMode, OutputCaps, PricingTier } from '../types.js';

/** All Apify pricing tiers, lowest → highest. */
export const PRICING_TIERS: readonly PricingTier[] = [
    'FREE',
    'BRONZE',
    'SILVER',
    'GOLD',
    'PLATINUM',
    'DIAMOND',
];

/** Result caps enforced for free users. */
export interface FreeTierLimits {
    /** Global results cap for a free run. */
    maxItems: number;
    /** Per-host cap for a free run. */
    maxUsersPerAccount: number;
}

/** Sensible free-sample defaults — override with env vars in the Console. */
export const DEFAULT_FREE_TIER_LIMITS: FreeTierLimits = {
    maxItems: 2,
    maxUsersPerAccount: 2,
};

/**
 * Default treatment for non-paying users.
 *
 * `limit` gives free users a small, clearly-labelled sample plus an upgrade
 * message — the best free → paid conversion experience. Set `FREE_TIER_MODE=block`
 * in the Console to export nothing at all instead.
 */
export const DEFAULT_FREE_TIER_MODE: FreeTierMode = 'limit';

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
    const maxUsers = Number.parseInt(process.env.FREE_TIER_MAX_USERS_PER_ACCOUNT ?? '', 10);
    return {
        maxItems: Number.isFinite(maxItems) && maxItems > 0 ? maxItems : DEFAULT_FREE_TIER_LIMITS.maxItems,
        maxUsersPerAccount:
            Number.isFinite(maxUsers) && maxUsers > 0 ? maxUsers : DEFAULT_FREE_TIER_LIMITS.maxUsersPerAccount,
    };
}

function resolveFreeTierMode(): FreeTierMode {
    const raw = process.env.FREE_TIER_MODE?.trim().toLowerCase();
    return raw === 'block' ? 'block' : DEFAULT_FREE_TIER_MODE;
}

/**
 * Inspect the Apify platform env vars to decide this run's pay status.
 * When both are absent (local dev / `apify run`), nothing is gated.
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
    /** True when free-tier caps were applied to this run. */
    limited: boolean;
    /** True when the run was short-circuited with no results (block mode). */
    blocked: boolean;
    isPaying: boolean;
    pricingTier: PricingTier | null;
    detected: boolean;
    modeLabel: FreeTierMode;
    /** Configured free-tier caps (null when no cap is in force). */
    freeTierMaxItems: number | null;
    freeTierMaxUsersPerAccount: number | null;
    /** The output caps actually in effect after the paywall. */
    effectiveCaps: OutputCaps;
}

/** Treat a `0` (unlimited) cap as unbounded while clamping. */
function clamp(requested: number, ceiling: number): number {
    return Math.min(requested > 0 ? requested : Number.POSITIVE_INFINITY, ceiling);
}

/**
 * Apply free-tier gating to a run's output caps.
 *
 * - Local dev or a paying user → unchanged, no caps.
 * - Free user, `limit` mode → clamp every cap to the free-tier sample.
 *   `0` (unlimited) becomes the finite free cap.
 * - Free user, `block` mode → `blocked = true`; caller should stop the run.
 */
export function applyFreeTier(caps: OutputCaps): AppliedPaywall {
    const pw = getPaywall();

    // Local dev or paying user → no caps, no block.
    if (!pw.detected || pw.isPaying) {
        return {
            limited: false,
            blocked: false,
            isPaying: pw.isPaying,
            pricingTier: pw.pricingTier,
            detected: pw.detected,
            modeLabel: pw.mode,
            freeTierMaxItems: null,
            freeTierMaxUsersPerAccount: null,
            effectiveCaps: caps,
        };
    }

    const sample = pw.limits.maxItems;
    const perMarket = pw.limits.maxUsersPerAccount;

    // Free user + block mode → no results.
    if (pw.mode === 'block') {
        return {
            limited: false,
            blocked: true,
            isPaying: false,
            pricingTier: pw.pricingTier,
            detected: true,
            modeLabel: pw.mode,
            freeTierMaxItems: sample,
            freeTierMaxUsersPerAccount: perMarket,
            effectiveCaps: {
                maxItems: 0,
                maxListings: 0,
                maxListingsPerMarket: 0,
                maxHosts: 0,
                maxListingsFromUrls: 0,
            },
        };
    }

    // Free user + limit mode → clamp every cap to the free sample.
    const effectiveCaps: OutputCaps = {
        maxItems: clamp(caps.maxItems, sample),
        maxListings: clamp(caps.maxListings, sample),
        maxListingsPerMarket: clamp(caps.maxListingsPerMarket, perMarket),
        maxHosts: clamp(caps.maxHosts, perMarket),
        maxListingsFromUrls: clamp(caps.maxListingsFromUrls, sample),
    };

    const limited = (Object.keys(caps) as Array<keyof OutputCaps>).some(
        (key) => effectiveCaps[key] !== caps[key],
    );

    return {
        limited,
        blocked: false,
        isPaying: false,
        pricingTier: pw.pricingTier,
        detected: true,
        modeLabel: pw.mode,
        freeTierMaxItems: sample,
        freeTierMaxUsersPerAccount: perMarket,
        effectiveCaps,
    };
}
