import type { ActorInput, RunContext } from '../types.js';
import type { LeboncoinClient } from '../utils/leboncoinClient.js';
import { mapListingDetail, mapStoreAd, s, nowIso } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

type PageKind = 'listing' | 'store' | 'search' | 'unknown';

function detectPageKind(url: string): PageKind {
    const u = url.toLowerCase();
    if (u.includes('/ad/')) return 'listing';
    if (u.includes('/boutique/')) return 'store';
    if (u.includes('/recherche')) return 'search';
    return 'unknown';
}

function extractAdId(url: string): string | null {
    const m = url.match(/\/ad\/[a-z0-9_]+\/(\d+)/i);
    return m ? m[1] : null;
}

export async function runScrapeByUrl(
    input: ActorInput, client: LeboncoinClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) { ctx.log.warning(LogMessages.scrapeSkip); return; }
    ctx.log.info(LogMessages.scrapeStart(urls.length));

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (rawUrl) => {
        if (!(await state.canContinue(maxItems))) return;
        const kind = detectPageKind(rawUrl);
        try {
            if (kind === 'listing') {
                const adId = extractAdId(rawUrl);
                if (!adId) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const ad = await client.getAdDetail(adId);
                if (!ad) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
                const detail = mapListingDetail(ad, rawUrl);
                // Surface as scrape_by_url with the page type attached
                const ok = await ctx.pushData({
                    ...detail,
                    featureType: 'scrape_by_url' as const,
                    pageType: 'listing',
                    data: {},
                } as never, `url:${rawUrl}`);
                if (!ok) return;
                return;
            }

            if (kind === 'store') {
                let page = 1;
                let pushedForUrl = 0;
                while (await state.canContinue(maxItems)) {
                    const { data, adsData } = await client.getStore(rawUrl, page);
                    if (!adsData) { if (!pushedForUrl) ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); break; }
                    const storeName = s((data ?? undefined)?.online_store_name);
                    const result = client.parseStoreAds(adsData, page);
                    if (!result.ads.length) break;
                    for (const ad of result.ads) {
                        if (!(await state.canContinue(maxItems))) return;
                        const rec = { ...mapStoreAd(ad, storeName, rawUrl, pushedForUrl + 1), featureType: 'scrape_by_url' as const, pageType: 'store', url: rawUrl, data: {} };
                        const ok = await ctx.pushData(rec as never, `url:${rawUrl}:${rec.ad_id ?? pushedForUrl}`);
                        if (!ok) return;
                        pushedForUrl += 1;
                    }
                    if (!result.moreAvailable || !result.nextPage) break;
                    page = result.nextPage;
                }
                return;
            }

            // search / unknown → catalog feed extraction
            const result = await client.fetchCatalogByUrl(rawUrl);
            if (!result.ads.length) { ctx.log.warning(LogMessages.scrapeMissing(rawUrl)); return; }
            let position = 0;
            for (const ad of result.ads) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const rec = mapCatalogItemForUrl(ad, rawUrl, kind, position);
                const ok = await ctx.pushData(rec as never, `url:${rawUrl}:${rec.ad_id ?? position}`);
                if (!ok) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(rawUrl));
        }
    });
    ctx.log.info(LogMessages.scrapeDone(await state.getTotalPushed()));
}

function mapCatalogItemForUrl(ad: Record<string, unknown>, url: string, kind: PageKind, position: number) {
    const images = ad.images as Record<string, unknown> | undefined;
    const gallery = Array.isArray(images?.urls) ? (images?.urls as unknown[]).map((u) => s(u)).filter((x): x is string => !!x) : [];
    return {
        featureType: 'scrape_by_url' as const,
        scrapedAt: nowIso(),
        url,
        pageType: kind,
        ad_id: s(ad.list_id) ?? null,
        title: s(ad.subject),
        current_price: typeof ad.price_cents === 'number' ? ad.price_cents / 100 : null,
        currency: 'EUR',
        category_name: s(ad.category_name),
        location_city: s((ad.location as Record<string, unknown> | undefined)?.city),
        seller_name: s((ad.owner as Record<string, unknown> | undefined)?.name),
        seller_type: s((ad.owner as Record<string, unknown> | undefined)?.type),
        first_publication_date: s(ad.first_publication_date),
        main_image_url: gallery[0] ?? null,
        additional_image_urls: gallery.slice(1),
        position,
        data: {},
    };
}
