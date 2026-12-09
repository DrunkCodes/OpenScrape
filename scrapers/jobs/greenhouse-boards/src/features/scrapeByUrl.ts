import { mapBoardJob } from '../parsers/job.js';
import type { GreenhouseBoardJob, NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, DETAIL_CONCURRENCY } from '../utils/concurrency.js';
import { isGreenhouseJobUrl, parseBoardJobUrl, type GreenhouseClient } from '../utils/greenhouseClient.js';
import type { RunState } from '../utils/runState.js';
import { safeDetailsMessage } from '../utils/safeLog.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: GreenhouseClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    ctx.log.info(LogMessages.urlBatchStart(input.jobUrls.length));

    const results = await mapWithConcurrency(input.jobUrls, DETAIL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        if (!isGreenhouseJobUrl(rawUrl)) {
            ctx.log.warning(LogMessages.unsupportedJobUrl);
            return false;
        }

        const parsed = parseBoardJobUrl(rawUrl);
        if (!parsed) {
            ctx.log.warning(LogMessages.invalidJobUrl);
            return false;
        }
        if (await state.hasKey(`url::${parsed.boardToken}::${parsed.jobId}`)) return false;

        try {
            const detail = await client.fetchJobDetail(parsed.boardToken, parsed.jobId);
            const sourceUrl = `https://boards.greenhouse.io/${parsed.boardToken}/jobs/${parsed.jobId}`;
            if (!detail) {
                ctx.log.warning(safeDetailsMessage());
                return false;
            }

            const job: GreenhouseBoardJob = detail;
            const record = mapBoardJob(job, {
                featureType: 'scrape_by_url',
                sourceUrl,
                position: index + 1,
                detailsFetched: true,
            });
            if (!record) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            return ctx.pushData(record, `url::${parsed.boardToken}::${parsed.jobId}`);
        } catch {
            ctx.log.warning(LogMessages.jobLoadFailed);
            return false;
        }
    });

    const pushed = results.filter(Boolean).length;
    ctx.log.info(LogMessages.scrapeByUrlComplete(pushed));
}
