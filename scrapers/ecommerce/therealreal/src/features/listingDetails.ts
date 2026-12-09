import type { ActorInput, RunContext } from '../types.js';
import type { TheRealRealClient } from '../utils/theRealRealClient.js';
import { mapDetail, s } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/** A TheRealReal product URL ends with the listing slug. */
function extractSlugFromUrl(url: string): string | null {
    try {
        const u = new URL(url.trim());
        if (!/therealreal\.com$/i.test(u.hostname)) return null;
        const segs = u.pathname.split('/').filter(Boolean);
        if (segs[0] !== 'products' || segs.length < 2) return null;
        // "/products?keywords=…" is a search page, not a listing.
        if (segs.length === 1) return null;
        const last = segs[segs.length - 1];
        // Category paths keep at least dept/cat/slug — require a real slug shape.
        return last && !u.searchParams.has('keywords') ? last : null;
    } catch {
        return null;
    }
}

/** Numeric id, SKU (e.g. GUC2147434), or product URL → catalog id. */
async function resolveProductId(
    client: TheRealRealClient,
    target: string,
): Promise<string | null> {
    const raw = target.trim();
    if (!raw) return null;

    if (/^\d+$/.test(raw)) return raw;

    if (/^https?:\/\//i.test(raw)) {
        const slug = extractSlugFromUrl(raw);
        if (!slug) return null;
        const result = await client.searchProducts({ slug, limit: 1 });
        return result.products.length ? s(result.products[0].id) : null;
    }

    const result = await client.searchProducts({ keywords: raw, limit: 5 });
    if (!result.products.length) return null;
    // Prefer an exact SKU match, otherwise fall through with the first hit only
    // when the query itself resolves to a single listing.
    const exact = result.products.find((p) => s(p.sku)?.toUpperCase() === raw.toUpperCase());
    if (exact) return s(exact.id);
    return s(result.products[0].id);
}

export async function runListingDetails(
    input: ActorInput,
    client: TheRealRealClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = input.listingUrls ?? [];
    const ids = input.listingIds ?? [];
    if (!urls.length && !ids.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    const resolveDesigner = (id: string | null | undefined) => client.designerName(id);
    const targets = [...ids, ...urls];
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const productId = await resolveProductId(client, target);
            if (!productId) {
                ctx.log.warning(LogMessages.detailsMissing(target));
                return;
            }
            const product = await client.getProduct(productId);
            if (!product) {
                ctx.log.warning(LogMessages.detailsMissing(target));
                return;
            }
            const record = mapDetail(product, resolveDesigner);
            const ok = await ctx.pushData(record, `detail:${record.item_id ?? target}`);
            if (!ok) return;
        } catch (error) {
            ctx.log.warning(`${LogMessages.detailsFailed(target)} (${safeErrorMessage(error)})`);
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
