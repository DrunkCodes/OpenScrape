import type { PaywallSummary } from '../types.js';

/** Results a free-plan user receives when the free tier is in `limit` mode. */
export const FREE_TIER_MAX_ITEMS = 2;

export type FreeTierMode = 'limit' | 'block';

const TRUTHY = new Set(['true', '1', 'yes']);
const FALSY = new Set(['false', '0', 'no']);

function readPayingFlag(): boolean | null {
    const raw = process.env.APIFY_USER_IS_PAYING?.trim().toLowerCase();
    if (!raw) return null;
    if (TRUTHY.has(raw)) return true;
    if (FALSY.has(raw)) return false;
    return null;
}

function readPricingTier(): string | null {
    const raw = process.env.APIFY_USER_PRICING_TIER?.trim();
    return raw ? raw.toUpperCase() : null;
}

function readFreeTierMode(): FreeTierMode {
    return process.env.FREE_TIER_MODE?.trim().toLowerCase() === 'block' ? 'block' : 'limit';
}

export function resolveFreeTierMaxItems(): number {
    const parsed = Number.parseInt(process.env.FREE_TIER_MAX_ITEMS ?? '', 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : FREE_TIER_MAX_ITEMS;
}

/**
 * Decide how this run is gated.
 *
 * - No platform billing env vars → local development → not gated.
 * - Paying flag set → full output.
 * - Otherwise a non-FREE pricing tier → full output.
 * - Free tier → `limit` (small trial) or `block` (no results).
 */
export function evaluatePaywall(): PaywallSummary {
    const payingFlag = readPayingFlag();
    const pricingTier = readPricingTier();
    const freeTierMaxItems = resolveFreeTierMaxItems();
    const detected = payingFlag !== null || pricingTier !== null;

    if (!detected) {
        return {
            detected: false,
            isPaying: true,
            pricingTier: null,
            limited: false,
            blocked: false,
            freeTierMaxItems,
        };
    }

    const isPaying = payingFlag === true || (pricingTier !== null && pricingTier !== 'FREE');

    if (isPaying) {
        return {
            detected: true,
            isPaying: true,
            pricingTier,
            limited: false,
            blocked: false,
            freeTierMaxItems,
        };
    }

    const mode = readFreeTierMode();

    return {
        detected: true,
        isPaying: false,
        pricingTier,
        limited: mode === 'limit',
        blocked: mode === 'block',
        freeTierMaxItems,
    };
}

/** Apply the free-tier cap to the user's requested item limit. */
export function applyFreeTierLimit(requestedMaxItems: number, paywall: PaywallSummary): number {
    if (!paywall.limited) return requestedMaxItems;
    return Math.min(requestedMaxItems, paywall.freeTierMaxItems);
}
