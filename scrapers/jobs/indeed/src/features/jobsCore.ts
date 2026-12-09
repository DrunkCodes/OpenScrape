import { enrichJobFromDetailHtml, jobFromMosaicResult } from '../parsers/job.js';
import { parseSearchResults } from '../parsers/search.js';
import type { FeatureType, MosaicJobResult, NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { IndeedApiError } from '../utils/indeedClient.js';
import type { IndeedClient } from '../utils/indeedClient.js';
import type { JobRunState } from '../utils/runState.js';

/** Parallel detail fetches per page — safe at 512 MB default memory. */
export const JOB_DETAIL_CONCURRENCY = 4;

export interface JobPageContext {
    baseUrl: string;
    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    includeRaw: boolean;
}

async function enrichAndPushJob(
    input: NormalizedInput,
    client: IndeedClient,
    ctx: RunContext,
    card: MosaicJobResult,
    pageCtx: JobPageContext,
    position: number,
): Promise<void> {
    let record = jobFromMosaicResult(card, { ...pageCtx, position });
    if (!record) return;

    if (input.fetchJobDetails) {
        try {
            const detailHtml = await client.fetchJobDetail(card.jobkey!);
            record = enrichJobFromDetailHtml(record, detailHtml, input.includeRaw);
        } catch (error) {
            if (!(error instanceof IndeedApiError && error.statusCode === 404)) {
                ctx.log.warning(LogMessages.jobListingUnavailable(record.title));
            }
        }
    }

    await ctx.pushData(record);
}

export async function paginateJobs(
    input: NormalizedInput,
    client: IndeedClient,
    ctx: RunContext,
    options: {
        target: number;
        pageCtx: JobPageContext;
        fetchPage: (start: number) => Promise<string>;
        onPaused?: () => void;
    },
    state: JobRunState,
): Promise<number> {
    let pushed = 0;
    let start = 0;
    let pageSize = 15;

    while (pushed < options.target && (await state.canContinue(input.maxItems))) {
        let html: string;
        try {
            html = await options.fetchPage(start);
        } catch {
            options.onPaused?.();
            break;
        }

        const parsed = parseSearchResults(html);
        if (parsed.pageSize > 0) pageSize = parsed.pageSize;

        const cards = parsed.results.filter((r) => r.jobkey);
        if (!cards.length) break;

        const batch: Array<{ card: MosaicJobResult; position: number }> = [];
        for (const card of cards) {
            if (pushed + batch.length >= options.target) break;
            if (!(await state.canContinue(input.maxItems))) break;
            if (!(await state.claimJobKey(card.jobkey!, input.maxItems))) continue;
            batch.push({ card, position: pushed + batch.length + 1 });
        }

        if (batch.length) {
            await mapWithConcurrency(batch, JOB_DETAIL_CONCURRENCY, async ({ card, position }) => {
                await enrichAndPushJob(input, client, ctx, card, options.pageCtx, position);
            });
            pushed += batch.length;
        }

        start += pageSize;
        if (cards.length < pageSize) break;
    }

    return pushed;
}