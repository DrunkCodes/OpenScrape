import type { ActorInput, EtsyCollector, RunContext } from '../types.js';
import { streamCatalog } from './listingSearch.js';
export async function runSellerListings(input: ActorInput, client: EtsyCollector, ctx: RunContext): Promise<void> {
    for (const shop of input.sellerShopNames ?? []) {
        if (!await ctx.canContinue()) break;
        await streamCatalog(input, client, ctx, { cap: input.sellerMaxListings ?? 10, featureType: 'seller_listings',
            fetchPage: (page) => client.shopListings(shop, input, page) });
    }
}
