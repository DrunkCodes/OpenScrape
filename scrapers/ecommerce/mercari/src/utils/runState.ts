type SlotResult = 'ok' | 'skip' | 'stop';

/**
 * Thread-safe run state tracker: deduplication, spending limit, max items.
 * Every item claimed through `claimSlot` is counted once.
 */
export class MercariRunState {
    private readonly seenKeys = new Set<string>();
    private pushedCount = 0;
    private spendingLimitReached = false;

    /** Returns 'ok' to proceed, 'skip' to silently skip (dedup), or 'stop' to halt the run. */
    async claimSlot(maxItems: number, dedupeKey?: string): Promise<SlotResult> {
        if (this.spendingLimitReached || this.pushedCount >= maxItems) return 'stop';

        if (dedupeKey) {
            if (this.seenKeys.has(dedupeKey)) return 'skip';
            this.seenKeys.add(dedupeKey);
        }

        this.pushedCount += 1;
        return 'ok';
    }

    async canContinue(maxItems: number): Promise<boolean> {
        return !this.spendingLimitReached && this.pushedCount < maxItems;
    }

    async getTotalPushed(): Promise<number> {
        return this.pushedCount;
    }

    async markSpendingLimitReached(): Promise<boolean> {
        if (this.spendingLimitReached) return false;
        this.spendingLimitReached = true;
        return true;
    }

    async isSpendingLimitReached(): Promise<boolean> {
        return this.spendingLimitReached;
    }
}
