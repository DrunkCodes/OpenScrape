import type { ActorInput, RunContext } from '../types.js';
import type { VestiaireClient } from '../utils/vestiaireClient.js';
import { mapDetail, mapClosetItem, mapUrlScrape } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'seller' | 'catalog' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (/\.shtml/.test(u) || /\/p\/|\/product\//.test(u)) return 'listing';
    if (/\/profile\//.test(u)) return 'seller';
    if (/\/search|\/shop|\/vintage|\/men|\/women|\/kids|\/brands?\//.test(u)) return 'catalog';
    return 'unknown';
}

function sellerIdentityFromUrl(url: string): string | null {
    return url.match(/\/profile\/([A-Za-z0-9_.-]+)/)?.[1] ?? null;
}

export async function runScrapeByUrl(
    input: ActorInput, client: VestiaireClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    const maxPerCatalog = Math.min(Math.max(input.searchMaxResults ?? 30, 1), 200);

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const detail = await client.itemDetail(rawUrl);
                if (!detail) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const record = mapDetail(detail, rawUrl);
                // Surface as scrape_by_url with the page type attached
                const ok = await ctx.pushData({
                    ...record,
                    featureType: 'scrape_by_url',
                    pageType: 'listing',
                    data: {},
                }, `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'seller') {
                const identity = sellerIdentityFromUrl(rawUrl);
                if (!identity) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const { cards } = await client.memberInventory(identity, maxPerCatalog);
                if (!cards.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                let position = 0;
                for (const card of cards) {
                    if (!(await state.canContinue(maxItems))) return;
                    position += 1;
                    const rec = { ...mapClosetItem(card, identity, position), featureType: 'scrape_by_url' as const, pageType: 'seller', data: {} };
                    const ok = await ctx.pushData(rec, `url:${rawUrl}:${rec.item_id ?? position}`);
                    if (!ok) return;
                }
                return;
            }

            // search / category / brand / unknown → catalog page extraction
            const { cards } = await client.catalog(rawUrl, maxPerCatalog);
            if (!cards.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const card of cards) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const rec = mapUrlScrape({
                    id: card.id,
                    name: [card.brand, card.name].filter(Boolean).join(' '),
                    price: card.currentPrice,
                    original_price: card.originalPrice,
                    brand: card.brand,
                    size: card.size,
                    seller_username: card.shipsFrom,
                }, rawUrl, kind === 'unknown' ? 'catalog' : kind);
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
