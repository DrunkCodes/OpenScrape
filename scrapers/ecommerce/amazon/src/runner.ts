import type { ActorInput, DatasetRecord, RunContext } from './types.js';
import type { AmazonHttpClient } from './utils/httpClient.js';
import { normalizeInput } from './normalizeInput.js';
import { runProductSearch } from './features/productSearch.js';
import { runProductDetails } from './features/productDetails.js';
import { runProductOffers } from './features/productOffers.js';
import { runProductReviews } from './features/productReviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runBestSellers } from './features/bestSellers.js';
import { runDeals } from './features/deals.js';
import { parseAsinList } from './utils/parsing.js';
import { resolveBestSellersCategories } from './parsers/bestSellers.js';

const AMAZON_URL_RE =
    /amazon\.(com|ca|co\.uk|de|fr|it|es|nl|be|se|pl|tr|ie|ae|sa|eg|in|sg|com\.au|co\.jp|com\.mx|com\.br|cn|co\.za)/i;

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableProductSearch !== false) {
        const keywords = input.searchKeywords?.length
            ? input.searchKeywords
            : input.searchKeyword?.trim()
              ? [input.searchKeyword.trim()]
              : [];
        if (!keywords.length) {
            throw new Error('Product Search is enabled but searchKeywords is empty.');
        }
    }

    if (input.enableProductDetails) {
        const hasAsins = Boolean(input.productAsins?.length) || parseAsinList(input.detailsAsins).length > 0;
        const hasUrls = Boolean(input.productUrls?.length);
        if (!hasAsins && !hasUrls) {
            throw new Error('Product Details is enabled but productAsins/productUrls is empty.');
        }
    }

    if (input.enableProductOffers) {
        const asins = parseAsinList(input.offersAsins);
        if (!asins.length && !input.productAsins?.length) {
            throw new Error('Product Offers is enabled but offersAsins is empty.');
        }
    }

    if (input.enableProductReviews) {
        const asins = input.reviewsAsins?.length
            ? parseAsinList(input.reviewsAsins)
            : parseAsinList(input.reviewsAsin);
        if (!asins.length) {
            throw new Error('Product Reviews is enabled but reviewsAsins is empty.');
        }
        const star = input.reviewsFilterByStar;
        if (star !== undefined && star !== 0 && (star < 1 || star > 5)) {
            throw new Error('reviewsFilterByStar must be 0 (all) or 1–5.');
        }
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls?.length
            ? input.scrapeUrls
            : input.scrapeUrl?.trim()
              ? [input.scrapeUrl.trim()]
              : [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!AMAZON_URL_RE.test(url)) {
                throw new Error(`Invalid Amazon URL: ${url}`);
            }
        }
    }

    if (input.enableBestSellers) {
        const categories = resolveBestSellersCategories(input);
        if (!categories.length) {
            throw new Error('Best Sellers is enabled but bestSellerCategoryUrls/Ids is empty.');
        }
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableProductSearch !== false) features.push('product_search');
    if (input.enableProductDetails) features.push('product_details');
    if (input.enableProductOffers) features.push('product_offers');
    if (input.enableProductReviews) features.push('product_reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableBestSellers) features.push('best_sellers');
    if (input.enableDeals) features.push('deals');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: AmazonHttpClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    const ctx: RunContext = { pushData, log };

    if (input.enableProductSearch !== false) {
        await runProductSearch(input, client, ctx);
    }
    if (input.enableProductDetails) {
        await runProductDetails(input, client, ctx);
    }
    if (input.enableProductOffers) {
        await runProductOffers(input, client, ctx);
    }
    if (input.enableProductReviews) {
        await runProductReviews(input, client, ctx);
    }
    if (input.enableScrapeByUrl) {
        await runScrapeByUrl(input, client, ctx);
    }
    if (input.enableBestSellers) {
        await runBestSellers(input, client, ctx);
    }
    if (input.enableDeals) {
        await runDeals(input, client, ctx);
    }
}
