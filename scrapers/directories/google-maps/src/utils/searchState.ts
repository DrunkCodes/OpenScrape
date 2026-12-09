import { dedupeKey } from './filters.js';
import type { PlaceRecord } from '../types.js';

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

/** Shared counters for parallel search / nearby workers. */
export class SearchRunState {
    totalPushed = 0;
    readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();

    canContinue(maxItems: number): Promise<boolean> {
        return this.lock.run(async () => this.totalPushed < maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.totalPushed);
    }

    /** Atomically dedupe and reserve one global output slot. */
    claimPlace(place: PlaceRecord, maxItems: number): Promise<boolean> {
        return this.lock.run(async () => {
            if (this.totalPushed >= maxItems) return false;
            const key = dedupeKey(place);
            if (!key || this.seen.has(key)) return false;
            this.seen.add(key);
            this.totalPushed += 1;
            return true;
        });
    }
}