import type { DatasetRecord, PushDataFn } from '../types.js';

/**
 * Tracks how many records have been streamed to the dataset and whether the
 * run should stop (global cap or a user spend limit).
 *
 * The cap check in `push` claims a slot synchronously before awaiting, so
 * parallel workers can never overshoot `maxItems`.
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

    /** Remaining global budget, or Infinity when uncapped. */
    remaining(maxItems: number): number {
        if (maxItems <= 0) return Number.POSITIVE_INFINITY;
        return Math.max(0, maxItems - this.pushedCount);
    }

    /**
     * Stream one record. Returns false when the record was dropped because the
     * global cap was reached. Safe to call from parallel workers.
     */
    async push(record: DatasetRecord, maxItems = 0): Promise<boolean> {
        if (this.limitReached) return false;
        if (maxItems > 0 && this.pushedCount >= maxItems) return false;
        // Claim the slot synchronously so concurrent pushes cannot overshoot.
        this.pushedCount += 1;
        const canContinue = await this.pushData(record);
        if (canContinue === false) this.limitReached = true;
        return true;
    }
}
