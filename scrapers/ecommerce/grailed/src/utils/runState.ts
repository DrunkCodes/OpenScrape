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

/** Shared counters for parallel workers + user spending limits. */
export class GrailedRunState {
    private totalPushed = 0;
    private spendingLimitReached = false;
    private readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();
    private readonly featureCounts: Record<string, number> = {};

    isSpendingLimitReached(): Promise<boolean> {
        return this.lock.run(async () => this.spendingLimitReached);
    }

    /** Returns true the first time the spending limit flag is set. */
    markSpendingLimitReached(): Promise<boolean> {
        return this.lock.run(async () => {
            if (this.spendingLimitReached) return false;
            this.spendingLimitReached = true;
            return true;
        });
    }

    canContinue(maxItems: number): Promise<boolean> {
        return this.lock.run(async () => !this.spendingLimitReached && this.totalPushed < maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.totalPushed);
    }

    getFeatureCounts(): Promise<Record<string, number>> {
        return this.lock.run(async () => ({ ...this.featureCounts }));
    }

    /**
     * Reserve a dataset slot (and optional dedupe key).
     * - ok: proceed to write
     * - skip: duplicate key — keep running
     * - stop: max items or spending limit
     */
    claimSlot(maxItems: number, dedupeKey?: string): Promise<SlotResult> {
        return this.lock.run(async () => {
            if (this.spendingLimitReached) return 'stop';
            if (this.totalPushed >= maxItems) return 'stop';
            if (dedupeKey) {
                if (this.seen.has(dedupeKey)) return 'skip';
                this.seen.add(dedupeKey);
            }
            this.totalPushed += 1;
            return 'ok';
        });
    }

    /** Attribute the last claimed slot to a feature for the summary. */
    countFeature(feature: string): Promise<void> {
        return this.lock.run(async () => {
            this.featureCounts[feature] = (this.featureCounts[feature] ?? 0) + 1;
        });
    }
}
