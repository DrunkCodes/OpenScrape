/**
 * Free-tier paywall gate.
 *
 * Apify injects the paying-user signals into every platform run:
 * - `APIFY_USER_IS_PAYING`    — "true" / "false" (string)
 * - `APIFY_USER_PRICING_TIER` — FREE | BRONZE | SILVER | GOLD | PLATINUM | DIAMOND
 *
 * Rules (parsed defensively — never trust the exact shape):
 * - Paying when `APIFY_USER_IS_PAYING` is true-ish ("true" / "1" / "yes", case-insensitive).
 * - If that var is absent, fall back to the tier: any tier except FREE counts as paying.
 * - If both signals are absent, assume a local-dev / non-platform run and do not gate.
 *
 * Owner-only env vars (Apify Console → Actor → Source → Environment variables):
 * - `FREE_TIER_MODE`                  — "block" (default) | "limit"
 * - `FREE_TIER_MAX_ITEMS`             — free-sample cap on total tweets per run (limit mode)
 * - `FREE_TIER_MAX_USERS_PER_ACCOUNT` — free-sample cap on tweets per query (limit mode)
 */

import type { NormalizedInput, PaywallInfo } from '../types.js';

/** Default free-sample cap on total tweets per run (limit mode only). */
export const DEFAULT_FREE_TIER_MAX_ITEMS = 10;

/** Default free-sample cap on tweets per query (limit mode only). */
export const DEFAULT_FREE_TIER_MAX_USERS_PER_ACCOUNT = 3;

/** Warning shown to free-tier users in logs and as the run status message. */
export const UPGRADE_MESSAGE =
    'Free Apify plan detected — this Actor is paid-only. ' +
    'Upgrade to a paid Apify plan (https://apify.com/pricing) to access the data.';

const TRUEISH = new Set(['true', '1', 'yes']);

function hasValue(raw: string | undefined): boolean {
    return typeof raw === 'string' && raw.trim() !== '';
}

/** True for "true" / "1" / "yes" (case-insensitive, whitespace-tolerant). */
export function isTruthyFlag(raw: string | undefined): boolean {
    return TRUEISH.has((raw ?? '').trim().toLowerCase());
}

/** Defensive positive-integer env cap; invalid / < 1 falls back to the default. */
function clampCap(raw: string | undefined, fallback: number): number {
    const n = Number((raw ?? '').trim());
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.floor(n);
}

function ungated(): PaywallInfo {
    return {
        detected: false,
        isPaying: true,
        pricingTier: null,
        mode: 'none',
        blocked: false,
        maxItems: null,
        maxNewPerQuery: null,
        message: null,
    };
}

/**
 * Evaluate the paywall from the environment (defaults to `process.env`).
 * Never throws — an unreadable signal degrades to "not detected" (ungated).
 */
export function evaluatePaywall(env: NodeJS.ProcessEnv = process.env): PaywallInfo {
    let isPayingRaw: string | undefined;
    let tierRaw: string | undefined;
    try {
        isPayingRaw = env.APIFY_USER_IS_PAYING;
        tierRaw = env.APIFY_USER_PRICING_TIER;
    } catch {
        return ungated();
    }

    const hasIsPaying = hasValue(isPayingRaw);
    const hasTier = hasValue(tierRaw);

    // Local dev / non-platform run: no platform pay-status signals → do not gate.
    if (!hasIsPaying && !hasTier) return ungated();

    const pricingTier = hasTier ? (tierRaw as string).trim().toUpperCase() : null;

    // APIFY_USER_IS_PAYING wins when present; otherwise fall back to the tier
    // (any tier except FREE counts as paying).
    const isPaying = hasIsPaying ? isTruthyFlag(isPayingRaw) : pricingTier !== 'FREE';

    if (isPaying) {
        return {
            detected: true,
            isPaying: true,
            pricingTier,
            mode: 'none',
            blocked: false,
            maxItems: null,
            maxNewPerQuery: null,
            message: null,
        };
    }

    const mode =
        (env.FREE_TIER_MODE ?? '').trim().toLowerCase() === 'limit' ? 'limit' : 'block';

    if (mode === 'block') {
        return {
            detected: true,
            isPaying: false,
            pricingTier,
            mode,
            blocked: true,
            maxItems: null,
            maxNewPerQuery: null,
            message: UPGRADE_MESSAGE,
        };
    }

    const maxItems = clampCap(env.FREE_TIER_MAX_ITEMS, DEFAULT_FREE_TIER_MAX_ITEMS);
    const maxNewPerQuery = clampCap(
        env.FREE_TIER_MAX_USERS_PER_ACCOUNT,
        DEFAULT_FREE_TIER_MAX_USERS_PER_ACCOUNT,
    );

    return {
        detected: true,
        isPaying: false,
        pricingTier,
        mode,
        blocked: false,
        maxItems,
        maxNewPerQuery,
        message:
            `Free Apify plan detected — results are capped to a free sample ` +
            `(${maxItems} tweet(s) per run, ${maxNewPerQuery} per query). ` +
            `Upgrade to a paid Apify plan (https://apify.com/pricing) for full output.`,
    };
}

/**
 * Apply free-sample caps to the normalized input (limit mode only).
 * 0 means "unlimited" for both input caps, so it is always overridden by the
 * (>= 1) free-sample cap. Returns the caps applied, for logging.
 */
export function applyFreeTierLimits(input: NormalizedInput, paywall: PaywallInfo): string[] {
    if (paywall.mode !== 'limit') return [];
    const applied: string[] = [];
    if (paywall.maxItems !== null && (input.maxItems === 0 || input.maxItems > paywall.maxItems)) {
        input.maxItems = paywall.maxItems;
        applied.push(`maxItems=${paywall.maxItems}`);
    }
    if (
        paywall.maxNewPerQuery !== null &&
        (input.maxNewPerQuery === 0 || input.maxNewPerQuery > paywall.maxNewPerQuery)
    ) {
        input.maxNewPerQuery = paywall.maxNewPerQuery;
        applied.push(`maxNewPerQuery=${paywall.maxNewPerQuery}`);
    }
    return applied;
}
