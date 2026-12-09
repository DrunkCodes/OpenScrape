import type { DatasetRecord, RunContext } from '../types.js';
import { saveDebugHtmlIfNeeded } from '../utils/debugHtml.js';

export interface ListingRunState {
    seenItemIds: Set<string>;
    totalPushed: number;
}

export function createListingRunState(): ListingRunState {
    return { seenItemIds: new Set<string>(), totalPushed: 0 };
}

export async function pushUniqueListingRecords(
    records: DatasetRecord[],
    maxTotal: number,
    state: ListingRunState,
    ctx: RunContext,
): Promise<number> {
    let pushed = 0;

    for (const record of records) {
        if (state.totalPushed >= maxTotal) break;

        const itemId = 'itemId' in record && record.itemId ? String(record.itemId) : null;
        if (itemId && state.seenItemIds.has(itemId)) continue;
        if (itemId) state.seenItemIds.add(itemId);

        await ctx.pushData(record);
        state.totalPushed += 1;
        pushed += 1;
    }

    return pushed;
}

export function logDebugHtml(ctx: RunContext, label: string, html: string, resultCount: number): void {
    const debugFile = saveDebugHtmlIfNeeded(label, html, resultCount);
    if (debugFile) {
        ctx.log.info(`  Saved debug HTML to ${debugFile}`);
    }
}