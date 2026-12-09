import type { DatasetRecord, PushDataFn } from '../types.js';

export interface ScanStateOptions {
    pushData: PushDataFn;
    /** Moment after which the run should stop starting new work, when known. */
    runDeadlineAt?: Date | null;
}

/**
 * Tracks how many records have been streamed to the dataset and whether the run
 * should stop (global cap, user spend limit or the run's own time budget).
 *
 * Work happens in parallel, so a slot is counted from the moment it is claimed
 * until its record is written. That way a small cap (a free-plan sample, a spend
 * limit) is never overshot.
 */
export class ScanState {
    private readonly pushData: PushDataFn;
    private readonly runDeadlineAt: Date | null;
    /** Records already written. */
    private pushedCount = 0;
    /** Claims made by work that has not been written yet. */
    private reservedCount = 0;
    /** Writes currently in progress. */
    private inFlightCount = 0;
    private limitReached = false;

    constructor(options: ScanStateOptions) {
        this.pushData = options.pushData;
        this.runDeadlineAt = options.runDeadlineAt ?? null;
    }

    get pushed(): number {
        return this.pushedCount;
    }

    get spendingLimitReached(): boolean {
        return this.limitReached;
    }

    /** True once the run is close to its own time limit. */
    get timeExpired(): boolean {
        return this.runDeadlineAt !== null && Date.now() >= this.runDeadlineAt.getTime();
    }

    /** Slots already spent or spoken for. */
    private committed(): number {
        return this.pushedCount + this.reservedCount + this.inFlightCount;
    }

    /** True while another record may still be collected. */
    canContinue(maxItems: number): boolean {
        if (this.limitReached || this.timeExpired) return false;
        if (maxItems <= 0) return true;
        return this.committed() < maxItems;
    }

    /** Remaining global budget, or Infinity when uncapped. */
    remaining(maxItems: number): number {
        if (maxItems <= 0) return Number.POSITIVE_INFINITY;
        return Math.max(0, maxItems - this.committed());
    }

    /**
     * Claim a slot before starting expensive work. Returns false when the cap is
     * already met, so parallel workers never collect more than requested.
     */
    reserve(maxItems: number): boolean {
        if (!this.canContinue(maxItems)) return false;
        this.reservedCount += 1;
        return true;
    }

    /** Give a claimed slot back (the work produced nothing). */
    release(): void {
        if (this.reservedCount > 0) this.reservedCount -= 1;
    }

    async push(record: DatasetRecord): Promise<void> {
        if (this.reservedCount > 0) this.reservedCount -= 1;
        if (this.limitReached) return;

        this.inFlightCount += 1;
        try {
            const canContinue = await this.pushData(record);
            this.pushedCount += 1;
            if (canContinue === false) this.limitReached = true;
        } finally {
            this.inFlightCount -= 1;
        }
    }
}
