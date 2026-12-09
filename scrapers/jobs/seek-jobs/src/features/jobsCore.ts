import { enrichJobFromDetail } from '../parsers/detail.js';
import { jobFromSearchResult } from '../parsers/job.js';
import { parseSearchResponse } from '../parsers/search.js';
import type { FeatureType, NormalizedInput, RunContext, SearchRequest, SeekSearchJob } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { JobRunState } from '../utils/runState.js';
import { SeekApiError } from '../utils/seekClient.js';
import type { SeekClient } from '../utils/seekClient.js';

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
    client: SeekClient,
    ctx: RunContext,
    card: SeekSearchJob,
    pageCtx: JobPageContext,
    position: number,
): Promise<void> {
    let record = jobFromSearchResult(card, { ...pageCtx, position });
    if (!record) return;

    if (input.fetchJobDetails) {
        try {
            const detail = await client.fetchJobDetail(card.id!);
            record = enrichJobFromDetail(record, detail, input.includeRaw);
        } catch (error) {
            if (!(error instanceof SeekApiError && error.statusCode === 404)) {
                ctx.log.warning(LogMessages.jobListingUnavailable(record.title));
            }
        }
    }

    await ctx.pushData(record);
}

export async function paginateJobs(
    input: NormalizedInput,
    client: SeekClient,
    ctx: RunContext,
    options: {
        target: number;
        pageCtx: JobPageContext;
        buildRequest: (page: number) => SearchRequest;
        onPaused?: () => void;
    },
    state: JobRunState,
): Promise<number> {
    let pushed = 0;
    let page = 1;
    let pageSize = 20;

    while (pushed < options.target && (await state.canContinue(input.maxItems))) {
        let payload;
        try {
            payload = await client.fetchSearchPage(options.buildRequest(page));
        } catch {
            options.onPaused?.();
            break;
        }

        const parsed = parseSearchResponse(payload);
        if (parsed.pageSize > 0) pageSize = parsed.pageSize;

        const cards = parsed.jobs.filter((job) => job.id);
        if (!cards.length) break;

        const batch: Array<{ card: SeekSearchJob; position: number }> = [];
        for (const card of cards) {
            if (pushed + batch.length >= options.target) break;
            if (!(await state.canContinue(input.maxItems))) break;
            if (!(await state.claimJobKey(card.id!, input.maxItems))) continue;
            batch.push({ card, position: pushed + batch.length + 1 });
        }

        if (batch.length) {
            await mapWithConcurrency(batch, JOB_DETAIL_CONCURRENCY, async ({ card, position }) => {
                await enrichAndPushJob(input, client, ctx, card, options.pageCtx, position);
            });
            pushed += batch.length;
        }

        page += 1;
        if (cards.length < pageSize) break;
        if (parsed.totalCount !== null && pushed >= parsed.totalCount) break;
    }

    return pushed;
}