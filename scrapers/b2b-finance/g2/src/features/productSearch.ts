import type { NormalizedInput, ProductRecord, RunContext } from '../types.js';
import type { G2Client } from '../utils/g2Client.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { G2_BASE, mapProduct, mergeProductDetails, nowIso } from '../utils/mapping.js';
import { collectProductLinks, collectStructuredProducts, extractProductDetail } from '../utils/parse.js';
import { jitterPause, DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

/** Merge every source that can describe a product list, keyed by slug. */
function readProducts(html: string): Record<string, unknown>[] {
    const bySlug = new Map<string, Record<string, unknown>>();

    for (const raw of [...collectStructuredProducts(html), ...collectProductLinks(html)]) {
        const slug =
            (typeof raw.slug === 'string' && raw.slug) ||
            (typeof raw.product_slug === 'string' && raw.product_slug) ||
            (typeof raw['@id'] === 'string' && raw['@id']) ||
            null;
        if (!slug) continue;
        if (bySlug.has(slug)) {
            bySlug.set(slug, { ...bySlug.get(slug), ...raw });
        } else {
            bySlug.set(slug, raw);
        }
    }

    return [...bySlug.values()];
}

export async function runProductSearch(
    input: NormalizedInput,
    client: G2Client,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!input.searchTasks.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    for (const task of input.searchTasks) {
        if (!(await state.canContinue(maxItems))) return;

        ctx.log.info(LogMessages.searchStart(task.label, task.maxResults));
        await jitterPause();

        const url = `${G2_BASE}/search?query=${encodeURIComponent(task.query)}`;
        const page = await client.get(url);

        if (!page.ok || !page.body) {
            ctx.log.warning(
                page.blocked
                    ? 'Product Search: the source refused this query. Try again shortly or switch connection region.'
                    : 'Temporary network issue while running a product search',
            );
            continue;
        }

        const raw = readProducts(page.body);
        if (!raw.length) {
            ctx.log.warning(`Product Search: no products found for "${task.label}"`);
            continue;
        }

        let pushed = 0;
        for (let i = 0; i < raw.length && pushed < task.maxResults; i++) {
            if (!(await state.canContinue(maxItems))) return;

            let record: ProductRecord = mapProduct(raw[i], 'product_search', {
                position: i + 1,
                query: task.query,
                taskIndex: task.taskIndex,
            });
            if (!record.product_name && !record.product_slug) continue;

            if (input.searchFetchFullDetails && record.product_slug) {
                record = await enrichProduct(client, ctx, record);
            }

            const canContinue = await ctx.pushData(record, `search:${record.product_slug ?? record.product_url}`);
            if (canContinue === false) return;
            pushed += 1;
        }

        ctx.log.info(LogMessages.searchDone(pushed));
    }
}

/**
 * Fill an existing row in place with the full product profile. The row is
 * always kept — a failed lookup leaves the card exactly as it was.
 */
export async function enrichProduct(
    client: G2Client,
    ctx: RunContext,
    record: ProductRecord,
): Promise<ProductRecord> {
    const slug = record.product_slug;
    if (!slug) return record;

    const detail = await fetchProductDetail(client, slug);
    if (!detail) {
        ctx.log.warning(LogMessages.enrichFailed(slug));
        return record;
    }
    return mergeProductDetails(record, detail);
}

/** One product page → a raw payload, or null when nothing usable came back. */
export async function fetchProductDetail(
    client: G2Client,
    slug: string,
): Promise<Record<string, unknown> | null> {
    const page = await client.get(`${G2_BASE}/products/${encodeURIComponent(slug)}`);
    if (!page.ok || !page.body) return null;
    const detail = extractProductDetail(page.body);
    return detail ? { ...detail, slug } : null;
}

/** Enrich a batch of rows concurrently, never dropping any row. */
export async function enrichProducts(
    records: ProductRecord[],
    client: G2Client,
    ctx: RunContext,
    concurrency: number = DETAIL_CONCURRENCY,
): Promise<ProductRecord[]> {
    if (!records.length) return records;
    ctx.log.info(LogMessages.enrichStart(records.length));

    const enriched = await mapWithConcurrency(records, Math.max(1, concurrency), async (record) => {
        if (!record.product_slug) return record;
        const detail = await fetchProductDetail(client, record.product_slug);
        if (!detail) {
            ctx.log.warning(LogMessages.enrichFailed(record.product_slug));
            return record;
        }
        return mergeProductDetails(record, detail);
    });

    ctx.log.info(LogMessages.enrichDone(enriched.filter((r) => r.details_fetched).length));
    return enriched;
}

export { nowIso };
