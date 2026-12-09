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
    readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();

    canContinue(maxItems: number): Promise<boolean> {
        return this.lock.run(async () => this.totalPushed < maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.totalPushed);
    }

    hasJobKey(jobKey: string): Promise<boolean> {
        return this.lock.run(async () => this.seen.has(jobKey));
    }

    claimJobKey(jobKey: string, maxItems: number): Promise<boolean> {
        return this.lock.run(async () => {
            if (this.totalPushed >= maxItems) return false;
            if (this.seen.has(jobKey)) return false;
            this.seen.add(jobKey);
            this.totalPushed += 1;
            return true;
        });
    }

    finalizePush(jobKey: string, maxItems: number): Promise<boolean> {
        return this.claimJobKey(jobKey, maxItems);
    }
}