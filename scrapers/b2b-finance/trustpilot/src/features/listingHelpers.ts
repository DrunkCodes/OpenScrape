import type { CompanyRecord, DatasetRecord, NormalizedInput } from '../types.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';
import { enrichCompany } from './companyDetails.js';
import type { FeatureContext } from './types.js';

/**
 * Rows enriched + streamed per batch. One batch per parallel slot means no
 * worker ever waits on a fixed batch boundary, and memory stays bounded.
 */
export function streamChunkSize(input: NormalizedInput): number {
    return Math.max(1, input.concurrency);
}

/**
 * Enrich (when enabled) and stream a batch of company rows. Rows are pushed one
 * at a time as they are ready. Returns false when the run should stop.
 */
export async function enrichAndPush(
    records: CompanyRecord[],
    input: NormalizedInput,
    client: TrustpilotClient,
    ctx: FeatureContext,
    state: RunState,
): Promise<boolean> {
    if (!records.length) return ctx.state.canContinue() && state.canContinue();

    const enriched = await mapWithConcurrency(records, input.concurrency, async (record) => {
        if (!ctx.state.canContinue() || !state.canContinue()) return record;
        return input.enableCompanyDetails ? enrichCompany(record, client) : record;
    });

    for (const record of enriched) {
        if (!ctx.state.canContinue() || !state.canContinue()) return false;
        const key = record.companyId || record.domain || record.profileUrl || '';
        const slot = state.claimSlot(key);
        if (slot === 'stop') return false;
        if (slot === 'dup') continue;
        const canContinue = await ctx.pushData(record as DatasetRecord);
        if (!canContinue) return false;
    }
    return ctx.state.canContinue() && state.canContinue();
}
