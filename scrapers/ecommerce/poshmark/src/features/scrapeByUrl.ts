import type { ActorInput, RunContext } from '../types.js';
import type { PoshmarkClient } from '../utils/poshmarkClient.js';
import { mapUrlScrape, mapListingDetailFromState, s } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'closet' | 'search' | 'category' | 'brand' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/listing/') || u.includes('/product/')) return 'listing';
    if (u.includes('/closet/')) return 'closet';
    if (u.includes('/search') || u.includes('query=')) return 'search';
    if (u.includes('/brand/')) return 'brand';
    if (u.includes('/category/') || u.includes('/marketplace') || u.includes('/shop/')) return 'category';
    return 'unknown';
}

function extractUsernameFromClosetUrl(url: string): string | null {
    const m = url.match(/\/closet\/([A-Za-z0-9_.-]+)/);
    return m ? m[1] : null;
}

function extractListingIdFromUrl(url: string): string | null {
    // Poshmark listing URLs end with the hex ID after the final dash
    const m = url.match(/-([0-9a-f]{24})(?:[/?#]|$)/i);
    return m ? m[1] : null;
}

export async function runScrapeByUrl(
    input: ActorInput, client: PoshmarkClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const stateData = await client.getListingStateData(rawUrl);
                if (stateData) {
                    const record = mapListingDetailFromState(
                        stateData.listingDetails, stateData.listerData, stateData.presentationDetails, rawUrl,
                    );
                    // Surface as scrape_by_url with the full listing payload attached
                    const ok = await ctx.pushData({
                        ...record,
                        featureType: 'scrape_by_url',
                        pageType: 'listing',
                        data: {},
                    }, `url:${rawUrl}`);
                    if (!ok) return;
                    return;
                }
                const id = extractListingIdFromUrl(rawUrl);
                const data = id ? await client.getListingDetail(id) : null;
                if (!data) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const ok = await ctx.pushData(mapUrlScrape(data, rawUrl), `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'closet') {
                const username = extractUsernameFromClosetUrl(rawUrl);
                if (!username) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const result = await client.getClosetListings(username, {});
                if (!result.listings.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const item of result.listings) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = mapClosetItemForUrl(item, username, rawUrl);
                    const ok = await ctx.pushData(rec, `url:${rawUrl}:${rec.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / category / brand / unknown → catalog page extraction
            const result = await client.fetchCatalogPage(rawUrl);
            if (!result.listings.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const item of result.listings) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const rec = mapCatalogItemForUrl(item, rawUrl, kind);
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

/* Localized mappers keeping the scrape_by_url featureType and pageType */

function mapClosetItemForUrl(item: Record<string, unknown>, username: string, url: string) {
    const rec = mapCatalogBase(item, url);
    return { ...rec, pageType: 'closet' as const, data: {}, seller_username: username };
}

function mapCatalogItemForUrl(item: Record<string, unknown>, url: string, kind: PageKind) {
    const rec = mapCatalogBase(item, url);
    return { ...rec, pageType: kind, data: {} };
}

function mapCatalogBase(item: Record<string, unknown>, url: string) {
    const id = s(item.id) || s(item.listing_id);
    return {
        featureType: 'scrape_by_url' as const,
        scrapedAt: new Date().toISOString(),
        url,
        pageType: 'listing' as const,
        item_id: id,
        title: s(item.title) || s(item.description)?.split('\n')[0]?.trim()?.slice(0, 180) || null,
        current_price: typeof item.price === 'number'
            ? item.price
            : (s(item.price) ? Number.parseFloat(String(item.price).replace(/[^0-9.]/g, '')) : null),
        original_price: s(item.original_price)
            ? Number.parseFloat(String(item.original_price).replace(/[^0-9.]/g, ''))
            : (typeof item.original_price === 'number' ? item.original_price : null),
        brand: s(item.brand),
        size: s(item.size),
        likes_count: typeof item.num_likes === 'number' ? item.num_likes : null,
        seller_username: s((item.seller as Record<string, unknown> | undefined)?.username) ?? s(item.seller_username),
        data: {},
    };
}
