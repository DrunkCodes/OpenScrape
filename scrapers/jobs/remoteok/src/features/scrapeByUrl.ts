import { mapApiJob, mapJobPageHtml } from '../parsers/job.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { RemoteOkApiError, type RemoteOkClient } from '../utils/remoteOkClient.js';
import type { JobRunState } from '../utils/runState.js';
import { isRemoteOkUrl, normalizeRemoteOkUrl, parseJobId } from '../utils/url.js';

export const JOB_URL_CONCURRENCY = 4;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: RemoteOkClient,
    ctx: RunContext,
    state: JobRunState,
): Promise<void> {
    ctx.log.info(LogMessages.urlBatchStart(input.jobUrls.length));

    const results = await mapWithConcurrency(input.jobUrls, JOB_URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        const jobId = parseJobId(rawUrl);
        if (!jobId) {
            ctx.log.warning(LogMessages.invalidJobUrl);
            return false;
        }

        if (!isRemoteOkUrl(rawUrl) && !/^\d+$/.test(rawUrl.trim())) {
            ctx.log.warning(LogMessages.unsupportedJobUrl);
            return false;
        }

        if (await state.hasJobKey(jobId)) return false;

        const sourceUrl = normalizeRemoteOkUrl(rawUrl);

        try {
            let record = null;

            const { jobs } = await client.fetchJobs();
            const apiHit = jobs.find((job) => String(job.id) === jobId);
            if (apiHit) {
                record = mapApiJob(apiHit, {
                    featureType: 'scrape_by_url',
                    sourceUrl,
                    position: index + 1,
                    includeRaw: input.includeRaw,
                });
            }

            if (!record) {
                const html = await client.fetchJobPage(sourceUrl);
                record = mapJobPageHtml(html, jobId, {
                    featureType: 'scrape_by_url',
                    sourceUrl,
                    position: index + 1,
                    includeRaw: input.includeRaw,
                });
            }

            if (!record) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            if (!(await state.finalizePush(jobId, input.maxItems))) return false;
            await ctx.pushData(record);
            return true;
        } catch (error) {
            if (error instanceof RemoteOkApiError && error.statusCode === 404) {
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