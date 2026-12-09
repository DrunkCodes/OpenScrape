import type { ActorInput, EtsyCollector, RunContext } from '../types.js';
export async function runSellerProfile(input: ActorInput, client: EtsyCollector, ctx: RunContext): Promise<void> {
    for (const shop of input.sellerShopNames ?? []) {
        if (!await ctx.canContinue()) break;
        await ctx.pushData(await client.shopProfile(shop, input), `seller_profile:${shop.toLowerCase()}`);
    }
}
