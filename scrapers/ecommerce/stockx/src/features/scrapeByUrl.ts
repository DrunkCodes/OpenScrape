import type { ActorInput, RunContext } from '../types.js';
import type { StockXClient } from '../utils/stockxClient.js';
import { mapProductDetail, mapUrlScrape } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'product' | 'brand' | 'search' | 'category';

/** Classify a StockX URL so it is processed the right way. */
export function detectPageKind(url: string): PageKind {
    let path = url;
    try {
        path = new URL(url).pathname;
    } catch {
        /* keep raw */
    }
    if (/^\/(search|browse|category|collections)/i.test(path)) return 'search';
    if (/^\/brands\//i.test(path)) return 'brand';
    if (/^\/[a-z0-9-]+\/(sneakers|apparel|accessories|collectibles|footwear)/i.test(path)) return 'category';
    return 'product';
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: StockXClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'product') {
                const detail = await client.getProductDetails(rawUrl);
                if (!detail) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const record = mapProductDetail(detail, rawUrl);
                const ok = await ctx.pushData(
                    { ...record, featureType: 'scrape_by_url', pageType: 'product', data: {} },
                    `url:${rawUrl}`,
                );
                if (!ok) return;
                return;
            }

            const limit = Math.min(Math.max(input.searchMaxResults ?? 60, 1), 200);
            const result = await client.fetchCatalogPage(rawUrl, limit);
            if (!result.listings.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }

            let position = 0;
            for (const tile of result.listings) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const record = mapUrlScrape(tile, rawUrl, kind);
                const ok = await ctx.pushData(record, `url:${rawUrl}:${record.item_id ?? position}`);
                if (!ok) return;
            }
            void index;
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
