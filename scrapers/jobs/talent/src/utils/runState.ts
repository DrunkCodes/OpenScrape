/**
 * Run state tracker for managing max items and deduplication.
 */
export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();

    constructor(private readonly maxItems: number) {}

    canContinue(): boolean {
        return this.pushed < this.maxItems;
    }

    claimSlot(dedupeKey?: string): 'ok' | 'stop' | 'dupe' {
        if (this.pushed >= this.maxItems) return 'stop';

        if (dedupeKey) {
            if (this.seen.has(dedupeKey)) return 'dupe';
            this.seen.add(dedupeKey);
        }

        this.pushed += 1;
        return 'ok';
    }

    isDuplicate(dedupeKey?: string): boolean {
        if (!dedupeKey) return false;
        return this.seen.has(dedupeKey);
    }

    markPushed(dedupeKey?: string): void {
        if (dedupeKey) this.seen.add(dedupeKey);
        this.pushed += 1;
    }

    getTotalPushed(): number {
        return this.pushed;
    }

    getTotalSeen(): number {
        return this.seen.size;
    }
}
