import type { ActorInput, RunContext } from '../types.js';
import type { AmazonHttpClient } from '../utils/httpClient.js';
import {
    buildBestSellersUrl,
    hasNextBestSellersPage,
    parseBestSellersPage,
    resolveBestSellersCategories,
} from '../parsers/bestSellers.js';

export async function runBestSellers(
    input: ActorInput,
    client: AmazonHttpClient,
    ctx: RunContext,
): Promise<void> {
    const categories = resolveBestSellersCategories(input);
    if (!categories.length) {
        ctx.log.warning('Best Sellers enabled but no category URLs/IDs — skipping');
        return;
    }

    const country = input.bestSellersCountry ?? 'US';
    const amount = Math.min(Math.max(input.bestSellersAmount ?? 50, 1), 500);
    const listType = input.bestSellersType ?? 'BEST_SELLERS';

    let total = 0;

    for (const category of categories) {
        ctx.log.info(`Best Sellers: category "${category}" (${listType}) on ${country}, target ${amount}`);

        const collected: ReturnType<typeof parseBestSellersPage> = [];
        let page = 1;

        while (collected.length < amount) {
            const url = buildBestSellersUrl(category, country, listType, page);
            ctx.log.info(`Fetching best sellers page ${page}: ${url}`);

            const { html, $ } = await client.fetchCheerio(url, {
                country,
                waitSelector: '#gridItemRoot, .zg-item-immersion, .p13n-sc-uncoverable-faceout',
            });

            const pageItems = parseBestSellersPage(html, $, country, url, category, listType, collected.length);
            if (!pageItems.length) break;

            collected.push(...pageItems);
            if (!hasNextBestSellersPage(html, page) || collected.length >= amount) break;
            page += 1;
        }

        for (const item of collected.slice(0, amount)) {
            await ctx.pushData(item);
            total += 1;
        }

        ctx.log.info(`Best Sellers "${category}": pushed ${Math.min(collected.length, amount)} record(s)`);
    }

    ctx.log.info(`Best Sellers total: ${total} record(s)`);
}
