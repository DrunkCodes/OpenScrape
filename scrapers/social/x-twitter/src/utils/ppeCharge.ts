/**
 * Pay-per-event charging helpers.
 * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event
 *
 * In Apify Console → Actor → Publication / Monetization, define a PPE event whose
 * name matches the event used here (default: `result`). Dataset writes alone do
 * not generate revenue — you must charge via Actor.charge or pushData(eventName).
 */

import { Actor } from 'apify';
import type { DatasetRecord } from '../types.js';
import { isSpendingLimitReached, type ChargeResultLike } from './spendingLimit.js';

/** Default PPE event name — must exist in Actor monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/**
 * Resolve which PPE event to charge for this dataset row.
 * - Default: `result` (override with X_PPE_EVENT_NAME)
 * - Optional: X_PPE_PER_FEATURE=1 charges by featureType (those names must exist in monetization)
 */
export function resolvePpeEventName(record: DatasetRecord): string {
    if (process.env.X_PPE_PER_FEATURE === '1') {
        const ft =
            record && typeof record === 'object' && 'featureType' in record
                ? String((record as { featureType: string }).featureType || 'result')
                : 'result';
        return ft;
    }
    return (process.env.X_PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME).trim() || DEFAULT_PPE_EVENT_NAME;
}

export function isPayPerEventRun(): boolean {
    try {
        return Actor.getChargingManager().getPricingInfo().isPayPerEvent === true;
    } catch {
        return process.env.ACTOR_TEST_PAY_PER_EVENT === 'true';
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
        // Preferred: charge + push together (SDK tracks budget)
        try {
            const chargeResult = (await Actor.pushData(
                record,
                eventName,
            )) as ChargeResultLike;
            return !isSpendingLimitReached(chargeResult);
        } catch {
            // Fallback: charge explicitly then push (older SDK / misconfigured event)
            try {
                const chargeResult = (await Actor.charge({
                    eventName,
                    count: 1,
                })) as ChargeResultLike;
                if (isSpendingLimitReached(chargeResult)) return false;
                if (chargeResult.chargedCount === 0) return false;
                await Actor.pushData(record);
                return true;
            } catch {
                // Last resort: still store data so free/local runs work
                await Actor.pushData(record);
                return true;
            }
        }
    }

    // Pay-per-result / rental / free: no PPE charge
    const chargeResult = (await Actor.pushData(record)) as ChargeResultLike | void;
    return !isSpendingLimitReached(chargeResult);
}
