/**
 * Scrape-by-URL feature: full profile rows for explicit business URLs.
 */
import type { ActorInput, BusinessRecord, DatasetRecord, RunContext } from '../types.js';
import type { TlClient } from '../utils/truelocalClient.js';
import type { RunState } from '../utils/runState.js';
import { absoluteUrl, decodeEntities, extractBusinessId, parseProfileHtml, mergeRecord } from '../utils/parse.js';
import { LogMessages, safeErrorMessage } from '../utils/actorLog.js';

export async function runScrapeByUrlFeature(
    input: ActorInput,
    client: TlClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('Profile URLs enabled but the URL list is empty.');
        return;
    }

    const maxReviews = input.enableReviews === true ? (input.maxReviewsPerBusiness ?? 10) : 0;

    for (const raw of urls) {
        if (!state.canContinue()) break;
        const profileUrl = absoluteUrl(raw.trim());
        if (!/truelocal\.com\.au/i.test(profileUrl)) {
            ctx.log.warning('Skipping a URL that is not a supported profile link.');
            continue;
        }
        try {
            const html = await client.fetchPage(profileUrl, { maxSessions: 2, settleMs: 4000 });
            const details = parseProfileHtml(html, maxReviews);
            const titleName = /<title[^>]*>([^<|]+)/i.exec(html)?.[1]?.trim().split('|')[0]?.trim();
            const name = details.name || (titleName ? decodeEntities(titleName.replace(/\s*-\s*\w.*$/, '').trim()) : '') || 'Unknown';
            let rec: BusinessRecord = {
                type: 'business',
                platform: 'truelocal',
                featureType: 'scrape_by_url',
                businessId: extractBusinessId(profileUrl),
                name,
                profileUrl,
                detailsFetched: true,
                scrapedAt: new Date().toISOString(),
            };
            rec = mergeRecord(rec, details, maxReviews || 10);
            if (maxReviews > 0 && details.reviews?.length) {
                rec.reviews = details.reviews;
                rec.reviewsReturned = details.reviews.length;
            }
            if (!rec.name || rec.name === 'Unknown') continue;
            const key = rec.businessId || rec.profileUrl;
            const slot = state.claimSlot(key);
            if (slot !== 'push') continue;
            ctx.log.info(LogMessages.urlLoaded(rec.name));
            await ctx.pushData(rec as DatasetRecord, key);
        } catch (e) {
            ctx.log.warning(LogMessages.urlFailed());
            ctx.log.warning(safeErrorMessage(e));
        }
    }
}
