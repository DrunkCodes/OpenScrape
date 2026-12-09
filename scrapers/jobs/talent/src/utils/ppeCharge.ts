/**
 * Pay-per-event charging helpers.
 *
 * In Apify Console → Actor → Publication → Monetization, define a PPE event
 * whose **event name** matches the name used here (default: `result`).
 * Override with env PPE_EVENT_NAME if the Console event uses another name.
 */

import { Actor } from 'apify';
import { isSpendingLimitReached, SpendingLimitReachedError, type ChargeResultLike } from './spendingLimit.js';

/** Default PPE event name — must exist in Actor monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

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

function afterCharge(chargeResult: ChargeResultLike): boolean {
    const written = (chargeResult.chargedCount ?? 1) > 0;
    const limit = isSpendingLimitReached(chargeResult);
    if (!written) {
        throw new SpendingLimitReachedError();
    }
    return !limit;
}

export async function pushDataAndCharge(record: unknown): Promise<boolean> {
    const eventName = resolvePpeEventName(record);
    const ppe = isPayPerEventRun();

    if (ppe) {
        if (hasPricedEvent(eventName) && !eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.charge({
                    eventName,
                    count: 1,
                })) as ChargeResultLike;
                if ((chargeResult.chargedCount ?? 0) === 0) {
                    throw new SpendingLimitReachedError();
                }
                await Actor.pushData(record as object);
                return afterCharge(chargeResult);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
            }
        }

        if (!eventName.startsWith('apify-')) {
            try {
                const chargeResult = (await Actor.pushData(
                    record as object,
                    eventName,
                )) as ChargeResultLike;
                return afterCharge(chargeResult);
            } catch (error) {
                if (error instanceof SpendingLimitReachedError) throw error;
            }
        }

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

    const chargeResult = (await Actor.pushData(record as object)) as ChargeResultLike | void;
    if (chargeResult && typeof chargeResult === 'object' && isSpendingLimitReached(chargeResult)) {
        return false;
    }
    return true;
}
