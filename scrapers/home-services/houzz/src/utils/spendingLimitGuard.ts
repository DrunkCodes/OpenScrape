/** Thrown when the user's per-run spending limit is exhausted mid-run. */
export class SpendingLimitReachedError extends Error {
    constructor() {
        super('User spending limit reached');
        this.name = 'SpendingLimitReachedError';
    }
}
