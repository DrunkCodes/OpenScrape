/**
 * Run state tracker for managing max items and deduplication.
 */

export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();

    constructor(private readonly maxItems: number) {}

    /** Check if we can continue collecting. */
    canContinue(): boolean {
        return this.pushed < this.maxItems;
    }

    /**
     * Claim a slot for a new item. Returns 'ok' if we can add,
     * 'stop' if we've hit the limit, or 'dupe' if already seen.
     * Claims exactly one increment — call sites must not claim twice
     * or counts would drift from the dataset.
     */
    claimSlot(dedupeKey?: string): 'ok' | 'stop' | 'dupe' {
        if (this.pushed >= this.maxItems) return 'stop';

        if (dedupeKey) {
            if (this.seen.has(dedupeKey)) return 'dupe';
            this.seen.add(dedupeKey);
        }

        this.pushed += 1;
        return 'ok';
    }

    /** Check whether a dedupe key was already seen (no counter change). */
    isDuplicate(dedupeKey?: string): boolean {
        if (!dedupeKey) return false;
        return this.seen.has(dedupeKey);
    }

    /**
     * Record a successful export: adds the dedupe key and increments the
     * pushed counter. Call exactly once per dataset write.
     */
    markPushed(dedupeKey?: string): void {
        if (dedupeKey) this.seen.add(dedupeKey);
        this.pushed += 1;
    }

    /** Get the total number of items pushed. */
    getTotalPushed(): number {
        return this.pushed;
    }

    /** Get the number of unique items seen. */
    getTotalSeen(): number {
        return this.seen.size;
    }
}
