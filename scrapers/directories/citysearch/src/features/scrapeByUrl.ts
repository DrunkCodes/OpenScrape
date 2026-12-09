import type { ActorInput, BusinessRecord, RunContext } from '../types.js';
import type { CitysearchClient } from '../utils/citysearchClient.js';
import { businessIdFromUrl, toBusinessRecord, type ParsedBusiness } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichWithLeadDetails } from './leadDetails.js';

export function detectPageKind(url: string): 'business' | 'unknown' {
    const lower = url.toLowerCase();
    if (/\/profile\/(video\/)?\d+/i.test(lower)) return 'business';
    if (lower.includes('/results')) return 'unknown';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: CitysearchClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).filter(Boolean);
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }

    const enrichLead = input.enrichLeadDetails === true;
    ctx.log.info(LogMessages.scrapeStart(urls.length));
    const before = await state.getTotalPushed();

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        if (!/^https?:\/\//i.test(rawUrl)) {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
            return;
        }

        try {
            const businessId = businessIdFromUrl(rawUrl);
            if (!businessId) {
                ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                return;
            }
            const outcome = await client.getBusinessDetail(rawUrl);
            if (!outcome.business) {
                ctx.log.warning(outcome.blocked || outcome.failed ? LogMessages.scrapeFailed(rawUrl) : LogMessages.scrapeMissing(rawUrl));
                return;
            }
            let record: BusinessRecord = toBusinessRecord(outcome.business as ParsedBusiness, {
                featureType: 'scrape_by_url',
                detailsFetched: true,
            });
            if (enrichLead) {
                record = await enrichWithLeadDetails(record, client, {
                    maxSitePages: input.leadDetailsSiteLookups ?? 3,
                });
            }
            await ctx.pushData(record, `url:${rawUrl}`);
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone((await state.getTotalPushed()) - before));
}
