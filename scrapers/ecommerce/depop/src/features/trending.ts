import type { ActorInput, RunContext } from '../types.js';
import type { DepopClient } from '../utils/depopClient.js';
import { mapTrendingProduct } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import type { DepopRunState } from '../utils/runState.js';

const CATEGORY_QUERIES: Record<string, string> = {
    womens: 'women',
    mens: 'men',
    streetwear: 'streetwear',
    vintage: 'vintage',
    footwear: 'shoes sneakers',
    shoes: 'shoes',
    jeans: 'jeans',
    dresses: 'dress',
    bags: 'bag',
    accessories: 'accessories',
    y2k: '#y2k',
};

export async function runTrending(
    input: ActorInput,
    client: DepopClient,
    ctx: RunContext,
    state: DepopRunState,
    maxItems: number,
): Promise<void> {
    const country = (input.country as 'US' | 'UK' | 'AU') ?? 'US';
    client.setCountry(country);

    const maxTrending = Math.min(Math.max(input.trendingMaxItems ?? 30, 1), 200);
    const category = (input.trendingCategory ?? 'streetwear').trim().toLowerCase();
    const what = CATEGORY_QUERIES[category] ?? category;

    ctx.log.info(LogMessages.trendingStart(what, maxTrending));

    let offsetId: string | undefined;
    let rank = 0;
    let page = 0;

    while (rank < maxTrending && page < 20 && (await state.canContinue(maxItems))) {
        page += 1;
        const limit = Math.min(24, maxTrending - rank);
        const result = await client.searchProducts({
            what,
            limit,
            offsetId,
            sort: 'newly_listed',
        });

        if (!result.objects.length) break;

        for (const product of result.objects) {
            if (rank >= maxTrending) break;
            if (!(await state.canContinue(maxItems))) break;
            const id = product.id != null ? String(product.id) : String(product.slug ?? '');
            if (!id) continue;
            rank += 1;
            const ok = await ctx.pushData(mapTrendingProduct(product, country, rank), `trending:${id}`);
            if (!ok) {
                ctx.log.info(LogMessages.trendingDone(rank));
                return;
            }
        }

        if (result.meta.end || !result.meta.last_offset_id) break;
        offsetId = result.meta.last_offset_id;
    }

    ctx.log.info(LogMessages.trendingDone(rank));
}
