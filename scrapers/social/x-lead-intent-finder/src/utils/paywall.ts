/**
 * Free-tier paywall gate.
 *
 * The Apify platform injects `APIFY_USER_IS_PAYING` ("true"/"false") and
 * `APIFY_USER_PRICING_TIER` (FREE, BRONZE, SILVER, GOLD, PLATINUM, DIAMOND)
 * into every platform run. Free (non-paying) users are blocked by default;
 * owners can switch to a limited free sample via owner-only env vars.
 *
 * Owner-only configuration (set in Apify Console → Actor → Environment variables):
 * - FREE_TIER_MODE: "block" (default) | "limit"
 * - FREE_TIER_MAX_ITEMS: max leads emitted in "limit" mode (default 10)
 * - FREE_TIER_MAX_USERS_PER_ACCOUNT: max accounts scanned per handle-based
 *   source in "limit" mode (default 3)
 */

export const PAYWALL_ENV = {
    isPaying: 'APIFY_USER_IS_PAYING',
    pricingTier: 'APIFY_USER_PRICING_TIER',
    mode: 'FREE_TIER_MODE',
    maxItems: 'FREE_TIER_MAX_ITEMS',
    maxUsersPerAccount: 'FREE_TIER_MAX_USERS_PER_ACCOUNT',
} as const;

export const DEFAULT_FREE_TIER_MAX_ITEMS = 10;
export const DEFAULT_FREE_TIER_MAX_USERS_PER_ACCOUNT = 3;

export const UPGRADE_MESSAGE =
    'This Actor is paid-only. Free Apify plan accounts are blocked — upgrade to a paid Apify plan to access the data.';

export type FreeTierMode = 'block' | 'limit';

export interface PaywallInfo {
    /** True when at least one platform pay-status env var was present (i.e. a platform run). */
    detected: boolean;
    /** True when the run's owner is on a paid plan (or the run is local / non-platform). */
    isPaying: boolean;
    /** Raw pricing tier as injected by the platform, or null when absent. */
    pricingTier: string | null;
    /** True when this run was blocked because the user is on the free plan. */
    blocked: boolean;
    /** Effective free-tier mode for this run. */
    mode: FreeTierMode;
}

function parseIsPaying(raw: string | undefined): boolean | null {
    const value = raw?.trim().toLowerCase();
    if (!value) return null; // absent — fall back to the tier
    return value === 'true' || value === '1' || value === 'yes';
}

function parseMode(raw: string | undefined): FreeTierMode {
    const value = raw?.trim().toLowerCase();
    return value === 'limit' ? 'limit' : 'block';
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
    const value = Number.parseInt(raw?.trim() ?? '', 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

function emptyPaywall(mode: FreeTierMode): PaywallInfo {
    // Local-dev / non-platform run: both signals absent — do not gate.
    return { detected: false, isPaying: true, pricingTier: null, blocked: false, mode };
}

/**
 * Resolve the paywall decision for this run from injected platform env vars.
 * Never throws — any unexpected value degrades to the safe default (block free).
 */
export function resolvePaywall(env: NodeJS.ProcessEnv = process.env): PaywallInfo {
    const mode = parseMode(env[PAYWALL_ENV.mode]);
    const isPayingFlag = parseIsPaying(env[PAYWALL_ENV.isPaying]);
    const rawTier = env[PAYWALL_ENV.pricingTier]?.trim();
    const pricingTier = rawTier ? rawTier.toUpperCase() : null;

    if (isPayingFlag === null && !pricingTier) {
        return emptyPaywall(mode);
    }

    // Paying when the flag says so; otherwise (flag absent) any tier except FREE counts.
    const isPaying = isPayingFlag ?? pricingTier !== 'FREE';
    const blocked = !isPaying && mode === 'block';

    return { detected: true, isPaying, pricingTier, blocked, mode };
}

/** Caps applied to a run's input when a free user runs in "limit" mode. Mutates the given input. */
export function applyFreeTierLimits(
    input: {
        maxLeads?: number;
        mentionHandles?: string[];
        targetTweetsOrAccounts?: string[];
        listIds?: string[];
        communityIds?: string[];
        timelineHandles?: string[];
    },
    env: NodeJS.ProcessEnv = process.env,
): void {
    const maxItems = parsePositiveInt(env[PAYWALL_ENV.maxItems], DEFAULT_FREE_TIER_MAX_ITEMS);
    const maxUsersPerAccount = parsePositiveInt(
        env[PAYWALL_ENV.maxUsersPerAccount],
        DEFAULT_FREE_TIER_MAX_USERS_PER_ACCOUNT,
    );

    input.maxLeads = (input.maxLeads ?? 0) > 0
        ? Math.min(input.maxLeads as number, maxItems)
        : maxItems;

    const lists = [
        input.mentionHandles,
        input.targetTweetsOrAccounts,
        input.listIds,
        input.communityIds,
        input.timelineHandles,
    ];
    for (const list of lists) {
        if (list && list.length > maxUsersPerAccount) list.length = maxUsersPerAccount;
    }
}
