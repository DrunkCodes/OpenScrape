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

export interface CollectedVideoRef {
    id: string;
    url: string;
}

/** Shared counters for parallel workers + user spending limits. */
export class TikTokRunState {
    private totalPushed = 0;
    private spendingLimitReached = false;
    private readonly seen = new Set<string>();
    private readonly lock = new AsyncLock();
    /** Videos pushed this run — used by commentsFromSearchResults */
    private readonly collectedVideos: CollectedVideoRef[] = [];
    private readonly collectedVideoIds = new Set<string>();

    isSpendingLimitReached(): Promise<boolean> {
        return this.lock.run(async () => this.spendingLimitReached);
    }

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

    /** Register a video that was saved (for comments-from-search). */
    noteCollectedVideo(id: string, url: string): Promise<void> {
        return this.lock.run(async () => {
            const vid = String(id || '').trim();
            if (!vid || this.collectedVideoIds.has(vid)) return;
            this.collectedVideoIds.add(vid);
            this.collectedVideos.push({
                id: vid,
                url: url || `https://www.tiktok.com/video/${vid}`,
            });
        });
    }

    getCollectedVideos(limit?: number): Promise<CollectedVideoRef[]> {
        return this.lock.run(async () => {
            if (limit == null || limit <= 0) return [...this.collectedVideos];
            return this.collectedVideos.slice(0, limit);
        });
    }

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
}
