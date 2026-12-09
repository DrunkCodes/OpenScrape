import type { ActorInput, RunContext, UrlScrapeRecord } from '../types.js';
import type { OfferUpClient } from '../utils/offerupClient.js';
import { mapCardToUrlRecord, mapDetailToUrlRecord, mapSellerListing } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export type PageKind = 'listing' | 'seller' | 'search' | 'category' | 'unknown';

export function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/item/detail/')) return 'listing';
    if (u.includes('/profile/')) return 'seller';
    if (u.includes('/search')) return 'search';
    if (u.includes('/c/') || u.includes('/explore/')) return 'category';
    return 'unknown';
}

/** Seller id from a profile URL, or a bare numeric id. */
export function extractSellerId(url: string): string | null {
    const fromUrl = url.match(/\/profile\/([A-Za-z0-9-]+)/);
    if (fromUrl) return fromUrl[1];
    if (/^\d{4,}$/.test(url.trim())) return url.trim();
    return null;
}

/** Listing id from an item URL, or a bare listing id. */
function extractItemId(url: string): string | null {
    const fromUrl = url.match(/\/item\/detail\/([A-Za-z0-9-]+)/);
    if (fromUrl) return fromUrl[1];
    if (/^[A-Za-z0-9-]{6,}$/.test(url.trim()) && !url.trim().includes('/')) return url.trim();
    return null;
}

function sellerListingToUrlRecord(
    listing: Record<string, unknown>,
    sellerId: string,
    pageUrl: string,
    position: number,
): UrlScrapeRecord {
    const base = mapSellerListing(listing, sellerId, position);
    return {
        featureType: 'scrape_by_url',
        scrapedAt: base.scrapedAt,
        url: pageUrl,
        pageType: 'seller',
        item_id: base.item_id,
        item_url: base.item_url,
        title: base.title,
        description: base.description,
        main_image_url: base.main_image_url,
        current_price: base.current_price,
        original_price: base.original_price,
        currency: base.currency,
        condition: base.condition,
        brand: base.brand,
        size: base.size,
        local_area: base.local_area,
        seller_id: sellerId,
        seller_username: null,
        views_count: base.views_count,
        position,
        data: { status: base.status },
    };
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: OfferUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const listingId = extractItemId(rawUrl);
                if (!listingId) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const raw = await client.getListingDetail(listingId);
                if (!raw) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const record = mapDetailToUrlRecord(raw, rawUrl, 'listing');
                await ctx.pushData(record, `url:${rawUrl}`);
                return;
            }

            if (kind === 'seller') {
                const sellerId = extractSellerId(rawUrl);
                if (!sellerId) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const result = await client.getSellerListings(sellerId, 60);
                if (result.failed || !result.listings.length) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                let position = 0;
                for (const listing of result.listings) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const record = sellerListingToUrlRecord(listing, sellerId, rawUrl, position);
                    const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / category / unknown → catalog page
            const pageType: PageKind = kind === 'search' ? 'search' : kind === 'category' ? 'category' : 'search';
            const result = await client.collectCatalogPage(rawUrl);
            if (!result.listings.length) {
                ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                return;
            }
            let position = 0;
            for (const card of result.listings) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapCardToUrlRecord(card, rawUrl, pageType, position);
                const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
