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
 * Override event name with env PPE_EVENT_NAME if your Console event uses another name.
 */

import { Actor } from 'apify';
import { isSpendingLimitReached, SpendingLimitReachedError, type ChargeResultLike } from './spendingLimit.js';

/** Default PPE event name — must exist in Actor monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/**
 * Resolve which PPE event to charge for this dataset row.
 */
export function resolvePpeEventName(_record?: unknown): string {
    const fromEnv = process.env.PPE_EVENT_NAME?.trim();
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
 * Interpret a ChargeResult after a write/charge attempt.
 * - returns true  → keep collecting
 * - returns false → item was written; stop (budget exhausted after this item)
 * - throws        → nothing written; stop (budget already exhausted)
 */
function afterCharge(chargeResult: ChargeResultLike): boolean {
    const written = (chargeResult.chargedCount ?? 1) > 0;
    const limit = isSpendingLimitReached(chargeResult);
    if (!written) {
        throw new SpendingLimitReachedError();
    }
    return !limit;
}

/**
 * Push one dataset item and charge the configured PPE event.
 * Returns false when the user's spend limit is reached after a successful write.
 * Throws SpendingLimitReachedError when the budget is exhausted and nothing was written.
 */
export async function pushDataAndCharge(record: unknown): Promise<boolean> {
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
                if ((chargeResult.chargedCount ?? 0) === 0 || isSpendingLimitReached(chargeResult)) {
                    if ((chargeResult.chargedCount ?? 0) === 0) {
                        throw new SpendingLimitReachedError();
                    }
                }
                // Push without eventName so we do not double-charge if synthetic
                // apify-default-dataset-item is also configured.
                await Actor.pushData(record as object);
                return afterCharge(chargeResult);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                /* fall through to pushData-with-eventName */
            }
        }

        // 2) Combined push + charge (SDK budget tracking)
        if (!eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.pushData(
                    record as object,
                    eventName,
                )) as ChargeResultLike;
                return afterCharge(chargeResult);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                /* fall through */
            }
        }

        // 3) Synthetic-only pricing: platform may auto-charge apify-default-dataset-item
        try {
            const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
            if (chargeResult && typeof chargeResult === 'object') {
                return afterCharge(chargeResult);
            }
            return true;
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            return true;
        }
    }

    // Pay-per-result / rental / free: no explicit PPE charge
    const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
    if (chargeResult && typeof chargeResult === 'object' && isSpendingLimitReached(chargeResult)) {
        return false;
    }
    return true;
}
