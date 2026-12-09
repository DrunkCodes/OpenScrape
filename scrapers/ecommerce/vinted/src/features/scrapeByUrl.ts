import type { ActorInput, RunContext, UrlScrapeRecord } from '../types.js';
import type { VintedClient } from '../utils/vintedClient.js';
import {
    mapDetailForUrl,
    mapCatalogCardForUrl,
    nowIso,
} from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import {
    extractItemId,
    extractMemberId,
    parseMoney,
    resolveMarket,
} from '../utils/vintedClient.js';

type PageKind = 'listing' | 'wardrobe' | 'search' | 'brand' | 'category' | 'unknown';

function isVintedUrl(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return /(^|\.)vinted\.[a-z.]+$/.test(host);
    } catch {
        return false;
    }
}

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (/\/items\/\d+/.test(u)) return 'listing';
    if (/\/member\/\d+/.test(u)) return 'wardrobe';
    if (u.includes('search_text=') || u.includes('/catalog?')) return 'search';
    if (u.includes('/brand/')) return 'brand';
    if (u.includes('/catalog/') || u.includes('/catalog')) return 'category';
    return 'unknown';
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: VintedClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    const market = resolveMarket(input.country);
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        if (!isVintedUrl(rawUrl)) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }

        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const detail = await client.getItemDetail(rawUrl);
                if (!detail) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const record = mapDetailForUrl(detail.fields, detail.url, 'listing', market);
                const ok = await ctx.pushData(record, `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'wardrobe') {
                const userId = extractMemberId(rawUrl);
                if (!userId) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const result = await client.getWardrobe(userId, { page: 1, perPage: 20 });
                if (!result.items.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const item of result.items) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const record = mapWardrobeItemForUrl(item, userId, rawUrl, position);
                    const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / brand / category / unknown → catalog page
            const result = await client.fetchCatalogPage(rawUrl);
            if (!result.cards.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const card of result.cards) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapCatalogCardForUrl(card, rawUrl, kind);
                const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

function mapWardrobeItemForUrl(
    item: Record<string, unknown>,
    userId: string,
    pageUrl: string,
    position: number,
): UrlScrapeRecord {
    const price = (item.price ?? {}) as Record<string, unknown>;
    const user = (item.user ?? {}) as Record<string, unknown>;
    const photos = Array.isArray(item.photos) ? item.photos as Record<string, unknown>[] : [];
    void photos;
    void position;
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: pageUrl,
        pageType: 'wardrobe',
        item_id: item.id != null ? String(item.id) : extractItemId(String(item.url ?? '')) ?? null,
        title: typeof item.title === 'string' ? item.title : null,
        current_price: parseMoney(price.amount),
        original_price: null,
        brand: typeof item.brand === 'string' && item.brand ? item.brand : null,
        size: typeof item.size === 'string' ? item.size : null,
        likes_count: typeof item.favourite_count === 'number' ? item.favourite_count : null,
        seller_username: typeof user.login === 'string' ? user.login : userId,
        data: {},
    };
}
