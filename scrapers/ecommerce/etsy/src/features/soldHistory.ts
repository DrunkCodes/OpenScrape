import type { ActorInput, EtsyCollector, RunContext } from '../types.js';
import { streamCatalog } from './listingSearch.js';
export async function runSoldHistory(input: ActorInput, client: EtsyCollector, ctx: RunContext): Promise<void> {
    for (const shop of input.sellerShopNames ?? []) {
        if (!await ctx.canContinue()) break;
        await streamCatalog(input, client, ctx, { cap: input.soldMaxItems ?? 10, featureType: 'sold_history',
            fetchPage: (page) => client.shopListings(shop, input, page, true) });
    }
}
