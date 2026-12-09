/**
 * Pay-per-event charging helpers.
 * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event
 *
 * In Apify Console → Actor → Publication → Monetization, define a PPE event whose
 * **event name** matches the name used here (default: `result`).
 *
 * Prefer a custom event named `result` (not only `apify-default-dataset-item`).
 * Revenue is recorded when the code calls Actor.charge() / pushData(item, eventName).
 * Without that, runs can save thousands of items with $0 revenue.
 *
 * If both `result` and `apify-default-dataset-item` are priced, remove the synthetic
 * dataset event in Console to avoid double-charging.
 */

import { Actor } from 'apify';
import type { DatasetRecord } from '../types.js';
import { isSpendingLimitReached, type ChargeResultLike } from './spendingLimit.js';

/** Default PPE event name — must exist in Actor monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/**
 * Resolve which PPE event to charge for this dataset row.
 * Override with YELP_PPE_EVENT_NAME if your monetization event uses another name.
 */
export function resolvePpeEventName(_record?: DatasetRecord): string {
    const fromEnv = process.env.YELP_PPE_EVENT_NAME?.trim();
    if (fromEnv) return fromEnv;

    try {
        const prices = Actor.getChargingManager().getPricingInfo().perEventPrices;
        if (prices && typeof prices === 'object') {
            if (DEFAULT_PPE_EVENT_NAME in prices) return DEFAULT_PPE_EVENT_NAME;
            // Prefer any custom (non-synthetic) event if configured
            const custom = Object.keys(prices).find((name) => !name.startsWith('apify-'));
            if (custom) return custom;
        }
    } catch {
        /* not initialized / local */
    }

    return DEFAULT_PPE_EVENT_NAME;
}

function isPayPerEventRun(): boolean {
    try {
        return Actor.getChargingManager().getPricingInfo().isPayPerEvent === true;
    } catch {
        return process.env.ACTOR_TEST_PAY_PER_EVENT === 'true';
    }
}

function hasPricedEvent(eventName: string): boolean {
    try {
        const prices = Actor.getChargingManager().getPricingInfo().perEventPrices;
        return Boolean(prices && eventName in prices);
    } catch {
        return false;
    }
}

/**
 * Push one dataset item and charge the configured PPE event.
 * Returns false when the user's spend limit is reached (caller should stop collecting).
 */
export async function pushDataAndCharge(record: DatasetRecord): Promise<boolean> {
    const eventName = resolvePpeEventName(record);
    const ppe = isPayPerEventRun();

    if (ppe) {
        // 1) Explicit Actor.charge for a custom event (what Apify support requires for revenue)
        if (hasPricedEvent(eventName) && !eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.charge({
                    eventName,
                    count: 1,
                })) as ChargeResultLike;
                if (isSpendingLimitReached(chargeResult)) return false;
                if (chargeResult.chargedCount === 0) return false;
                // Push without eventName so we do not double-charge if synthetic
                // apify-default-dataset-item is also configured.
                await Actor.pushData(record);
                return true;
            } catch {
                /* fall through to pushData-with-eventName */
            }
        }

        // 2) Combined push + charge (SDK budget tracking)
        if (!eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.pushData(
                    record,
                    eventName,
                )) as ChargeResultLike;
                return !isSpendingLimitReached(chargeResult);
            } catch {
                /* fall through */
            }
        }

        // 3) Synthetic-only pricing: platform may auto-charge apify-default-dataset-item
        try {
            const chargeResult = (await Actor.pushData(record)) as ChargeResultLike | void;
            return !isSpendingLimitReached(chargeResult);
        } catch {
            return true;
        }
    }

    // Pay-per-result / rental / free: no explicit PPE charge
    const chargeResult = (await Actor.pushData(record)) as ChargeResultLike | void;
    return !isSpendingLimitReached(chargeResult);
}
