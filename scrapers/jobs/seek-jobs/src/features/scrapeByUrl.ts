import { jobFromDetail } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { JobRunState } from '../utils/runState.js';
import { SeekApiError } from '../utils/seekClient.js';
import type { SeekClient } from '../utils/seekClient.js';
import { isSeekUrl, parseJobKey } from '../utils/url.js';

export const JOB_URL_CONCURRENCY = 4;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: SeekClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelUrlStart(input.jobUrls.length));

    const results = await mapWithConcurrency(input.jobUrls, JOB_URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        const jobKey = parseJobKey(rawUrl);
        if (!jobKey) {
            ctx.log.warning('Could not read this job link — skipping');
            return false;
        }

        if (!isSeekUrl(rawUrl) && !/^\d{6,}$/.test(rawUrl.trim())) {
            ctx.log.warning('This link does not look like a Seek job page — skipping');
            return false;
        }

        if (await state.hasJobKey(jobKey)) return false;

        try {
            const detail = await client.fetchJobDetail(jobKey);
            if (!detail?.job) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            const record = jobFromDetail(detail, jobKey, {
                baseUrl: input.site.baseUrl,
                featureType: 'scrape_by_url',
                includeRaw: input.includeRaw,
                sourceUrl: rawUrl,
                position: index + 1,
            });

            if (!(await state.finalizePush(jobKey, input.maxItems))) return false;
            await ctx.pushData(record);
            return true;
        } catch (error) {
            if (error instanceof SeekApiError && error.statusCode === 404) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
            } else {
                ctx.log.warning('Could not load this job — skipping');
            }
            return false;
        }
    });

    const pushed = results.filter(Boolean).length;
    ctx.log.info(LogMessages.scrapeByUrlComplete(pushed));
}