/**
 * Run state: global result ceiling plus de-duplication by listing identity.
 */
export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();

    constructor(private readonly maxItems: number) {}

    /** True while more rows may still be exported. */
    canContinue(): boolean {
        return this.pushed < this.maxItems;
    }

    /**
     * Claim a slot for a row.
     * - `ok`   → the row may be exported
     * - `stop` → the global ceiling was reached
     * - `dupe` → this listing was already exported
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

    /** Rows exported so far. */
    getTotalPushed(): number {
        return this.pushed;
    }

    /** Unique listings seen so far. */
    getTotalSeen(): number {
        return this.seen.size;
    }
}
