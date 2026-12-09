import { mapFeedJob } from '../parsers/job.js';
import type { NormalizedInput, RunContext, WwrFeedJob } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency, DETAIL_CONCURRENCY } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeDetailsMessage } from '../utils/safeLog.js';
import type { WwrClient } from '../utils/wwrClient.js';

const WWR_URL_RE = /weworkremotely\.com/i;

export function normalizeWwrUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed.split('?')[0];
    if (trimmed.startsWith('/')) return `https://weworkremotely.com${trimmed}`;
    return `https://weworkremotely.com/${trimmed}`;
}

function slugFromUrl(url: string): string {
    try {
        const path = new URL(url).pathname;
        return decodeURIComponent(path.split('/').filter(Boolean).pop() ?? '').toLowerCase();
    } catch {
        return '';
    }
}

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: WwrClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    ctx.log.info(LogMessages.urlBatchStart(input.jobUrls.length));

    const results = await mapWithConcurrency(input.jobUrls, DETAIL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return false;

        if (!WWR_URL_RE.test(rawUrl) && !rawUrl.trim().startsWith('/')) {
            ctx.log.warning(LogMessages.unsupportedJobUrl);
            return false;
        }

        const sourceUrl = normalizeWwrUrl(rawUrl);
        const slug = slugFromUrl(sourceUrl);
        if (!slug) {
            ctx.log.warning(LogMessages.invalidJobUrl);
            return false;
        }
        if (await state.hasKey(`url::${slug}`)) return false;

        try {
            const detail = await client.fetchJobDetail(sourceUrl);
            const titleFromSlug = slug.replace(/-/g, ' ');
            const feedJob: WwrFeedJob = {
                jobId: slug,
                slug,
                title: titleFromSlug || null,
                company: null,
                location: detail?.location ?? null,
                category: null,
                jobType: detail?.jobType ?? null,
                tags: detail?.tags ?? [],
                jobUrl: sourceUrl,
                companyUrl: detail?.companyUrl ?? null,
                companyLogo: detail?.companyLogo ?? null,
                descriptionHtml: detail?.descriptionHtml ?? null,
                descriptionText: detail?.descriptionText ?? null,
                postedAt: null,
                sourceCategory: null,
            };

            if (!detail) {
                ctx.log.warning(safeDetailsMessage());
            }

            const record = mapFeedJob(feedJob, {
                featureType: 'scrape_by_url',
                sourceUrl,
                position: index + 1,
                detailsFetched: Boolean(detail),
            });
            if (!record) {
                ctx.log.warning(LogMessages.jobListingUnavailable(null));
                return false;
            }

            const pushed = await ctx.pushData(record, `url::${slug}`);
            return pushed;
        } catch {
            ctx.log.warning(LogMessages.jobLoadFailed);
            return false;
        }
    });

    const pushed = results.filter(Boolean).length;
    ctx.log.info(LogMessages.scrapeByUrlComplete(pushed));
}
