import { mapDetailJob } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { ReedApiError, type ReedClient } from '../utils/reedClient.js';
import type { JobRunState } from '../utils/runState.js';
import { isReedUrl, normalizeReedUrl, parseJobId } from '../utils/url.js';

export const JOB_URL_CONCURRENCY = 4;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: ReedClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelUrlStart(input.jobUrls.length));

    const results = await mapWithConcurrency(input.jobUrls, JOB_URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        const jobId = parseJobId(rawUrl);
        if (!jobId) {
            ctx.log.warning(LogMessages.invalidJobLink);
            return false;
        }

        if (!isReedUrl(rawUrl) && !/^\d+$/.test(rawUrl.trim())) {
            ctx.log.warning(LogMessages.unsupportedJobLink);
            return false;
        }

        if (await state.hasJobKey(jobId)) return false;

        const sourceUrl = normalizeReedUrl(rawUrl);

        try {
            const detail = await client.fetchJobDetail(sourceUrl);
            if (!detail) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            const record = mapDetailJob(detail, {
                featureType: 'scrape_by_url',
                sourceUrl,
                position: index + 1,
                includeRaw: input.includeRaw,
            });

            if (!record) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            if (!(await state.finalizePush(jobId, input.maxItems))) return false;
            await ctx.pushData(record);
            return true;
        } catch (error) {
            if (error instanceof ReedApiError && error.statusCode === 404) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
            } else {
                ctx.log.warning(LogMessages.jobLoadFailed);
            }
            return false;
        }
    });

    const pushed = results.filter(Boolean).length;
    ctx.log.info(LogMessages.scrapeByUrlComplete(pushed));
}