import type { FeatureContext } from '../featureContext.js';
import { mapListingHit } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';

type PageType = 'listing' | 'search' | 'seller' | 'brand' | 'category' | 'unknown';

function detectPageType(url: string): PageType {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return 'unknown';
    }
    const path = parsed.pathname.replace(/\/+$/, '');

    if (/\/listings\/\d+/.test(path)) return 'listing';
    if (path === '' || path === '/shop' || path.startsWith('/categories') || path.startsWith('/category')) {
        return 'category';
    }
    if (path.startsWith('/shop/') || path.startsWith('/designers/')) return 'brand';
    if (/^\/[^/]+$/.test(path) && !path.startsWith('listings')) return 'seller';
    if (path.startsWith('/market') || path.startsWith('/search') || parsed.searchParams.has('q')) {
        return 'search';
    }
    return 'unknown';
}

/** Extract the seller handle from a profile-style URL, e.g. grailed.com/johndoe. */
function sellerFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url);
        const path = parsed.pathname.replace(/\/+$/, '');
        const match = path.match(/^\/([A-Za-z0-9_.-]+)$/);
        return match?.[1] ?? null;
    } catch {
        return null;
    }
}

/** Extract query text and filters from a search URL. */
function searchParamsFromUrl(url: string): { query: string; department: string | null } {
    try {
        const parsed = new URL(url);
        const query = parsed.searchParams.get('q') ?? parsed.searchParams.get('query') ?? '';
        const departmentRaw = parsed.pathname.match(/\/market\/(menswear|womenswear)/i)?.[1] ?? null;
        return { query: query.replace(/\+/g, ' ').trim(), department: departmentRaw?.toLowerCase() ?? null };
    } catch {
        return { query: '', department: null };
    }
}

/** Extract the brand/designer from a brand feed URL, e.g. /designers/carhartt. */
function brandFromUrl(url: string): string | null {
    try {
        const parsed = new URL(url);
        const match = parsed.pathname.match(/^\/designers\/([A-Za-z0-9_.-]+)/i)
            ?? parsed.pathname.match(/^\/shop\/([A-Za-z0-9_.-]+)/i);
        if (!match?.[1]) return null;
        return match[1].replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    } catch {
        return null;
    }
}

/**
 * Scrape By URL — process any Grailed URL: listing pages, search URLs,
 * closet/seller pages, category pages, or brand feeds. Auto-detects the page
 * type and routes to the right collector.
 */
export async function runScrapeByUrl(fc: FeatureContext): Promise<void> {
    const { client, input, ctx, maxItems } = fc;

    const urls = input.scrapeUrls;
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    ctx.log.info(`Scrape By URL: ${urls.length} URL(s)`);

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await ctx.state.canContinue(maxItems))) return;

        let url: string;
        try {
            url = new URL(rawUrl.trim()).toString();
        } catch {
            ctx.log.warning(LogMessages.scrapeUnknown(rawUrl));
            return;
        }

        const pageType = detectPageType(url);
        ctx.log.info(`${LogMessages.scrapeStart(url)} — type: ${pageType}`);

        try {
            switch (pageType) {
                case 'listing': {
                    const detail = await client.getListing(url);
                    const record = mapListingHit(detail, 'scrape_by_url', url);
                    record.pageType = 'listing';
                    record.detailsFetched = true;
                    const ok = await ctx.pushData(record, `url:${record.listingId ?? url}`);
                    if (ok) await ctx.state.countFeature('scrape_by_url');
                    break;
                }
                case 'seller': {
                    const seller = sellerFromUrl(url);
                    if (!seller) {
                        ctx.log.warning(LogMessages.scrapeUnknown(url));
                        return;
                    }
                    const profile = await client.getSellerProfile(seller);
                    const sellerId = Number(profile.id ?? 0) || null;
                    if (sellerId == null) {
                        ctx.log.warning(LogMessages.scrapeUnknown(url));
                        return;
                    }
                    const maxPages = Math.min(Math.max(input.scrapeMaxPages ?? 3, 1), 20);
                    let pushed = 0;
                    for (let page = 0; page < maxPages; page++) {
                        if (!(await ctx.state.canContinue(maxItems))) break;
                        const result = await client.search({ query: '', hitsPerPage: 100, page, sellerId });
                        if (!result.hits.length) break;
                        for (const hit of result.hits) {
                            if (!(await ctx.state.canContinue(maxItems))) break;
                            const id = String(hit.objectID ?? '');
                            if (!id) continue;
                            const record = mapListingHit(hit, 'scrape_by_url', url);
                            record.pageType = 'seller';
                            record.position = pushed + 1;
                            const ok = await ctx.pushData(record, `url:${id}`);
                            if (!ok) return;
                            pushed += 1;
                            await ctx.state.countFeature('scrape_by_url');
                        }
                        if (page + 1 >= result.nbPages) break;
                    }
                    break;
                }
                case 'brand': {
                    const brand = brandFromUrl(url);
                    if (!brand) {
                        ctx.log.warning(LogMessages.scrapeUnknown(url));
                        return;
                    }
                    const maxPages = Math.min(Math.max(input.scrapeMaxPages ?? 3, 1), 20);
                    let pushed = 0;
                    for (let page = 0; page < maxPages; page++) {
                        if (!(await ctx.state.canContinue(maxItems))) break;
                        const result = await client.search({
                            query: '',
                            designer: brand,
                            hitsPerPage: 100,
                            page,
                            sold: input.searchSoldOnly === true,
                        });
                        if (!result.hits.length) break;
                        for (const hit of result.hits) {
                            if (!(await ctx.state.canContinue(maxItems))) break;
                            const id = String(hit.objectID ?? '');
                            if (!id) continue;
                            const record = mapListingHit(hit, 'scrape_by_url', url);
                            record.pageType = 'brand';
                            record.position = pushed + 1;
                            const ok = await ctx.pushData(record, `url:${id}`);
                            if (!ok) return;
                            pushed += 1;
                            await ctx.state.countFeature('scrape_by_url');
                        }
                        if (page + 1 >= result.nbPages) break;
                    }
                    break;
                }
                case 'search':
                case 'category': {
                    const { query, department } = searchParamsFromUrl(url);
                    const maxPages = Math.min(Math.max(input.scrapeMaxPages ?? 3, 1), 20);
                    let pushed = 0;
                    for (let page = 0; page < maxPages; page++) {
                        if (!(await ctx.state.canContinue(maxItems))) break;
                        const result = await client.search({
                            query,
                            department,
                            hitsPerPage: 100,
                            page,
                            sold: input.searchSoldOnly === true,
                            minPrice: input.searchMinPrice ?? null,
                            maxPrice: input.searchMaxPrice ?? null,
                        });
                        if (!result.hits.length) break;
                        for (const hit of result.hits) {
                            if (!(await ctx.state.canContinue(maxItems))) break;
                            const id = String(hit.objectID ?? '');
                            if (!id) continue;
                            const record = mapListingHit(hit, 'scrape_by_url', url);
                            record.pageType = pageType;
                            record.position = pushed + 1;
                            const ok = await ctx.pushData(record, `url:${id}`);
                            if (!ok) return;
                            pushed += 1;
                            await ctx.state.countFeature('scrape_by_url');
                        }
                        if (page + 1 >= result.nbPages) break;
                    }
                    break;
                }
                default:
                    ctx.log.warning(LogMessages.scrapeUnknown(url));
            }
        } catch (e) {
            ctx.log.warning(`${LogMessages.scrapeFailed(url)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await ctx.state.getTotalPushed()));
}
