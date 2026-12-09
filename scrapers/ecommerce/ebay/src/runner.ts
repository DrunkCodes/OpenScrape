import type { ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { EbayHttpClient } from './utils/httpClient.js';
import { normalizeInput, itemIdsFromInput } from './normalizeInput.js';
import { parseSellerUsernameList } from './utils/parsing.js';
import { runProductSearch } from './features/productSearch.js';
import { runProductDetails } from './features/productDetails.js';
import { runSellerFeedback } from './features/sellerFeedback.js';
import { runSellerProfile } from './features/sellerProfile.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runCategoryBrowse } from './features/categoryBrowse.js';
import { runDeals } from './features/deals.js';
import { runCatalogProduct } from './features/catalogProduct.js';
import { extractEpidFromUrl } from './parsers/catalogProduct.js';

const EBAY_URL_RE =
    /ebay\.(com|co\.uk|de|fr|it|es|com\.au|ca|at|ch|ie|nl|be|pl|com\.sg|com\.my|ph|com\.hk|com\.mx|com\.br)/i;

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
        const hasItemIds = Boolean(input.itemIds?.length) || itemIdsFromInput(input).length > 0;
        const hasUrls = Boolean(input.productUrls?.length);
        if (!hasItemIds && !hasUrls) {
            throw new Error('Product Details is enabled but itemIds/productUrls is empty.');
        }
    }

    if (input.enableSellerFeedback) {
        const usernames = parseSellerUsernameList(input.sellerUsernames);
        if (!usernames.length) {
            throw new Error('Seller Feedback is enabled but sellerUsernames is empty.');
        }
    }

    if (input.enableSellerProfile) {
        const usernames = parseSellerUsernameList(input.sellerUsernames);
        if (!usernames.length) {
            throw new Error('Seller Profile is enabled but sellerUsernames is empty.');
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
            if (!EBAY_URL_RE.test(url)) {
                throw new Error(`Invalid eBay URL: ${url}`);
            }
        }
    }

    if (input.enableCategoryBrowse) {
        const hasIds = Boolean(input.categoryIds?.length);
        const hasUrls = Boolean(input.categoryUrls?.length);
        if (!hasIds && !hasUrls) {
            throw new Error('Category Browse is enabled but categoryIds/categoryUrls is empty.');
        }
    }

    if (input.enableCatalogProduct) {
        const hasEpids = Boolean(input.catalogEpids?.length);
        const hasUrls = Boolean(input.catalogUrls?.length);
        if (!hasEpids && !hasUrls) {
            throw new Error('Catalog Product is enabled but catalogEpids/catalogUrls is empty.');
        }
        for (const url of input.catalogUrls ?? []) {
            if (!EBAY_URL_RE.test(url)) {
                throw new Error(`Invalid eBay URL: ${url}`);
            }
            if (!extractEpidFromUrl(url)) {
                throw new Error(`Invalid catalog product URL (missing ePID): ${url}`);
            }
        }
    }

    for (const url of input.productUrls ?? []) {
        if (!EBAY_URL_RE.test(url)) {
            throw new Error(`Invalid eBay URL: ${url}`);
        }
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const features: string[] = [];
    if (input.enableProductSearch !== false) features.push('productSearch');
    if (input.enableProductDetails) features.push('product_details');
    if (input.enableSellerFeedback) features.push('seller_feedback');
    if (input.enableSellerProfile) features.push('seller_profile');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.enableCategoryBrowse) features.push('category_browse');
    if (input.enableDeals) features.push('deals');
    if (input.enableCatalogProduct) features.push('catalog_product');
    return features;
}

export async function runActor(
    rawInput: ActorInput,
    client: EbayHttpClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);

    let spendingLimitReached = false;
    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) return false;
            const canContinue = await pushData(record);
            if (!canContinue) {
                spendingLimitReached = true;
                log.info('Spending limit reached — stopping further collection.');
            }
            return canContinue;
        },
        log,
    };

    if (input.enableProductSearch !== false) {
        await runProductSearch(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableProductDetails) {
        await runProductDetails(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableSellerFeedback) {
        await runSellerFeedback(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableSellerProfile) {
        await runSellerProfile(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableScrapeByUrl) {
        await runScrapeByUrl(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableCategoryBrowse) {
        await runCategoryBrowse(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableDeals) {
        await runDeals(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }
    if (input.enableCatalogProduct) {
        await runCatalogProduct(input, client, ctx);
        if (spendingLimitReached) return { spendingLimitReached };
    }

    return { spendingLimitReached };
}
