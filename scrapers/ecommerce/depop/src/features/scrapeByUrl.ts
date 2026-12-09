import type { ActorInput, RunContext, UrlScrapeRecord } from '../types.js';
import type { DepopClient } from '../utils/depopClient.js';
import { mapProductDetails, mapSearchProduct, mapSellerProfile, nowIso } from '../utils/mapping.js';
import { parseDepopUrl } from '../utils/urlParse.js';
import { LogMessages } from '../utils/actorLog.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { DepopRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runScrapeByUrl(
    input: ActorInput,
    client: DepopClient,
    ctx: RunContext,
    state: DepopRunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.scrapeUrls ?? []).map((url) => url.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    const country = (input.country as 'US' | 'UK' | 'AU') ?? 'US';
    client.setCountry(country);
    const maxPages = Math.min(Math.max(input.scrapeMaxPages ?? 3, 1), 20);

    ctx.log.info(`Scrape By URL: ${urls.length} URL(s), up to ${URL_CONCURRENCY} in parallel`);

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        const parsed = parseDepopUrl(url);
        ctx.log.info(LogMessages.scrapeStart(url));

        try {
            if (parsed.pageType === 'product') {
                const idOrSlug = parsed.productId || parsed.productSlug;
                if (!idOrSlug) return;
                const product = await client.getProduct(idOrSlug);
                const details = mapProductDetails(product, country);
                const record: UrlScrapeRecord = {
                    featureType: 'scrape_by_url',
                    country,
                    scrapedAt: nowIso(),
                    url: details.url,
                    pageType: 'product',
                    listingId: details.listingId,
                    title: details.title,
                    price: details.price,
                    data: details as unknown as Record<string, unknown>,
                };
                await ctx.pushData(record, `url:product:${details.listingId ?? idOrSlug}`);
                return;
            }

            if (parsed.pageType === 'seller' && parsed.username) {
                const user = await client.resolveUsername(parsed.username);
                if (!user?.id) {
                    ctx.log.warning(LogMessages.scrapeSellerMissing(url));
                    return;
                }
                const profile = mapSellerProfile(user, country, {
                    extractContacts: input.extractSellerContacts !== false,
                });
                await ctx.pushData(
                    {
                        featureType: 'scrape_by_url',
                        country,
                        scrapedAt: nowIso(),
                        url: profile.url,
                        pageType: 'seller',
                        listingId: null,
                        title: profile.displayName,
                        price: null,
                        data: profile as unknown as Record<string, unknown>,
                    },
                    `url:seller:${user.id}`,
                );
                ctx.log.info(LogMessages.sellerShopUnavailable(user.username));
                return;
            }

            if (parsed.pageType === 'search' || parsed.pageType === 'brand' || parsed.pageType === 'category') {
                let what = parsed.searchQuery || '';
                if (parsed.pageType === 'brand' && parsed.brandSlug) {
                    what = parsed.brandSlug.replace(/-/g, ' ');
                }
                if (parsed.pageType === 'category' && parsed.categoryPath) {
                    what = parsed.categoryPath.replace(/\//g, ' ');
                }
                if (!what) what = 'vintage';

                let offsetId: string | undefined;
                let position = 0;
                for (let page = 0; page < maxPages && (await state.canContinue(maxItems)); page += 1) {
                    const result = await client.searchProducts({ what, limit: 24, offsetId });
                    if (!result.objects.length) break;

                    let freshOnPage = 0;
                    for (const product of result.objects) {
                        if (!(await state.canContinue(maxItems))) return;
                        position += 1;
                        freshOnPage += 1;
                        const listing = mapSearchProduct(product, country, position);
                        const id = listing.listingId ?? String(position);
                        const ok = await ctx.pushData(
                            {
                                featureType: 'scrape_by_url',
                                country,
                                scrapedAt: nowIso(),
                                url: listing.url,
                                pageType: parsed.pageType,
                                listingId: listing.listingId,
                                title: listing.title,
                                price: listing.price,
                                data: listing as unknown as Record<string, unknown>,
                            },
                            `url:search:${id}`,
                        );
                        if (!ok) return;
                    }

                    if (freshOnPage === 0) break;
                    if (result.meta.end || !result.meta.last_offset_id) break;
                    offsetId = result.meta.last_offset_id;
                }
                return;
            }

            ctx.log.warning(LogMessages.scrapeUnknown(url));
        } catch (error) {
            ctx.log.warning(`${LogMessages.scrapeFailed(url)} (${safeErrorMessage(error)})`);
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}
