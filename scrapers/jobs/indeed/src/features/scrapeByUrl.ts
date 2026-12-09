import { jobFromDetailHtml } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { IndeedApiError } from '../utils/indeedClient.js';
import type { IndeedClient } from '../utils/indeedClient.js';
import { isIndeedUrl, parseJobKey } from '../utils/url.js';
import type { JobRunState } from '../utils/runState.js';

/** Process multiple job links in parallel. */
export const JOB_URL_CONCURRENCY = 4;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: IndeedClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.parallelUrlStart(input.jobUrls.length, JOB_URL_CONCURRENCY));

    const results = await mapWithConcurrency(input.jobUrls, JOB_URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        const jobKey = parseJobKey(rawUrl);
        if (!jobKey) {
            ctx.log.warning(`Could not read this job link — skipping: ${rawUrl}`);
            return false;
        }

        if (!isIndeedUrl(rawUrl) && !/^[a-f0-9]{16}$/i.test(rawUrl.trim())) {
            ctx.log.warning(`This link does not look like an Indeed job page — skipping: ${rawUrl}`);
            return false;
        }

        if (await state.hasJobKey(jobKey)) return false;

        try {
            const html = await client.fetchJobDetail(jobKey);
            const record = jobFromDetailHtml(html, jobKey, {
                baseUrl: input.baseUrl,
                featureType: 'scrape_by_url',
                includeRaw: input.includeRaw,
                sourceUrl: rawUrl,
                position: index + 1,
            });
            if (!(await state.finalizePush(jobKey, input.maxItems))) return false;
            await ctx.pushData(record);
            return true;
        } catch (error) {
            if (error instanceof IndeedApiError && error.statusCode === 404) {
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