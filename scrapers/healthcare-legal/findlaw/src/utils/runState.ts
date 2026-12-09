/** Tracks progress of a run: item count, deduplication, and stop condition. */
export class RunState {
    private pushed = 0;
    private readonly seen = new Set<string>();
    private readonly maxItems: number;
    private stopped = false;

    constructor(maxItems: number) {
        this.maxItems = maxItems;
    }

    /** Request an early, graceful stop (e.g. user spending limit reached). */
    stop(): void {
        this.stopped = true;
    }

    canContinue(): boolean {
        return !this.stopped && this.pushed < this.maxItems;
    }

    /** Non-mutating duplicate check — lets parallel workers skip work early.
     * The authoritative claim still happens at push time (claimSlot). */
    isDuplicate(dedupeKey?: string): boolean {
        return !!dedupeKey && this.seen.has(dedupeKey);
    }

    /** Returns 'push' | 'dup' | 'stop'. */
    claimSlot(dedupeKey?: string): 'push' | 'dup' | 'stop' {
        if (this.stopped || this.pushed >= this.maxItems) return 'stop';
        if (dedupeKey) {
            if (this.seen.has(dedupeKey)) return 'dup';
            this.seen.add(dedupeKey);
        }
        this.pushed += 1;
        return 'push';
    }

    /** Give back a claimed slot whose write did not land (keeps counts honest). */
    releaseSlot(): void {
        this.pushed = Math.max(0, this.pushed - 1);
    }

    /**
     * How many more rows may still be exported. Used to bound the work a batch
     * starts, so a capped run never prepares rows it will not be allowed to keep.
     */
    remaining(): number {
        if (this.stopped) return 0;
        return Math.max(0, this.maxItems - this.pushed);
    }

    getTotalPushed(): number {
        return this.pushed;
    }
}
