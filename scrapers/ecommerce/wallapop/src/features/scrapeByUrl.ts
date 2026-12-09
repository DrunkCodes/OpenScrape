import type { ActorInput, RunContext } from '../types.js';
import type { WallapopClient } from '../utils/wallapopClient.js';
import { mapListingDetail, mapClosetItem, s } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'user' | 'search' | 'category' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (/\/item\/[a-z0-9-]+-[0-9]+/i.test(u) || u.includes('/item/')) return 'listing';
    if (u.includes('/user/')) return 'user';
    if (u.includes('/search') || u.includes('keywords=') || u.includes('query=')) return 'search';
    if (u.includes('/c/') || u.includes('category_id=')) return 'category';
    return 'unknown';
}

function extractItemSlug(url: string): string | null {
    const m = url.match(/\/item\/([a-z0-9-]+-[0-9]+)/i) ?? url.match(/\/item\/([A-Za-z0-9-]+)/);
    return m ? m[1] : null;
}

function extractUserHandle(url: string): string | null {
    const m = url.match(/\/user\/([A-Za-z0-9._-]+)/);
    return m ? m[1] : null;
}

export async function runScrapeByUrl(
    input: ActorInput, client: WallapopClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const slug = extractItemSlug(rawUrl);
                if (!slug) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const detail = await client.getItemDetail(slug);
                if (!detail.core) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const record = mapListingDetail(detail.core, detail.page, detail.sellerPage, rawUrl);
                // Surface as scrape_by_url with the page type attached
                const ok = await ctx.pushData({
                    ...record,
                    featureType: 'scrape_by_url',
                    pageType: 'listing',
                    data: {},
                } as never, `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'user') {
                const handle = extractUserHandle(rawUrl);
                if (!handle) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const userId = await client.resolveUserId(handle);
                if (!userId) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const result = await client.getUserItems(userId);
                if (!result.items.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const item of result.items) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = { ...mapClosetItem(item, handle, position), featureType: 'scrape_by_url' as const, pageType: 'user', url: rawUrl, data: {} };
                    const ok = await ctx.pushData(rec as never, `url:${rawUrl}:${rec.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / category / unknown → catalog feed extraction.
            // Convert a human URL to the catalog feed when needed.
            const feedUrl = toFeedUrl(rawUrl);
            const result = feedUrl
                ? await client.fetchCatalogByUrl(feedUrl)
                : { items: [], moreAvailable: false };
            if (!result.items.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const item of result.items) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const rec = mapCatalogItemForUrl(item, rawUrl, kind, position);
                const ok = await ctx.pushData(rec as never, `url:${rawUrl}:${rec.item_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
        void index;
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

function mapCatalogItemForUrl(item: Record<string, unknown>, url: string, kind: PageKind, position: number) {
    const id = s(item.id);
    const priceRec = item.price as Record<string, unknown> | undefined;
    const cash = priceRec?.cash as Record<string, unknown> | undefined;
    const ta = item.type_attributes as Record<string, unknown> | undefined;
    const attrs = (k: string): string | null => {
        const a = ta?.[k] as Record<string, unknown> | undefined;
        return (typeof a?.text === 'string' && a.text) ? a.text : (typeof a?.value === 'string' ? a.value : null);
    };
    const flags = item.flags as Record<string, unknown> | undefined;
    const reserved = item.reserved as Record<string, unknown> | undefined;
    return {
        featureType: 'scrape_by_url' as const,
        scrapedAt: new Date().toISOString(),
        url,
        pageType: kind,
        item_id: id,
        title: s(item.title),
        current_price: typeof (cash?.amount ?? priceRec?.amount ?? item.price) === 'number'
            ? Number(cash?.amount ?? priceRec?.amount ?? item.price)
            : null,
        original_price: null,
        brand: attrs('brand'),
        size: attrs('size'),
        likes_count: null,
        seller_username: s(item.user_id),
        is_sold: flags?.sold === true || item.deprecated === true,
        is_reserved: flags?.reserved === true || reserved?.flag === true,
        position,
        data: {},
    };
}

/** Map a human-facing Wallapop URL to its catalog feed form. */
function toFeedUrl(url: string): string | null {
    try {
        const u = new URL(url);
        if (!/wallapop\.com$/i.test(u.hostname.replace(/^www\./i, '')) && !u.hostname.endsWith('.wallapop.com')) return null;
        const params = u.searchParams;
        const keywords = params.get('keywords') ?? params.get('query');
        if (u.pathname.includes('/search') || (keywords && u.pathname === '/' )) {
            const p = new URLSearchParams({
                keywords: keywords ?? '',
                section_type: 'organic_search_results',
                source: 'web',
                filters_source: 'deck',
                types: 'item',
            });
            const lat = params.get('latitude');
            const lon = params.get('longitude');
            if (lat && lon) {
                p.set('latitude', lat);
                p.set('longitude', lon);
            }
            const orderBy = params.get('order_by');
            if (orderBy) p.set('order_by', orderBy);
            return `https://api.wallapop.com/api/v3/search/section?${p.toString()}`;
        }
        // Category or arbitrary feed URLs are passed through unchanged.
        if (u.pathname.includes('/api/')) return url;
        return null;
    } catch {
        return null;
    }
}
