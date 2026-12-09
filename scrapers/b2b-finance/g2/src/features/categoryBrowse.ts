import type { NormalizedInput, RunContext } from '../types.js';
import type { G2Client } from '../utils/g2Client.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { G2_BASE, mapProduct, slugFromCategoryRef, slugify } from '../utils/mapping.js';
import { collectProductLinks, collectStructuredProducts } from '../utils/parse.js';
import { jitterPause } from '../utils/concurrency.js';

export async function runCategoryBrowse(
    input: NormalizedInput,
    client: G2Client,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!input.categories.length) {
        ctx.log.warning(LogMessages.categorySkip);
        return;
    }

    for (const ref of input.categories) {
        if (!(await state.canContinue(maxItems)) || input.categoryMaxResults <= 0) return;

        const slug = slugFromCategoryRef(ref) ?? slugify(ref);
        ctx.log.info(LogMessages.categoryStart(slug, input.categoryMaxResults));
        await jitterPause();

        const page = await client.get(`${G2_BASE}/categories/${encodeURIComponent(slug)}`);
        if (!page.ok || !page.body) {
            ctx.log.warning(LogMessages.categoryNotFound(slug));
            continue;
        }

        const raw = [...collectStructuredProducts(page.body), ...collectProductLinks(page.body)];
        let pushed = 0;

        for (let i = 0; i < raw.length && pushed < input.categoryMaxResults; i++) {
            if (!(await state.canContinue(maxItems))) return;

            const record = mapProduct(raw[i], 'category_browse', { position: i + 1 });
            record.category = record.category ?? slug;
            record.category_url = record.category_url ?? `${G2_BASE}/categories/${slug}`;
            if (!record.product_name && !record.product_slug) continue;

            const canContinue = await ctx.pushData(record, `category:${slug}:${record.product_slug ?? record.product_url}`);
            if (canContinue === false) return;
            pushed += 1;
        }

        if (pushed === 0) ctx.log.warning(LogMessages.categoryNotFound(slug));
        else ctx.log.info(LogMessages.categoryDone(pushed));
    }
}
