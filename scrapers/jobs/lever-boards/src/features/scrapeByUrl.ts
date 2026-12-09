import { mapBoardJob } from '../parsers/job.js';
import type { LeverBoardJob, NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, DETAIL_CONCURRENCY } from '../utils/concurrency.js';
import { isLeverJobUrl, parseBoardJobUrl, type LeverClient } from '../utils/leverClient.js';
import type { RunState } from '../utils/runState.js';
import { safeDetailsMessage } from '../utils/safeLog.js';

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: LeverClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    ctx.log.info(LogMessages.urlBatchStart(input.jobUrls.length));

    const results = await mapWithConcurrency(input.jobUrls, DETAIL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(input.maxItems))) return false;

        if (!isLeverJobUrl(rawUrl)) {
            ctx.log.warning(LogMessages.unsupportedJobUrl);
            return false;
        }

        const parsed = parseBoardJobUrl(rawUrl);
        if (!parsed) {
            ctx.log.warning(LogMessages.invalidJobUrl);
            return false;
        }
        if (await state.hasKey(`url::${parsed.companySlug}::${parsed.jobId}`)) return false;

        try {
            const detail = await client.fetchJobDetail(parsed.companySlug, parsed.jobId);
            const sourceUrl = `https://jobs.lever.co/${parsed.companySlug}/${parsed.jobId}`;
            if (!detail) {
                ctx.log.warning(safeDetailsMessage());
                return false;
            }

            const job: LeverBoardJob = detail;
            let companyName: string | null = null;
            try {
                companyName = await client.fetchCompanyName(parsed.companySlug);
            } catch {
                /* rows still export with a null company — never drop */
            }
            const record = mapBoardJob(companyName ? { ...job, company: companyName } : job, {
                featureType: 'scrape_by_url',
                sourceUrl,
                position: index + 1,
                detailsFetched: true,
            });
            if (!record) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            return ctx.pushData(record, `url::${parsed.companySlug}::${parsed.jobId}`);
        } catch {
            ctx.log.warning(LogMessages.jobLoadFailed);
            return false;
        }
    });

    const pushed = results.filter(Boolean).length;
    ctx.log.info(LogMessages.scrapeByUrlComplete(pushed));
}
