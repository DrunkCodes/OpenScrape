import type { ActorInput, DatasetRecord, RunContext } from './types.js';
import type { WalmartHttpClient } from './utils/httpClient.js';
import { normalizeInput } from './normalizeInput.js';

// Feature runners are loaded dynamically so we can develop one feature at a time without breaking the whole actor.

const WALMART_URL_RE = /walmart\.(com|ca)/i;

function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableProductSearch !== false) features.push('product_search');
    if (input.enableProductDetails) features.push('product_details');
    if (input.enableProductReviews) features.push('product_reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableDeals) features.push('deals');
    if (input.enableBestSellers) features.push('best_sellers');
    if (input.enableCategoryBrowse) features.push('category_browse');
    return features;
}

export function validateInput(input: ActorInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableProductSearch !== false) {
        const keywords = input.searchKeywords?.length
            ? input.searchKeywords
            : [];
        if (!keywords.length) {
            throw new Error('Product Search is enabled but searchKeywords is empty.');
        }
    }

    if (input.enableProductDetails) {
        const hasIds = Boolean(input.itemIds?.length);
        const hasUrls = Boolean(input.productUrls?.length);
        if (!hasIds && !hasUrls) {
            throw new Error('Product Details is enabled but itemIds/productUrls is empty.');
        }
    }

    if (input.enableProductReviews) {
        const ids = input.reviewItemIds?.length ? input.reviewItemIds : [];
        const fromSearch = input.searchScrapeReviews && input.enableProductSearch !== false;
        if (!ids.length && !fromSearch) {
            throw new Error(
                'Product Reviews is enabled but reviewItemIds is empty. Add item IDs or enable searchScrapeReviews with Product Search.',
            );
        }
    }

    if (input.enableScrapeByUrl) {
        const urls = input.scrapeUrls?.length ? input.scrapeUrls : [];
        if (!urls.length) {
            throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
        }
        for (const url of urls) {
            if (!WALMART_URL_RE.test(url)) {
                throw new Error(`Invalid Walmart URL: ${url}`);
            }
        }
    }

    if (input.enableDeals && !input.dealsMaxProducts) {
        // ok, has default in feature
    }

    if (input.enableBestSellers) {
        const hasCat = (input.bestSellersCategoryUrls?.length || input.bestSellersCategoryIds?.length);
        if (!hasCat) {
            // best sellers can also work without explicit category in some cases; allow for now
        }
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: WalmartHttpClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    const ctx: RunContext = { pushData, log, searchReviewTargets: [] };

    const runFeature = async (name: string, fn: () => Promise<void>) => {
        try {
            await fn();
        } catch (e: any) {
            log.warning(`${name} failed: ${e?.message || e}`);
        }
    };

    const searchEnabled = input.enableProductSearch !== false;
    const detailsEnabled = Boolean(input.enableProductDetails);
    // PDP fetches fail more often after a search session — run details first when both are on.
    const detailsBeforeSearch = searchEnabled && detailsEnabled;

    if (detailsBeforeSearch) {
        const { runProductDetails } = await import('./features/productDetails.js');
        await runFeature('Product Details', () => runProductDetails(input, client, ctx));
    }
    if (searchEnabled) {
        const { runProductSearch } = await import('./features/productSearch.js');
        await runFeature('Product Search', () => runProductSearch(input, client, ctx));
    }
    if (detailsEnabled && !detailsBeforeSearch) {
        const { runProductDetails } = await import('./features/productDetails.js');
        await runFeature('Product Details', () => runProductDetails(input, client, ctx));
    }
    if (input.enableProductReviews) {
        const { runProductReviews } = await import('./features/productReviews.js');
        await runFeature('Product Reviews', () => runProductReviews(input, client, ctx));
    }
    if (input.enableScrapeByUrl) {
        const { runScrapeByUrl } = await import('./features/scrapeByUrl.js');
        await runFeature('Scrape By URL', () => runScrapeByUrl(input, client, ctx));
    }
    if (input.enableDeals) {
        const { runDeals } = await import('./features/deals.js');
        await runFeature('Deals', () => runDeals(input, client, ctx));
    }
    if (input.enableBestSellers) {
        const { runBestSellers } = await import('./features/bestSellers.js');
        await runFeature('Best Sellers', () => runBestSellers(input, client, ctx));
    }
    if (input.enableCategoryBrowse) {
        const { runCategoryBrowse } = await import('./features/categoryBrowse.js');
        await runFeature('Category Browse', () => runCategoryBrowse(input, client, ctx));
    }
}
