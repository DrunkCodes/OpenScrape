import type { ActorInput, BusinessRecord, RunContext } from '../types.js';
import type { SuperpagesClient } from '../utils/superpagesClient.js';
import { parseBusinessDetail, parseSearchResults, toBusinessRecord, type ParsedBusiness } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichWithLeadDetails } from './leadDetails.js';

type PageKind = 'business' | 'search' | 'category' | 'unknown';

export function detectPageKind(url: string): PageKind {
    const lower = url.toLowerCase();
    if (lower.includes('/bpp/') || lower.includes('/mip/') || lower.includes('/biz/') || lower.includes('/store/')) return 'business';
    if (lower.includes('/search')) return 'search';
    if (/superpages\.com\/[^/]+\/[^/?#]+$/.test(lower) || lower.includes('/category/')) return 'category';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: SuperpagesClient,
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
        const kind = detectPageKind(rawUrl);

        try {
            if (kind === 'business') {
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
                return;
            }

            // Search and category pages use the same results layout.
            const page = await client.fetchPage(rawUrl, { referer: 'https://www.superpages.com/' });
            if (!page.ok || !page.body) {
                ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
                return;
            }

            const parsed = parseSearchResults(page.body, { includeSponsored: input.searchIncludeSponsored === true });
            if (!parsed.businesses.length) {
                const single = parseBusinessDetail(page.body, rawUrl);
                if (single.businessName) {
                    let record: BusinessRecord = toBusinessRecord(single, {
                        featureType: 'scrape_by_url',
                        detailsFetched: true,
                    });
                    if (enrichLead) {
                        record = await enrichWithLeadDetails(record, client, {
                            maxSitePages: input.leadDetailsSiteLookups ?? 3,
                        });
                    }
                    await ctx.pushData(record, `url:${rawUrl}`);
                    return;
                }
                ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                return;
            }

            let position = 0;
            for (const business of parsed.businesses) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                let record = toBusinessRecord(business, {
                    featureType: 'scrape_by_url',
                    position,
                });
                if (enrichLead) {
                    record = await enrichWithLeadDetails(record, client, {
                        maxSitePages: input.leadDetailsSiteLookups ?? 3,
                    });
                }
                const ok = await ctx.pushData(record, `url:${rawUrl}:${record.business_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone((await state.getTotalPushed()) - before));
}
