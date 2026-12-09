import type { ActorInput, EtsyCollector, RunContext, FeatureType } from '../types.js';
import { partialListing } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
export async function collectListing(url: string, input: ActorInput, client: EtsyCollector, ctx: RunContext, featureType: FeatureType): Promise<void> {
    if (!await ctx.canContinue()) return;
    let row = partialListing(url, featureType);
    try { row = { ...await client.listingDetails(url, input), featureType }; }
    catch { ctx.log.warning(LogMessages.detailsUnavailable); }
    await ctx.pushData(row, `${featureType}:${row.item_id}`);
}
export async function runListingDetails(input: ActorInput, client: EtsyCollector, ctx: RunContext): Promise<void> {
    const urls = [...(input.listingUrls ?? []), ...(input.listingIds ?? []).map((id) => `https://www.etsy.com/listing/${id}`)];
    for (const url of urls) { if (!await ctx.canContinue()) break; await collectListing(url, input, client, ctx, 'listing_details'); }
}
