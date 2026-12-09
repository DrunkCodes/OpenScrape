/**
 * Run state tracker for managing max items and deduplication across
 * parallel workers. Atomic claim + dedupe via a promise chain lock —
 * ported from the proven Google Maps actor's SearchRunState.
 */

class AsyncLock {
    private chain = Promise.resolve();

    run<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.chain.then(fn, fn);
        this.chain = run.then(
            () => undefined,
            () => undefined,
        );
        return run;
    }
}

export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();
    private readonly maxItems: number;

    constructor(maxItems: number) {
        this.maxItems = maxItems;
    }

    /** The global cap in effect for this run. */
    get maxItemsLimit(): number {
        return this.maxItems;
    }

    canContinue(): Promise<boolean> {
        return this.lock.run(async () => this.pushed < this.maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.pushed);
    }

    /**
     * Atomically dedupe and reserve one global output slot.
     * Returns 'ok' when the slot is reserved, 'dupe' when the item was
     * already seen, and 'stop' when the run cap has been reached.
     */
    claimSlot(dedupeKey?: string): Promise<'ok' | 'stop' | 'dupe'> {
        return this.lock.run(async () => {
            if (this.pushed >= this.maxItems) return 'stop';
            if (dedupeKey) {
                if (this.seen.has(dedupeKey)) return 'dupe';
                this.seen.add(dedupeKey);
            }
            this.pushed += 1;
            return 'ok';
        });
    }
}
