/**
 * Minimal shape returned by Actor.pushData / Actor.charge on pay-per-event Actors.
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
 */
export interface ChargeResultLike {
    eventChargeLimitReached?: boolean;
    chargedCount?: number;
    chargeableWithinLimit?: Record<string, number>;
}
