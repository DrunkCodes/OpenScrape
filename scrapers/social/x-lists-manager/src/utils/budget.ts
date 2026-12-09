/**
 * Run-wide upstream request budget — a single hard ceiling on how many calls a
 * run makes to the data source, shared across the read and write clients.
 *
 * A limit of 0 (or less) means unlimited. Clients call `spend()` immediately
 * before each logical request; once the ceiling is reached the next `spend()`
 * throws `BudgetExceededError`, which the read/manage features catch to stop
 * cleanly (data already streamed is kept; the run reports it stopped early).
 */

export class BudgetExceededError extends Error {
    readonly limit: number;

    constructor(limit: number) {
        super(`Upstream request budget reached (maxUpstreamRequests=${limit}).`);
        this.name = 'BudgetExceededError';
        this.limit = limit;
    }
}

export class RequestBudget {
    private used = 0;
    private tripped = false;

    /** @param max Hard ceiling on requests; 0 or less = unlimited. */
    constructor(private readonly max: number) {}

    get limit(): number {
        return this.max;
    }

    get spent(): number {
        return this.used;
    }

    /** True once the ceiling has been hit (a `spend()` threw). */
    get exhausted(): boolean {
        return this.tripped;
    }

    /**
     * Reserve one request slot. Throws `BudgetExceededError` when the ceiling is
     * reached — call this right before issuing an upstream request.
     */
    spend(): void {
        if (this.max > 0 && this.used >= this.max) {
            this.tripped = true;
            throw new BudgetExceededError(this.max);
        }
        this.used++;
    }
}
