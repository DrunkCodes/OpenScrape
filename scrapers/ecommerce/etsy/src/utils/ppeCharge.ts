import { Actor } from 'apify';
import { isSpendingLimitReached, SpendingLimitReachedError, type ChargeResultLike } from './spendingLimit.js';
export const DEFAULT_PPE_EVENT_NAME = 'result';
export function resolvePpeEventName(): string { return process.env.PPE_EVENT_NAME?.trim() || DEFAULT_PPE_EVENT_NAME; }
export function isPayPerEventRun(): boolean {
    return Actor.getChargingManager().getPricingInfo().isPayPerEvent === true;
}
export async function pushDataAndCharge(record: unknown): Promise<boolean> {
    const ppe = isPayPerEventRun();
    const eventName = resolvePpeEventName();
    if (ppe) {
        const prices = Actor.getChargingManager().getPricingInfo().perEventPrices;
        if (eventName.startsWith('apify-') || !prices || !(eventName in prices)) throw new Error('Result pricing is not configured.');
        if (Actor.getChargingManager().calculateMaxEventChargeCountWithinLimit(eventName) <= 0) throw new SpendingLimitReachedError();
    }
    const result = (ppe ? await Actor.pushData(record as object, eventName) : await Actor.pushData(record as object)) as ChargeResultLike | void;
    if (ppe && result && result.chargedCount === 0) throw new SpendingLimitReachedError();
    return !isSpendingLimitReached(result);
}
