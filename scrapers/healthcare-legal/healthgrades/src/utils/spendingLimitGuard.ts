/** Thrown when the Apify SDK raises a spending/budget error mid-run. */
export class SpendingLimitReachedError extends Error {
    constructor() {
        super('User spending limit reached');
        this.name = 'SpendingLimitReachedError';
    }
}
