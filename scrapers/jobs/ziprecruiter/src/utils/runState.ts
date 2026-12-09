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

/** Shared counters for parallel job workers. */
export class JobRunState {
    totalPushed = 0;
    spendingLimitReached = false;
    readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();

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

    hasListingKey(listingKey: string): Promise<boolean> {
        return this.lock.run(async () => this.seen.has(listingKey));
    }

    claimListingKey(listingKey: string, maxItems: number): Promise<boolean> {
        return this.lock.run(async () => {
            if (this.totalPushed >= maxItems) return false;
            if (this.seen.has(listingKey)) return false;
            this.seen.add(listingKey);
            this.totalPushed += 1;
            return true;
        });
    }

    finalizePush(listingKey: string, maxItems: number): Promise<boolean> {
        return this.claimListingKey(listingKey, maxItems);
    }
}