import type { ActorInput, RunContext } from '../types.js';
import type { EbayHttpClient } from '../utils/httpClient.js';
import {
    buildDealsUrl,
    DEALS_WAIT_SELECTOR,
    filterDealsByDiscount,
    hasMoreDeals,
    parseDealsPage,
} from '../parsers/deals.js';

export async function runDeals(
    input: ActorInput,
    client: EbayHttpClient,
    ctx: RunContext,
): Promise<void> {
    const country = input.dealsCountry ?? 'US';
    const amount = Math.min(Math.max(input.dealsMaxProducts ?? input.dealsAmount ?? 50, 1), 100);
    const minDiscount = Math.max(0, input.dealsMinDiscountPercent ?? 0);
    let offset = Math.max(0, input.dealsOffset ?? 0);

    ctx.log.info(`Deals: ${country}, offset ${offset}, target ${amount}, min discount ${minDiscount}%`);

    const collected: ReturnType<typeof parseDealsPage> = [];
    const pageSize = 24;
    let pagesFetched = 0;
    const maxPages = 10;

    while (collected.length < amount && pagesFetched < maxPages) {
        const url = buildDealsUrl(country, offset, { categoryId: input.dealsCategoryId });
        ctx.log.info(`Fetching deals offset ${offset}: ${url}`);

        const { html, $ } = await client.fetchCheerio(url, {
            country,
            waitSelector: DEALS_WAIT_SELECTOR,
        });

        const pageDeals = filterDealsByDiscount(parseDealsPage(html, $, country, url), minDiscount);
        if (!pageDeals.length) {
            ctx.log.info(`No deals found at offset ${offset}`);
            break;
        }

        collected.push(...pageDeals);
        pagesFetched += 1;

        if (!hasMoreDeals(html, offset, pageSize) || collected.length >= amount) break;
        offset += pageSize;
    }

    let pushed = 0;
    for (const deal of collected.slice(0, amount)) {
        const canContinue = await ctx.pushData(deal);
        if (!canContinue) {
            ctx.log.info(`Deals: pushed ${pushed} record(s) (spending limit reached)`);
            return;
        }
        pushed += 1;
    }

    ctx.log.info(`Deals: pushed ${pushed} record(s)`);
}
