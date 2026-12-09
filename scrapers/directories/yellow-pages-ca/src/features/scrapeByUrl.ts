/**
 * Scrape By URL — accepts a search results page (one row per business on that
 * page) or a business page (one complete record).
 */
import type { NormalizedInput, RunContext } from '../types.js';
import type { YellowPagesCaClient } from '../utils/yellowPagesCaClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseBusinessPage, parseSearchPage } from '../utils/parse.js';
import { applyWebsiteContacts, buildReviewRecords, buildUrlScrapeRecord } from '../utils/mapping.js';
import { loadWebsiteContacts } from '../utils/profileLoader.js';
import { classifyListingUrl, extractListingId } from '../utils/slugs.js';

export async function runScrapeByUrlFeature(
    input: NormalizedInput,
    client: YellowPagesCaClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls.filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeMissing('—'));
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    for (const raw of urls) {
        if (!(await state.canContinue(maxItems))) return;
        const url = raw.trim();
        const kind = classifyListingUrl(url);
        if (!kind) {
            ctx.log.warning(LogMessages.scrapeMissing(url));
            continue;
        }

        try {
            const res = await client.fetchHtml(url);
            if (!res.ok || !res.body) {
                ctx.log.warning(LogMessages.scrapeFailed(url));
                continue;
            }
            const finalUrl = res.finalUrl || url;

            if (kind === 'business') {
                const profile = parseBusinessPage(res.body, finalUrl);
                const record = buildUrlScrapeRecord(finalUrl, 'business', profile);
                if (input.enableLeadDetails && record.website) {
                    applyWebsiteContacts(record, await loadWebsiteContacts(client, record.website));
                }
                const identity = extractListingId(finalUrl) ?? finalUrl;
                if (!(await ctx.pushData(record, `url:${identity}`))) return;

                if (input.enableReviews && profile.reviews.length) {
                    const reviews = buildReviewRecords(finalUrl, profile, input.maxReviewsPerBusiness);
                    for (const [index, review] of reviews.entries()) {
                        if (!(await state.canContinue(maxItems))) return;
                        if (!(await ctx.pushData(review, `review:url:${identity}:${index + 1}`))) return;
                    }
                    ctx.log.info(LogMessages.reviewsDone(reviews.length));
                }
                continue;
            }

            const { businesses } = parseSearchPage(res.body);
            if (!businesses.length) {
                ctx.log.warning(LogMessages.scrapeMissing(url));
                continue;
            }

            for (const card of businesses) {
                if (!(await state.canContinue(maxItems))) return;
                const record = buildUrlScrapeRecord(finalUrl, 'search', card);
                const identity = card.listingId ?? card.listingUrl ?? card.name;
                if (!(await ctx.pushData(record, `url:search:${identity}`))) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    }

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
