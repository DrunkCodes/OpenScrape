import type { RunContext } from '../types.js';
import type { SgwClient } from '../client/sgwClient.js';
import { searchItems, SortColumn, PAGE_SIZE } from '../client/api/search.js';
import { getItemDetail } from '../client/api/items.js';
import { getSellerListings } from '../client/api/sellers.js';
import { enrichWithDetail, normalizeSearchItem } from '../client/normalize.js';
import { parseSgwUrl } from '../utils/urlParse.js';
import { LogMessages } from '../utils/actorLog.js';
import { URL_CONCURRENCY, jitterDelay, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runScrapeByUrl(
    urls: string[],
    options: { maxPages: number },
    client: SgwClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const cleanUrls = urls.map((u) => u.trim()).filter(Boolean);
    if (!cleanUrls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    ctx.log.info(`Scrape By URL: ${cleanUrls.length} URL(s), up to ${URL_CONCURRENCY} in parallel`);

    await mapWithConcurrency(cleanUrls, URL_CONCURRENCY, async (url, index) => {
        if (!(await state.canContinue(maxItems))) return;
        const parsed = parseSgwUrl(url);
        ctx.log.info(LogMessages.scrapeStart(url));
        const sessionSeed = `url-${index}`;

        try {
            if (parsed.pageType === 'item' && parsed.itemId) {
                const detail = await getItemDetail(client, Number(parsed.itemId), sessionSeed);
                const base = normalizeSearchItem(detail as never, 'listing_details', 0, true);
                const listing = enrichWithDetail(base, detail);
                const ok = await ctx.pushData(
                    {
                        featureType: 'scrape_by_url',
                        scrapedAt: new Date().toISOString(),
                        url: listing.url,
                        pageType: 'item',
                        listingId: listing.listingId,
                        title: listing.title,
                        price: listing.price,
                        data: listing as unknown as Record<string, unknown>,
                    },
                    `url:item:${parsed.itemId}`,
                );
                if (!ok) return;
                return;
            }

            if (parsed.pageType === 'seller' && parsed.sellerId) {
                let collected = 0;
                let position = 0;
                for (let page = 1; page <= options.maxPages; page += 1) {
                    if (!(await state.canContinue(maxItems))) return;
                    const result = await getSellerListings(client, {
                        sellerId: parsed.sellerId,
                        pageNo: page,
                        sessionSeed,
                    });
                    if (!result.items.length) break;

                    for (const item of result.items) {
                        if (!(await state.canContinue(maxItems))) return;
                        position += 1;
                        const listing = normalizeSearchItem(item, 'closet_listings', position);
                        const ok = await ctx.pushData(
                            {
                                featureType: 'scrape_by_url',
                                scrapedAt: new Date().toISOString(),
                                url: listing.url,
                                pageType: 'seller_listing',
                                listingId: listing.listingId,
                                title: listing.title,
                                price: listing.price,
                                data: listing as unknown as Record<string, unknown>,
                            },
                            `url:seller:${parsed.sellerId}:${listing.listingId ?? position}`,
                        );
                        if (!ok) return;
                        collected += 1;
                    }
                    if (result.items.length < PAGE_SIZE) break;
                    await jitterDelay(300);
                }
                void collected;
                return;
            }

            if (parsed.pageType === 'search' || parsed.pageType === 'category') {
                let page = 0;
                let position = 0;
                while (page < options.maxPages && (await state.canContinue(maxItems))) {
                    page += 1;
                    const result = await searchItems(client, {
                        searchText: parsed.searchQuery ?? '',
                        page,
                        sortColumn: SortColumn.EndingDate,
                        sortDescending: false,
                        selectedCategoryIds: parsed.categoryId ?? '',
                        catIds: parsed.categoryId ?? '',
                        lowPrice: parsed.priceMin,
                        highPrice: parsed.priceMax,
                    }, sessionSeed);
                    if (!result.items.length) break;

                    for (const item of result.items) {
                        if (!(await state.canContinue(maxItems))) return;
                        position += 1;
                        const listing = normalizeSearchItem(item, 'listing_search', position);
                        const ok = await ctx.pushData(
                            {
                                featureType: 'scrape_by_url',
                                scrapedAt: new Date().toISOString(),
                                url: listing.url,
                                pageType: parsed.pageType,
                                listingId: listing.listingId,
                                title: listing.title,
                                price: listing.price,
                                data: listing as unknown as Record<string, unknown>,
                            },
                            `url:${parsed.pageType}:${listing.listingId ?? position}`,
                        );
                        if (!ok) return;
                    }
                    if (result.items.length < PAGE_SIZE) break;
                    await jitterDelay(300);
                }
                return;
            }

            ctx.log.warning(LogMessages.scrapeUnknown(url));
        } catch (e) {
            ctx.log.warning(`${LogMessages.scrapeFailed(url)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
