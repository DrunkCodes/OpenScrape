import type { ActorInput, RunContext } from '../types.js';
import type { MerchantCircleClient } from '../utils/merchantcircleClient.js';
import { mapSearchCard, mapBusinessProfile, mapUrlScrape, mapReview } from '../utils/mapping.js';
import { parseSearchCards, parseBusinessProfile, parseReviews } from '../utils/merchantcircleClient.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

function detectPageKind(url: string, html: string): 'search' | 'hub' | 'business' | 'unknown' {
    const u = url.toLowerCase();
    if (u.includes('/search')) return 'search';
    if (html.includes('company-item')) return 'hub';
    if (html.includes('merchantcircle')) return 'business';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: ActorInput, client: MerchantCircleClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    let saved = 0;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const { html } = await client.fetchPageKind(rawUrl);
            if (!html) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            const kind = detectPageKind(rawUrl, html);

            if (kind === 'search' || kind === 'hub') {
                const cards = parseSearchCards(html);
                if (!cards.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const card of cards) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = mapSearchCard(card, position);
                    const ok = await ctx.pushData(
                        { ...rec, featureType: 'scrape_by_url', pageType: kind, data: {} } as never,
                        `url:${rawUrl}:${rec.business_id ?? position}`,
                    );
                    if (!ok) return;
                    saved += 1;
                }
                return;
            }

            if (kind === 'business') {
                const profile = parseBusinessProfile(html, rawUrl);
                if (!profile) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const detail = mapBusinessProfile(profile);
                const ok = await ctx.pushData(mapUrlScrape(profile, detail.business_url, 'business'), `url:${rawUrl}`);
                if (ok) saved += 1;
                // Also surface up to 5 reviews found on the same page — cheap, same card
                const reviews = parseReviews(html).slice(0, 5);
                let position = 0;
                for (const item of reviews) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const okReview = await ctx.pushData(
                        mapReview(item, { business_id: detail.business_id, business_url: detail.business_url, business_name: detail.business_name }, position),
                        `url:${rawUrl}:review:${position}`,
                    );
                    if (!okReview) return;
                    saved += 1;
                }
                return;
            }

            ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });
    void mapUrlScrape;
    ctx.log.info(LogMessages.scrapeDone(saved));
}
