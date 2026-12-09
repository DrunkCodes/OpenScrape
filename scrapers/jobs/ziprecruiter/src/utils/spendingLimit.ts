/** Minimal shape returned by Actor.pushData on pay-per-event Actors. */
export interface ChargeResultLike {
    eventChargeLimitReached?: boolean;
    chargedCount?: number;
}

export function isSpendingLimitReached(chargeResult?: ChargeResultLike | void): boolean {
    return chargeResult?.eventChargeLimitReached === true;
}