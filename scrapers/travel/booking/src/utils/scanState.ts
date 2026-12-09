import type { DatasetRecord, PushDataFn } from '../types.js';

/**
 * Tracks how many records have been streamed to the dataset and whether the
 * run should stop (global cap or a user spend limit).
 *
 * Parallel workers claim budget slots before pushing, so N destinations
 * running at once can never overshoot the global cap (a read-then-push check
 * would let every worker pass the gate while the budget is still positive).
 */
export class ScanState {
    private pushedCount = 0;
    private limitReached = false;

    constructor(private readonly pushData: PushDataFn) {}

    get pushed(): number {
        return this.pushedCount;
    }

    get spendingLimitReached(): boolean {
        return this.limitReached;
    }

    /** True while another record may still be collected. */
    canContinue(maxItems: number): boolean {
        if (this.limitReached) return false;
        if (maxItems <= 0) return true;
        return this.pushedCount < maxItems;
    }

    /** Atomically reserve one budget slot; false when the run is finished. */
    claim(maxItems: number): boolean {
        if (this.limitReached) return false;
        if (maxItems > 0 && this.pushedCount >= maxItems) return false;
        this.pushedCount += 1;
        return true;
    }

    /** Remaining global budget (read-only hint for planning, not a gate). */
    remaining(maxItems: number): number {
        if (maxItems <= 0) return Number.POSITIVE_INFINITY;
        return Math.max(0, maxItems - this.pushedCount);
    }

    /**
     * Push one record against a previously claimed slot. If the platform
     * reports the push failed (budget reason), the run stops gracefully.
     */
    async pushClaimed(record: DatasetRecord): Promise<boolean> {
        if (this.limitReached) return false;
        const result = await this.pushData(record);
        if (result === false) {
            this.limitReached = true;
            return false;
        }
        return true;
    }

    /** Legacy single-record path for serial callers. */
    async push(record: DatasetRecord): Promise<void> {
        if (this.limitReached) return;
        const canContinue = await this.pushData(record);
        this.pushedCount += 1;
        if (canContinue === false) this.limitReached = true;
    }
}
