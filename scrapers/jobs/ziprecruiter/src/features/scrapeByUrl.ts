import { jobFromApiResult } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { passesRecordFilters } from '../utils/filters.js';
import type { JobRunState } from '../utils/runState.js';
import { isZipRecruiterUrl, parseListingKey } from '../utils/url.js';
import type { ZipRecruiterClient } from '../utils/ziprecruiterClient.js';

export const JOB_URL_CONCURRENCY = 4;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: ZipRecruiterClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelUrlStart(input.scrapeUrls.length, JOB_URL_CONCURRENCY));

    const results = await mapWithConcurrency(input.scrapeUrls, JOB_URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        const listingKey = parseListingKey(rawUrl);
        if (!listingKey) {
            ctx.log.warning(`Could not read this job link — skipping: ${rawUrl}`);
            return false;
        }

        if (!isZipRecruiterUrl(rawUrl) && !/^[A-Za-z0-9_-]{8,}$/.test(rawUrl.trim())) {
            ctx.log.warning(`This link does not look like a ZipRecruiter job page — skipping: ${rawUrl}`);
            return false;
        }

        if (await state.hasListingKey(listingKey)) return false;
        if (await state.isSpendingLimitReached()) return false;

        try {
            const job = await client.fetchJobByListingKey(listingKey);
            if (!(await state.canContinue(input.maxItems))) return false;
            if (!job) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            const record = jobFromApiResult(job, {
                featureType: 'scrape_by_url',
                includeRaw: input.includeRaw,
                fetchFullDescription: input.fetchJobDetails,
                sourceUrl: rawUrl,
                position: index + 1,
            });
            if (!record || !passesRecordFilters(record, input)) return false;

            if (!(await state.finalizePush(listingKey, input.maxItems))) return false;
            return await ctx.pushData(record);
        } catch {
            ctx.log.warning('Could not load this job — skipping');
            return false;
        }
    });

    const pushed = results.filter(Boolean).length;
    ctx.log.info(LogMessages.scrapeByUrlComplete(pushed));
}