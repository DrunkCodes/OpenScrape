import type { DatasetRecord, FeatureType, PushDataFn } from '../types.js';

/**
 * Tracks what has been streamed to the dataset and decides whether the run
 * should stop (global cap, per-market cap or a user spend limit).
 *
 * Records are pushed one at a time as they are collected, so memory stays flat
 * on very long runs.
 */
export class ScanState {
    private pushedCount = 0;
    private limitReached = false;
    private readonly seenKeys = new Set<string>();
    private duplicates = 0;
    readonly recordsByType: Record<FeatureType, number> = {
        venue_discovery: 0,
        market_catalog: 0,
        venue_details: 0,
    };

    constructor(private readonly pushData: PushDataFn) {}

    get pushed(): number {
        return this.pushedCount;
    }

    get skippedDuplicates(): number {
        return this.duplicates;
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

    /** True when the venue was already emitted in this run. */
    isDuplicate(key: string | null): boolean {
        if (!key) return false;
        return this.seenKeys.has(key);
    }

    /** Mark a venue as emitted. Returns false when it was already seen. */
    claim(key: string | null): boolean {
        if (!key) return true;
        if (this.seenKeys.has(key)) {
            this.duplicates += 1;
            return false;
        }
        this.seenKeys.add(key);
        return true;
    }

    async push(record: DatasetRecord): Promise<void> {
        if (this.limitReached) return;
        const canContinue = await this.pushData(record);
        this.pushedCount += 1;
        this.recordsByType[record.featureType] += 1;
        if (canContinue === false) this.limitReached = true;
    }
}
