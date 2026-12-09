import { RealtorClient } from '../utils/client.js';
import { parsePropertySearchResults } from '../parsers/propertySearch.js';
import type { PropertySearchInput, PropertyResult, RunContext } from '../types.js';

const BASE_URL = 'https://www.realtor.com';

function buildSearchUrl(input: PropertySearchInput): string {
    const location = input.location || '';
    const zipCode = input.zipCode || '';

    if (zipCode) {
        return `${BASE_URL}/realestateandhomes-search/zip_${zipCode}`;
    }

    const formatted = location
        .replace(/,\s*/g, '_')
        .replace(/\s+/g, '-')
        .replace(/[^a-zA-Z0-9_-]/g, '');

    return `${BASE_URL}/realestateandhomes-search/${formatted}`;
}

function buildSearchParams(input: PropertySearchInput): Record<string, string | number | boolean | undefined> {
    const params: Record<string, string | number | boolean | undefined> = {};

    if (input.propertyType?.length) params.property_type = input.propertyType.join(',');
    if (input.minPrice) params.price_min = input.minPrice;
    if (input.maxPrice) params.price_max = input.maxPrice;
    if (input.minBeds) params.beds_min = input.minBeds;
    if (input.maxBeds) params.beds_max = input.maxBeds;
    if (input.minBaths) params.baths_min = input.minBaths;
    if (input.maxBaths) params.baths_max = input.maxBaths;
    if (input.minSqft) params.sqft_min = input.minSqft;
    if (input.maxSqft) params.sqft_max = input.maxSqft;
    if (input.daysOnMarket) params.dom_max = input.daysOnMarket;
    if (input.yearBuiltMin) params.year_built_min = input.yearBuiltMin;
    if (input.yearBuiltMax) params.year_built_max = input.yearBuiltMax;
    if (input.hasPool) params.pool = true;
    if (input.hasGarage) params.garage = true;
    if (input.status?.length) params.status = input.status.join(',');

    return params;
}

export async function runPropertySearch(
    input: PropertySearchInput,
    client: RealtorClient,
    ctx: RunContext,
    maxResults: number,
): Promise<void> {
    const perPage = input.perPage || 20;
    let page = input.page || 1;
    let hasMore = true;
    let totalResults = 0;

    ctx.log.info(`Starting property search for: ${input.location || input.zipCode || 'unknown'}`);

    while (totalResults < maxResults && hasMore) {
        const url = buildSearchUrl(input);
        const searchParams = buildSearchParams({ ...input, page });

        try {
            const html = await client.fetchHtml(url, { searchParams });
            const results = parsePropertySearchResults(html);

            if (results.length === 0) {
                ctx.log.info(`No results on page ${page} — stopping`);
                hasMore = false;
                break;
            }

            for (const result of results) {
                if (totalResults >= maxResults) break;
                await ctx.pushData(result as unknown as Record<string, unknown>, result.propertyId);
                totalResults++;
            }

            ctx.log.info(`Page ${page}: ${results.length} results (total: ${totalResults})`);
            page += 1;

            if (totalResults < maxResults) {
                // Short gap for server throughput (sticky session absorbs burst)
                await new Promise((r) => setTimeout(r, 200 + Math.random() * 300));
            }
        } catch (err: any) {
            ctx.log.error(`Search failed on page ${page}: ${err.message}`);
            if (totalResults === 0) {
                ctx.log.warning(
                    'Realtor Kasada wall — use residential US sticky proxy. On Linux servers curl-impersonate Chrome TLS is preferred.',
                );
            }
            break;
        }
    }

    ctx.log.info(`Property search complete: ${totalResults} results`);
}