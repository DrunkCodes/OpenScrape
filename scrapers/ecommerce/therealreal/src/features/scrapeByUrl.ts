import type { ActorInput, RunContext } from '../types.js';
import type { TheRealRealClient } from '../utils/theRealRealClient.js';
import { mapSearchCard, mapDetail, mapUrlRow, s } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

type PageKind = 'listing' | 'search' | 'designer' | 'category' | 'unknown';

interface ParsedUrl {
    kind: PageKind;
    keyword?: string;
    designerSlug?: string;
    taxonPermalink?: string;
    listingSlug?: string;
}

/**
 * Auto-detect TheRealReal URL types:
 *  - /products/<dept>/<cat>/<...>/<slug>   → single listing
 *  - /products?keywords=…                  → search page
 *  - /designers/<slug>                     → designer inventory
 *  - /shop/<dept>/<cat> or /<dept>/<cat>   → category page
 */
export function parseTheRealRealUrl(rawUrl: string): ParsedUrl | null {
    let u: URL;
    try {
        u = new URL(rawUrl.trim());
    } catch {
        return null;
    }
    if (!/^(www\.)?therealreal\.com$/i.test(u.hostname)) return null;

    const segs = u.pathname.split('/').filter(Boolean).map((seg) => seg.toLowerCase());
    const keyword = u.searchParams.get('keywords')?.trim() || u.searchParams.get('q')?.trim() || undefined;

    if (segs[0] === 'products') {
        const rest = segs.slice(1);
        if (rest.length === 0) {
            return keyword ? { kind: 'search', keyword } : { kind: 'unknown' };
        }
        if (rest.length >= 3) {
            return { kind: 'listing', listingSlug: rest[rest.length - 1] };
        }
        return { kind: 'category', taxonPermalink: rest.join('/') };
    }
    if (segs[0] === 'designers') {
        const slug = segs[1];
        return slug ? { kind: 'designer', designerSlug: slug } : { kind: 'unknown' };
    }
    if (segs[0] === 'shop') {
        const rest = segs.slice(1);
        return rest.length
            ? { kind: 'category', taxonPermalink: rest.join('/') }
            : keyword
              ? { kind: 'search', keyword }
              : { kind: 'unknown' };
    }
    if (segs.length >= 2) {
        return { kind: 'category', taxonPermalink: segs.join('/') };
    }
    return keyword ? { kind: 'search', keyword } : { kind: 'unknown' };
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: TheRealRealClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    const perUrlCap = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const resolveDesigner = (id: string | null | undefined) => client.designerName(id);

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const parsed = parseTheRealRealUrl(rawUrl);
        if (!parsed || parsed.kind === 'unknown') {
            ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
            return;
        }

        try {
            if (parsed.kind === 'listing' && parsed.listingSlug) {
                const found = await client.searchProducts({ slug: parsed.listingSlug, limit: 1 });
                const id = found.products.length ? s(found.products[0].id) : null;
                if (!id) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const product = await client.getProduct(id);
                if (!product) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                const detail = mapDetail(product, resolveDesigner);
                const ok = await ctx.pushData(
                    {
                        ...detail,
                        featureType: 'scrape_by_url',
                        pageType: 'listing',
                        url: rawUrl,
                        data: {},
                    },
                    `url:${rawUrl}`,
                );
                if (!ok) return;
                return;
            }


            // search / designer / category pages → catalog rows, capped per URL
            const query: Parameters<TheRealRealClient['searchProducts']>[0] = {};
            if (parsed.kind === 'search' && parsed.keyword) query.keywords = parsed.keyword;
            if (parsed.kind === 'designer' && parsed.designerSlug) {
                const designer = client.resolveDesigner(parsed.designerSlug);
                if (!designer) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                query.designerId = designer.id;
            }
            if (parsed.kind === 'category' && parsed.taxonPermalink) {
                const taxon = client.resolveTaxon(parsed.taxonPermalink);
                if (!taxon) {
                    ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                    return;
                }
                query.taxonId = taxon.id;
            }
            query.availability = 'available';
            query.limit = Math.min(100, perUrlCap);

            const result = await client.searchProducts(query);
            if (!result.products.length) {
                ctx.log.warning(LogMessages.scrapeMissing(rawUrl));
                return;
            }

            let position = 0;
            for (const item of result.products) {
                if (position >= perUrlCap) break;
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const card = mapSearchCard(item, position, resolveDesigner);
                const row = mapUrlRow(card, parsed.kind, rawUrl);
                const ok = await ctx.pushData(row, `url:${rawUrl}:${row.item_id ?? position}`);
                if (!ok) return;
            }
            await jitterPause(200, 400);
        } catch (error) {
            ctx.log.warning(`${LogMessages.scrapeFailed(rawUrl)} (${safeErrorMessage(error)})`);
        }
    });

    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

