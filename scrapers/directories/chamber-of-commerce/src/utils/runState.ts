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

export type SlotResult = 'ok' | 'skip' | 'stop';

/** Shared counters for parallel workers and max-items limits. */
export class RunState {
    private totalPushed = 0;
    private shouldStop = false;
    private readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();

    getShouldStop(): Promise<boolean> {
        return this.lock.run(async () => this.shouldStop);
    }

    canContinue(maxItems: number): Promise<boolean> {
        return this.lock.run(async () => !this.shouldStop && this.totalPushed < maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.totalPushed);
    }

    requestStop(): Promise<void> {
        return this.lock.run(async () => {
            this.shouldStop = true;
        });
    }

    /**
     * Reserve a dataset slot (and optional dedupe key).
     * - ok: proceed to write
     * - skip: duplicate key — keep running (no slot consumed)
     * - stop: max items reached
     */
    claimSlot(maxItems: number, dedupeKey?: string): Promise<SlotResult> {
        return this.lock.run(async () => {
            if (this.shouldStop) return 'stop';
            if (this.totalPushed >= maxItems) return 'stop';
            if (dedupeKey && this.seen.has(dedupeKey)) return 'skip';
            if (dedupeKey) this.seen.add(dedupeKey);
            this.totalPushed += 1;
            return 'ok';
        });
    }

    /**
     * Give back a slot whose row never reached the dataset, so the reported
     * total always matches what was really saved. The key is released too, so
     * a later attempt on the same business is still possible.
     */
    releaseSlot(dedupeKey?: string): Promise<void> {
        return this.lock.run(async () => {
            this.totalPushed = Math.max(0, this.totalPushed - 1);
            if (dedupeKey) this.seen.delete(dedupeKey);
        });
    }

    /** Duplicate check that consumes no slot — used before enrichment work. */
    isDuplicate(dedupeKey: string): Promise<boolean> {
        return this.lock.run(async () => this.seen.has(dedupeKey));
    }

    /** Mark a key as seen so later duplicates skip enrichment and writes. */
    markSeen(dedupeKey: string): Promise<void> {
        return this.lock.run(async () => {
            this.seen.add(dedupeKey);
        });
    }
}
