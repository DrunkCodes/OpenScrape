/**
 * Pay-per-event charging helpers for X Lists Manager.
 *
 * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event
 *
 * Without Actor.charge() / pushData(item, eventName), runs can produce thousands
 * of dataset items with $0 revenue. Monetization is recorded only when code
 * charges a configured PPE event.
 *
 * Console setup (required for revenue):
 * 1. Actor → Publication → Monetization → Pay per event
 * 2. Add custom event name: `result` (this default), set price per item
 * 3. Prefer removing `apify-default-dataset-item` if you only charge via `result`
 *    (avoids double billing)
 *
 * Override event name with env `PPE_EVENT_NAME` if Console uses another name.
 */

import { Actor } from 'apify';
import { isSpendingLimitReached, type ChargeResultLike } from './spendingLimit.js';

/** Default PPE event name — must match a key in Actor monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/**
 * Resolve which PPE event to charge for this dataset row.
 * Priority: PPE_EVENT_NAME env → priced `result` → first custom priced event → `result`.
 */
export function resolvePpeEventName(_record?: unknown): string {
    const fromEnv = process.env.PPE_EVENT_NAME?.trim();
    if (fromEnv) return fromEnv;

    try {
        const prices = Actor.getChargingManager().getPricingInfo().perEventPrices;
        if (prices && typeof prices === 'object') {
            if (DEFAULT_PPE_EVENT_NAME in prices) return DEFAULT_PPE_EVENT_NAME;
            const custom = Object.keys(prices).find((name) => !name.startsWith('apify-'));
            if (custom) return custom;
        }
    } catch {
        /* not initialized / local */
    }

    return DEFAULT_PPE_EVENT_NAME;
}

export function isPayPerEventRun(): boolean {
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
 *
 * Preferred paths (Apify docs):
 * 1. Actor.charge({ eventName }) then Actor.pushData(item) — explicit charge
 * 2. Actor.pushData(item, eventName) — SDK shortcut that charges under the hood
 *
 * Returns false when the user's spend limit is reached (caller should stop work).
 * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event#handling-the-charge-limit
 */
export async function pushDataAndCharge(record: unknown): Promise<boolean> {
    const eventName = resolvePpeEventName(record);
    const ppe = isPayPerEventRun();

    if (ppe) {
        // 1) Explicit Actor.charge (what Apify support requires for revenue)
        if (hasPricedEvent(eventName) && !eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.charge({
                    eventName,
                    count: 1,
                })) as ChargeResultLike;
                if (isSpendingLimitReached(chargeResult)) return false;
                if (chargeResult.chargedCount === 0) return false;
                // Push without eventName to avoid double-charge if synthetic
                // apify-default-dataset-item is also configured in Console.
                await Actor.pushData(record as object);
                return true;
            } catch {
                /* fall through to pushData-with-eventName */
            }
        }

        // 2) Combined push + charge (SDK tracks budget via eventName)
        if (!eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.pushData(
                    record as object,
                    eventName,
                )) as ChargeResultLike;
                return !isSpendingLimitReached(chargeResult);
            } catch {
                /* fall through */
            }
        }

        // 3) Synthetic-only pricing (apify-default-dataset-item auto-charge)
        try {
            const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
            return !isSpendingLimitReached(chargeResult);
        } catch {
            return true;
        }
    }

    // Pay-per-result / rental / free: no explicit PPE charge
    const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
    return !isSpendingLimitReached(chargeResult);
}
