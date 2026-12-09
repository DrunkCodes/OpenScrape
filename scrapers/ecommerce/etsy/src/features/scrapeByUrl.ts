import type { ActorInput, EtsyCollector, RunContext } from '../types.js';
import { listingId, shopName } from '../utils/mapping.js';
import { collectListing } from './listingDetails.js';
import { streamCatalog } from './listingSearch.js';
export async function runScrapeByUrl(input: ActorInput, client: EtsyCollector, ctx: RunContext): Promise<void> {
    for (const url of input.scrapeUrls ?? []) {
        if (!await ctx.canContinue()) break;
        if (listingId(url)) { await collectListing(url, input, client, ctx, 'scrape_by_url'); continue; }
        const shop = shopName(url);
        if (shop) {
            const sold = new URL(url).pathname.endsWith('/sold');
            await streamCatalog(input, client, ctx, { cap: input.scrapeMaxResults ?? 10, featureType: 'scrape_by_url',
                fetchPage: (page) => client.shopListings(shop, input, page, sold) });
        } else {
            const keyword = decodeURIComponent(new URL(url).pathname.split('/market/')[1]).replace(/_/g, ' ');
            await streamCatalog(input, client, ctx, { cap: input.scrapeMaxResults ?? 10, featureType: 'scrape_by_url', keyword,
                fetchPage: (page) => client.searchListings(keyword, input, page) });
        }
    }
}
