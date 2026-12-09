/**
 * Pay-per-event charging helpers.
 * @see https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event
 *
 * In Apify Console → Actor → Monetization, create a PPE event whose name matches
 * the event used here (default: `result`). Without Actor.charge / pushData(eventName),
 * dataset writes do not generate revenue.
 */

import { Actor } from 'apify';
import type { DatasetRecord } from '../types.js';
import { isSpendingLimitReached, type ChargeResultLike } from './spendingLimit.js';

/** Default PPE event name — must exist in Actor monetization settings. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/**
 * Resolve which PPE event to charge for this dataset row.
 * - Default: `result` (override with TIKTOK_PPE_EVENT_NAME)
 * - Optional: TIKTOK_PPE_PER_FEATURE=1 charges `video` | `account` | `hashtag` | …
 *   (those event names must also be defined in monetization)
 */
export function resolvePpeEventName(record: DatasetRecord): string {
    if (process.env.TIKTOK_PPE_PER_FEATURE === '1') {
        const ft = String(record.featureType || 'result');
        // Collapse legacy aliases to product events
        if (ft.includes('video') || ft === 'related_video' || ft === 'user_video') return 'video';
        if (ft.includes('account') || ft === 'user_profile') return 'account';
        if (ft.includes('hashtag') || ft === 'discover_hashtag') return 'hashtag';
        if (ft.includes('sound') || ft === 'discover_sound') return 'sound';
        if (ft.includes('suggestion') || ft === 'search_suggestion') return 'suggestion';
        if (ft === 'comment') return 'comment';
        return ft;
    }
    return (process.env.TIKTOK_PPE_EVENT_NAME || DEFAULT_PPE_EVENT_NAME).trim() || DEFAULT_PPE_EVENT_NAME;
}

function isPayPerEventRun(): boolean {
    try {
        return Actor.getChargingManager().getPricingInfo().isPayPerEvent === true;
    } catch {
        return process.env.ACTOR_TEST_PAY_PER_EVENT === 'true';
    }
}

/**
 * Push one dataset item and charge the configured PPE event.
 * Returns false when the user's spend limit is reached (stop collecting).
 */
export async function pushDataAndCharge(record: DatasetRecord): Promise<boolean> {
    const eventName = resolvePpeEventName(record);
    const ppe = isPayPerEventRun();

    if (ppe) {
        // Preferred: charge + push together (SDK tracks budget)
        // https://docs.apify.com/sdk/js/docs/concepts/pay-per-event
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
                // Only push if charge succeeded (chargedCount may be 0 when budget empty)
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
