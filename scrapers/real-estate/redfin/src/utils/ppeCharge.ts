/**
 * Pay-per-event charging helpers.
 * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event
 *
 * In Apify Console → Actor → Publication → Monetization, define an event whose
 * **name** matches the name used here (default: `result`).
 *
 * Revenue is recorded when the code calls Actor.charge() / pushData(item, eventName).
 * If both `result` and `apify-default-dataset-item` are priced, remove the synthetic
 * dataset event in the Console to avoid double charging.
 *
 * Override the event name with the owner-only env variable `PPE_EVENT_NAME`.
 */

import { Actor } from 'apify';
import { isSpendingLimitReached, SpendingLimitReachedError, type ChargeResultLike } from './spendingLimit.js';

/** Default event name — must exist in the Actor's monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/** Resolve which event to charge for this dataset row. */
export function resolvePpeEventName(): string {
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
 * Interpret a charge result after a write attempt.
 * - returns true  → budget remains, keep collecting
 * - returns false → the row was written; stop (budget exhausted after this row)
 * - throws        → nothing was written; stop (budget already exhausted)
 */
function afterCharge(chargeResult: ChargeResultLike): boolean {
    const written = (chargeResult.chargedCount ?? 1) > 0;
    const limit = isSpendingLimitReached(chargeResult);
    if (!written) throw new SpendingLimitReachedError();
    return !limit;
}

/**
 * Push one dataset row and charge the configured event.
 * Returns `false` when the user's spend limit was reached after a successful write.
 * Throws `SpendingLimitReachedError` when the budget is exhausted and nothing was written.
 */
export async function pushDataAndCharge(record: unknown): Promise<boolean> {
    const eventName = resolvePpeEventName();
    const ppe = isPayPerEventRun();

    if (ppe) {
        // 1) Explicit charge for a custom event (what Apify requires for revenue).
        if (hasPricedEvent(eventName) && !eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.charge({
                    eventName,
                    count: 1,
                })) as ChargeResultLike;
                if ((chargeResult.chargedCount ?? 0) === 0) {
                    throw new SpendingLimitReachedError();
                }
                // Push without the event name to avoid double charging when the
                // synthetic dataset event is also priced.
                await Actor.pushData(record as object);
                return afterCharge(chargeResult);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
                /* fall through to combined push + charge */
            }
        }

        // 2) Combined push + charge (SDK budget tracking).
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

        // 3) Synthetic-only pricing: the platform may charge automatically.
        try {
            const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
            if (chargeResult && typeof chargeResult === 'object') return afterCharge(chargeResult);
            return true;
        } catch (error) {
            if (error instanceof SpendingLimitReachedError) throw error;
            return true;
        }
    }

    // Pay-per-result / rental / free: no explicit charge.
    const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
    if (chargeResult && typeof chargeResult === 'object' && isSpendingLimitReached(chargeResult)) {
        return false;
    }
    return true;
}
