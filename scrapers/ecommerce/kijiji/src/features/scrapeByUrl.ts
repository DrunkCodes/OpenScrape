import type { ActorInput, RunContext } from '../types.js';
import { KijijiClient } from '../utils/kijijiClient.js';
import { mapUrlScrape, mapSellerListing, s } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'seller' | 'search' | 'category' | 'unknown';

const KIJIJI_URL_RE = /kijiji\.ca/i;

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (/\/v-/.test(u) || /\/\d{6,}(?:[/?#]|$)/.test(u)) return 'listing';
    if (/\/o-profile\/\d+/.test(u) || /\/o-poster\/\d+/.test(u)) return 'seller';
    if (/\/b-/.test(u) || /[?&]q=/.test(u)) return 'search';
    if (/\/c\d+l\d+/.test(u)) return 'category';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: ActorInput, client: KijijiClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (!KIJIJI_URL_RE.test(rawUrl)) {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
            return;
        }
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const id = KijijiClient.extractListingId(rawUrl);
                if (!id) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const data = await client.getListingDetail(id);
                if (!data) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const ok = await ctx.pushData(mapUrlScrape(data, rawUrl, 'listing'), `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            // search / category / seller / unknown → structured catalog page
            const pageLimit = 40;
            const { listings, totalCount } = await client.fetchCatalogPageByUrl(rawUrl, pageLimit, 0);
            let rows = listings;

            if (!rows.length && kind === 'seller') {
                // Seller pages: fall back to the seller's own inventory feed
                const sellerId = KijijiClient.extractSellerId(rawUrl);
                if (sellerId) rows = await client.getSellerListings(sellerId, pageLimit, 0);
            }

            if (!rows.length) {
                // Embedded page-state fallback
                rows = await client.getStateListings(rawUrl);
            }

            if (!rows.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            ctx.log.info(`URL ${rawUrl}: ${rows.length} item(s)${totalCount != null ? ` (${totalCount} total)` : ''}`);

            let position = 0;
            for (const item of rows) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const sellerId = s((item.posterInfo as Record<string, unknown> | undefined)?.posterId)
                    ?? KijijiClient.extractSellerId(rawUrl)
                    ?? '';
                const rec = kind === 'seller'
                    ? { ...mapSellerListing(item, sellerId, position), featureType: 'scrape_by_url' as const, pageType: 'seller', scrapedAt: new Date().toISOString() }
                    : mapUrlScrape(item, rawUrl, kind === 'unknown' ? 'search' : kind);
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
