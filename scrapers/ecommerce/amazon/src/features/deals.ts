import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import { buildDealsUrl, hasMoreDeals, parseDealsPage } from '../parsers/deals.js';

export async function runDeals(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = input.dealsCountry ?? 'US';
    const amount = Math.min(Math.max(input.dealsAmount ?? 30, 1), 500);
    let offset = Math.max(0, input.dealsOffset ?? 0);
    if (offset % 30 !== 0) {
        ctx.log.warning(`dealsOffset ${offset} is not a multiple of 30 — rounding down`);
        offset = Math.floor(offset / 30) * 30;
    }

    const filterOptions = {
        categories: input.dealsCategories,
        minProductStarRating: input.dealsMinProductStarRating,
        priceRange: input.dealsPriceRange,
        discountRange: input.dealsDiscountRange,
    };

    ctx.log.info(`Deals: ${country}, offset ${offset}, target ${amount}`);

    const collected: ReturnType<typeof parseDealsPage> = [];

    while (collected.length < amount) {
        const url = buildDealsUrl(country, offset, filterOptions);
        ctx.log.info(`Fetching deals offset ${offset}: ${url}`);

        const { html, $ } = await client.fetchCheerio(url, {
            country,
            waitSelector: '[data-testid="deal-card"], .DealGridItem-module__dealItem, .dcl-product-wrapper, [data-asin]',
        });

        const pageDeals = parseDealsPage(html, $, country, url);
        if (!pageDeals.length) break;

        collected.push(...pageDeals);
        if (!hasMoreDeals(html, offset) || collected.length >= amount) break;
        offset += 30;
    }

    for (const deal of collected.slice(0, amount)) {
        await ctx.pushData(deal);
    }

    ctx.log.info(`Deals: pushed ${Math.min(collected.length, amount)} record(s)`);
}
