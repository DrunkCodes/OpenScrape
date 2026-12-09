import type { ActorInput, RunContext } from '../types.js';
import type { MercariClient } from '../utils/mercariClient.js';
import { mapItemRecord, mapSellerProfile } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import type { MercariRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

const MERCARI_URL_RE = /mercari\.com/i;

function detectPageType(url: string): { type: string; id: string | null } {
    const parsed = new URL(url);
    const pathname = parsed.pathname;

    // Item page: /item/<id>
    const itemMatch = pathname.match(/\/item\/([A-Za-z0-9]+)/);
    if (itemMatch?.[1]) return { type: 'item', id: itemMatch[1] };

    // User profile: /user/profile/<id>
    const userMatch = pathname.match(/\/user\/profile\/([A-Za-z0-9]+)/);
    if (userMatch?.[1]) return { type: 'user', id: userMatch[1] };

    // User profile alternate: /user/<id>
    const userAltMatch = pathname.match(/\/user\/([A-Za-z0-9]+)/);
    if (userAltMatch?.[1]) return { type: 'user', id: userAltMatch[1] };

    // Search: /search/?keyword=...
    if (pathname.includes('/search')) {
        const q = parsed.searchParams.get('q') ?? parsed.searchParams.get('keyword');
        return { type: 'search', id: q };
    }

    // Category: /category/<id>
    const categoryMatch = pathname.match(/\/category\/([A-Za-z0-9]+)/);
    if (categoryMatch?.[1]) return { type: 'category', id: categoryMatch[1] };

    // Brand: /brand/<id>
    const brandMatch = pathname.match(/\/brand\/([A-Za-z0-9]+)/);
    if (brandMatch?.[1]) return { type: 'brand', id: brandMatch[1] };

    return { type: 'unknown', id: null };
}

/** Detect market from the URL: jp.mercari.com → JP, otherwise US. */
function detectCountry(url: string): 'US' | 'JP' {
    if (url.includes('jp.mercari.com')) return 'JP';
    return 'US';
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: MercariClient,
    ctx: RunContext,
    state: MercariRunState,
    maxItems: number,
): Promise<void> {
    const country = (input.country as 'US' | 'JP') ?? 'US';
    client.setCountry(country);

    const urls = (input.scrapeUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning('URL Scrape: no URLs provided');
        return;
    }

    const validUrls = urls.filter((u) => MERCARI_URL_RE.test(u));
    if (!validUrls.length) {
        ctx.log.warning('URL Scrape: no valid Mercari URLs');
        return;
    }

    ctx.log.info(`URL Scrape: processing ${validUrls.length} link(s)`);

    let urlIndex = 0;
    await mapWithConcurrency(validUrls, 4, async (url) => {
        if (!(await state.canContinue(maxItems))) return;

        if (urlIndex > 0) {
            const delay = 250 + Math.floor(Math.random() * 250);
            await new Promise((resolve) => setTimeout(resolve, delay));
        }
        urlIndex += 1;

        ctx.log.info(LogMessages.urlScrapeStart());

        try {
            const { type, id } = detectPageType(url);
            const urlCountry = detectCountry(url);
            client.setCountry(urlCountry);

            if (type === 'item' && id) {
                // Full ItemRecord for item URLs — the richest output
                const item = await client.getItem(id);
                if (item) {
                    const record = mapItemRecord(item, urlCountry, 'listing_details', 0);
                    const ok = await ctx.pushData(record, `url:${url}`);
                    if (!ok) return;
                } else {
                    ctx.log.warning(`URL Scrape: listing ${id} not found`);
                }
            } else if (type === 'user' && id) {
                const user = await client.getUser(id);
                if (user) {
                    const record = mapSellerProfile(user, urlCountry);
                    const ok = await ctx.pushData(record, `url:${url}`);
                    if (!ok) return;
                } else {
                    ctx.log.warning(`URL Scrape: seller ${id} not found`);
                }
            } else if (type === 'search' && id) {
                const result = await client.searchItems({
                    keyword: id,
                    pageSize: Math.min(30, maxItems),
                    status: ['STATUS_ON_SALE'],
                });

                for (const item of result.items) {
                    if (!(await state.canContinue(maxItems))) break;
                    const record = mapItemRecord(item, urlCountry, 'listing_search', 0);
                    const ok = await ctx.pushData(record, `url:${url}:${item.id}`);
                    if (!ok) break;
                }
            } else if (type === 'category' && id) {
                ctx.log.info(`URL Scrape: browsing category ${id}`);
                const result = await client.searchItems({
                    categoryId: [id],
                    pageSize: Math.min(30, maxItems),
                    status: ['STATUS_ON_SALE'],
                });

                for (const item of result.items) {
                    if (!(await state.canContinue(maxItems))) break;
                    const record = mapItemRecord(item, urlCountry, 'listing_search', 0);
                    const ok = await ctx.pushData(record, `url:${url}:${item.id}`);
                    if (!ok) break;
                }
            } else if (type === 'brand' && id) {
                ctx.log.info(`URL Scrape: browsing brand ${id}`);
                const result = await client.searchItems({
                    keyword: id,
                    pageSize: Math.min(30, maxItems),
                    status: ['STATUS_ON_SALE'],
                });

                for (const item of result.items) {
                    if (!(await state.canContinue(maxItems))) break;
                    const record = mapItemRecord(item, urlCountry, 'listing_search', 0);
                    const ok = await ctx.pushData(record, `url:${url}:${item.id}`);
                    if (!ok) break;
                }
            } else {
                ctx.log.warning('URL Scrape: unsupported page type for one of the links');
            }

            // Reset market back to the input country
            client.setCountry(country);
        } catch (error) {
            ctx.log.warning(`URL Scrape paused: ${safeErrorMessage(error)}`);
            client.setCountry(country);
        }
    });

    ctx.log.info(LogMessages.urlScrapeDone);
}
