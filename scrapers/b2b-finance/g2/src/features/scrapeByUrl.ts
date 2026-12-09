import type { DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import type { G2Client } from '../utils/g2Client.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { G2_BASE, mapProduct, mapReview, slugFromProductRef, slugify } from '../utils/mapping.js';
import {
    collectProductLinks,
    collectStructuredProducts,
    collectStructuredReviews,
    extractProductDetail,
} from '../utils/parse.js';
import { jitterPause, URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

type PageKind = 'reviews' | 'product' | 'category' | 'listing';

function classify(url: string): PageKind {
    if (/\/products\/[^/]+\/reviews/i.test(url)) return 'reviews';
    if (/\/products\/[^/]+/i.test(url)) return 'product';
    if (/\/categories\/[^/?#]+/i.test(url)) return 'category';
    return 'listing';
}

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: G2Client,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!input.scrapeUrls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    await mapWithConcurrency(input.scrapeUrls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;

        ctx.log.info(LogMessages.scrapeStart(1));
        await jitterPause();

        const page = await client.get(url);
        if (!page.ok || !page.body) {
            ctx.log.warning(
                page.blocked ? LogMessages.scrapeFailed(url) : LogMessages.scrapeMissing(url),
            );
            return;
        }

        const kind = classify(url);
        const records = await buildRecordsFor(url, kind, page.body, client, ctx);
        let pushed = 0;

        for (const record of records) {
            if (pushed >= input.maxReviewsPerProduct) break;
            if (!(await state.canContinue(maxItems))) return;
            const key =
                record.featureType === 'reviews'
                    ? `url-review:${record.review_id ?? record.url}`
                    : `url-product:${record.product_slug ?? record.product_url}`;
            const canContinue = await ctx.pushData(record, key);
            if (canContinue === false) return;
            pushed += 1;
        }

        if (pushed === 0) ctx.log.warning(LogMessages.scrapeMissing(url));
        else ctx.log.info(LogMessages.scrapeDone(pushed));
    });
}

async function buildRecordsFor(
    url: string,
    kind: PageKind,
    html: string,
    client: G2Client,
    ctx: RunContext,
): Promise<DatasetRecord[]> {
    if (kind === 'reviews') {
        const slug = slugFromProductRef(url);
        const detail = extractProductDetail(html);
        const productName = typeof detail?.name === 'string' ? detail.name : null;
        return collectStructuredReviews(html).map((raw, index) =>
            mapReview(raw, { slug, productName, position: index + 1 }),
        );
    }

    if (kind === 'product') {
        const slug = slugFromProductRef(url);
        const detail = extractProductDetail(html);
        if (!detail) return [];
        return [mapProduct({ ...detail, slug }, 'scrape_by_url', { slug, position: 1 })];
    }

    if (kind === 'category') {
        const slug = (url.match(/\/categories\/([^/?#]+)/i)?.[1] ?? slugify(url)) || null;
        const raw = [...collectStructuredProducts(html), ...collectProductLinks(html)];
        return raw.map((item, index) => {
            const record = mapProduct(item, 'scrape_by_url', { position: index + 1 });
            record.category = record.category ?? slug;
            record.category_url = record.category_url ?? `${G2_BASE}/categories/${slug}`;
            return record;
        });
    }

    // Unknown page type — fall back to whatever products are linked on it.
    void ctx;
    void client;
    return collectProductLinks(html).map((item, index) =>
        mapProduct(item, 'scrape_by_url', { position: index + 1 }),
    );
}
