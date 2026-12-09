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

/** Shared counters for parallel workers with dedupe keys. */
export class RunState {
    totalPushed = 0;
    readonly seen = new Set<string>();
    private shouldStop = false;
    private readonly lock = new AsyncLock();

    canContinue(maxItems: number): Promise<boolean> {
        return this.lock.run(async () => !this.shouldStop && this.totalPushed < maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.totalPushed);
    }

    getShouldStop(): Promise<boolean> {
        return this.lock.run(async () => this.shouldStop);
    }

    requestStop(): Promise<void> {
        return this.lock.run(async () => {
            this.shouldStop = true;
        });
    }

    hasKey(key: string): Promise<boolean> {
        return this.lock.run(async () => this.seen.has(key));
    }

    /** Claim a slot: 'stop' (halt), 'skip' (duplicate), 'ok' (proceed). */
    claimSlot(maxItems: number, dedupeKey?: string): Promise<'ok' | 'skip' | 'stop'> {
        return this.lock.run(async () => {
            if (this.shouldStop || this.totalPushed >= maxItems) return 'stop';
            if (dedupeKey) {
                if (this.seen.has(dedupeKey)) return 'skip';
                this.seen.add(dedupeKey);
            }
            this.totalPushed += 1;
            return 'ok';
        });
    }
}
