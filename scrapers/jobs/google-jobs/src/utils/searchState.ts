import type { JobRecord } from '../types.js';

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

export function jobDedupeKey(job: JobRecord): string {
    return job.htidocid ?? job.jobId ?? `${job.title}|${job.company}|${job.location}`;
}

/** Shared counters for parallel search / careers workers. */
export class SearchRunState {
    totalPushed = 0;
    spendingLimitReached = false;
    readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();

    isSpendingLimitReached(): Promise<boolean> {
        return this.lock.run(async () => this.spendingLimitReached);
    }

    setSpendingLimitReached(): Promise<void> {
        return this.lock.run(async () => {
            this.spendingLimitReached = true;
        });
    }

    canContinue(maxItems: number): Promise<boolean> {
        return this.lock.run(async () => !this.spendingLimitReached && this.totalPushed < maxItems);
    }

    getTotalPushed(): Promise<number> {
        return this.lock.run(async () => this.totalPushed);
    }

    willAccept(job: JobRecord): Promise<boolean> {
        return this.lock.run(async () => {
            if (this.spendingLimitReached) return false;
            const key = jobDedupeKey(job);
            return Boolean(key && !this.seen.has(key));
        });
    }

    recordPush(job: JobRecord): Promise<void> {
        return this.lock.run(async () => {
            const key = jobDedupeKey(job);
            if (!key || this.seen.has(key)) return;
            this.seen.add(key);
            this.totalPushed += 1;
        });
    }
}