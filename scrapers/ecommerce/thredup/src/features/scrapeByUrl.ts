import type { ActorInput, RunContext } from '../types.js';
import type { ThredUpClient, SearchFilters } from '../utils/thredupClient.js';
import {
    itemNumberFromUrl,
} from './listingDetails.js';
import { mapCoreForUrl, mapSearchItem, mapUrlScrapeFromDetail, mapUrlScrape } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'shop' | 'search' | 'brand' | 'category' | 'unknown';

const DEPARTMENT_SEGMENTS = new Set(['women', 'men', 'kids', 'girls', 'boys', 'baby', 'maternity', 'home', 'handbags', 'shoes']);

export function detectPageKind(url: string): PageKind {
    try {
        const parsed = new URL(url);
        const segments = parsed.pathname.split('/').filter(Boolean);
        if (segments[0] === 'product') return 'listing';
        if (segments[0] === 'shop' || segments[0] === 'u') return 'shop';
        if (segments[0] === 'search' || parsed.searchParams.has('search_text') || parsed.searchParams.has('query')) return 'search';
        if (segments.length >= 2 && DEPARTMENT_SEGMENTS.has(segments[0])) return 'brand';
        if (segments.length === 1 && DEPARTMENT_SEGMENTS.has(segments[0])) return 'category';
        return 'unknown';
    } catch {
        return 'unknown';
    }
}

function titleCaseSlug(slug: string): string {
    return slug
        .split('-')
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

/** Reads the marketplace's own shopper-facing search parameters. */
function filtersFromUrl(url: string): { query: string; filters: SearchFilters; sortBy?: string } {
    const parsed = new URL(url);
    const params = parsed.searchParams;
    const filters: SearchFilters = {};

    const query = (params.get('search_text') ?? params.get('query') ?? params.get('text') ?? params.get('q') ?? '').trim();
    const department = params.get('department_tags') ?? '';
    const brand = params.get('brand_name_tags') ?? '';
    const condition = params.get('condition') ?? '';
    const minPrice = Number.parseFloat(params.get('price[min]') ?? params.get('price_min') ?? '');
    const maxPrice = Number.parseFloat(params.get('price[max]') ?? params.get('price_max') ?? '');
    const minDiscount = Number.parseInt(params.get('user_promotion_discount_percent') ?? '', 10);
    const listedDays = Number.parseInt(params.get('listed_days') ?? '', 10);

    if (department) filters.department = department.split(',')[0];
    if (brand) filters.brand = titleCaseSlug(brand.split(',')[0]);
    if (condition) filters.condition = condition;
    if (Number.isFinite(minPrice)) filters.minPrice = minPrice;
    if (Number.isFinite(maxPrice)) filters.maxPrice = maxPrice;
    if (Number.isFinite(minDiscount)) filters.minDiscountPercent = minDiscount;
    if (Number.isFinite(listedDays)) filters.listedWithinDays = listedDays;
    if (params.get('clearance') === 'true') filters.onSale = true;
    if (params.get('luxe_brand') === 'true') filters.luxeOnly = true;

    // Brand / department paths carry their scope in the path, not the query
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments[0] && DEPARTMENT_SEGMENTS.has(segments[0])) filters.department = segments[0];
    if (segments[1]) filters.brand = titleCaseSlug(segments[1]);

    return { query, filters, sortBy: params.get('sort') ?? undefined };
}

function shopIdFromUrl(url: string): string | null {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    return segments[1] ?? null;
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: ThredUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    const pageLimit = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);

    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        if (index > 0) await jitterPause(150, 400);

        try {
            if (kind === 'listing') {
                const itemNumber = itemNumberFromUrl(rawUrl);
                if (!itemNumber) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const detail = await client.getListingDetail(itemNumber);
                if (!detail) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const ok = await ctx.pushData(mapUrlScrapeFromDetail(detail, rawUrl), `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'shop') {
                const sellerId = shopIdFromUrl(rawUrl);
                if (!sellerId) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const shop = await client.getSellerShopItems(sellerId, { tab: 'all', first: pageLimit });
                if (!shop.shop || !shop.listings.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const item of shop.listings) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const record = mapUrlScrape(item, rawUrl, 'shop', sellerId);
                    const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / brand / category / unknown → catalog page
            const { query, filters, sortBy } = filtersFromUrl(rawUrl);
            const pageType = kind === 'unknown' ? 'search' : kind;
            const result = await client.searchListings(query, {
                page: 1,
                pageSize: pageLimit,
                sortBy,
                filters,
            });
            if (!result.listings.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const item of result.listings) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapCoreForUrl(
                    mapSearchItem(item, position, query, result.totalCount) as unknown as Record<string, unknown>,
                    rawUrl,
                    pageType,
                );
                const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
