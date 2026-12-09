/**
 * Minimal shape returned by Actor.pushData / Actor.charge on pay-per-event Actors.
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
 */
export interface ChargeResultLike {
    eventChargeLimitReached?: boolean;
    chargedCount?: number;
    chargeableWithinLimit?: Record<string, number>;
}

/** True when the user's max cost for this run no longer allows another charge. */
export function isSpendingLimitReached(chargeResult?: ChargeResultLike | void): boolean {
    if (!chargeResult) return false;
    if (chargeResult.eventChargeLimitReached === true) return true;

    const room = chargeResult.chargeableWithinLimit;
    if (room && typeof room === 'object') {
        const values = Object.values(room);
        if (values.length > 0 && values.every((n) => !n || n <= 0)) {
            return true;
        }
    }
    return false;
}

/** Thrown to unwind collection loops once the user's spend limit is reached. */
export class SpendingLimitReachedError extends Error {
    constructor() {
        super('Spending limit reached');
        this.name = 'SpendingLimitReachedError';
    }
}
