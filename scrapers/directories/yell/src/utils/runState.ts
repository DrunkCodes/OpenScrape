/** Tracks progress: item count, deduplication, stop condition. */
export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();
    private readonly maxItems: number;

    constructor(maxItems: number) {
        this.maxItems = maxItems;
    }

    canContinue(): boolean {
        return this.pushed < this.maxItems;
    }

    claimSlot(dedupeKey?: string): 'push' | 'dup' | 'stop' {
        if (this.pushed >= this.maxItems) return 'stop';
        if (dedupeKey) {
            if (this.seen.has(dedupeKey)) return 'dup';
            this.seen.add(dedupeKey);
        }
        this.pushed += 1;
        return 'push';
    }

    getTotalPushed(): number {
        return this.pushed;
    }

    getRemainingSlots(): number {
        return Math.max(0, this.maxItems - this.pushed);
    }
}
