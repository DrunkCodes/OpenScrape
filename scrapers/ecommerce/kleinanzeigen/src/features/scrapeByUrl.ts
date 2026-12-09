import type { ActorInput, RunContext } from '../types.js';
import type { KleinanzeigenClient } from '../utils/kleinanzeigenClient.js';
import { mapDetailRecord, mapUrlScrape, mapClosetCard } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'seller' | 'search' | 'category' | 'unknown';

export function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/s-anzeige/')) return 'listing';
    if (u.includes('bestandsliste')) return 'seller';
    if (u.includes('s-suchanfrage') || u.includes('keywords=')) return 'search';
    if (/\/s-[a-z0-9-]+\/[^/]*\/k\d/.test(u) || /\/s-[a-z0-9-]+\/k\d/.test(u)) return 'category';
    return 'unknown';
}

function extractSellerIdFromUrl(url: string): string | null {
    return url.match(/userId=(\d+)/)?.[1] ?? null;
}

export async function runScrapeByUrl(
    input: ActorInput, client: KleinanzeigenClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const detail = await client.fetchListingDetail(rawUrl);
                if (!detail) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const base = mapDetailRecord(detail, rawUrl);
                const ok = await ctx.pushData({
                    ...base,
                    featureType: 'scrape_by_url' as const,
                    pageType: 'listing',
                    position: 1,
                    data: {},
                }, `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'seller') {
                const sellerId = extractSellerIdFromUrl(rawUrl);
                if (!sellerId) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const result = await client.fetchSellerInventory(rawUrl);
                if (!result.cards.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const sellerName = result.seller?.sellerName ?? sellerId;
                let position = 0;
                for (const card of result.cards) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = mapClosetCard(card, sellerName, position);
                    const ok = await ctx.pushData({
                        ...rec,
                        featureType: 'scrape_by_url' as const,
                        pageType: 'seller',
                        data: {},
                    }, `url:${rawUrl}:${rec.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / category / unknown → catalog page extraction
            const result = await client.fetchCatalog(rawUrl);
            if (!result.cards.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const card of result.cards) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const rec = mapUrlScrape(card, rawUrl, kind, position);
                const ok = await ctx.pushData(rec, `url:${rawUrl}:${rec.item_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
        void index;
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
