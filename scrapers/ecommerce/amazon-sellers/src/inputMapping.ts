import type { NormalizedInput, ScraperInput, SourceMode } from './types.js';

/**
 * Build one engine input per enabled source. Each entry carries its own
 * seller budget; the runner executes them in order, each capped by its own
 * max-sellers setting (plus the free-tier sample cap).
 */
export interface SourcePlan {
    source: SourceMode;
    keywords: string[];
    category: string | null;
    asins: string[];
    directSellerIds: string[];
    maxSellers: number;
    foundViaLabel: string;
}

export function buildSourcePlans(input: NormalizedInput): SourcePlan[] {
    const plans: SourcePlan[] = [];

    if (input.keywordSearch.enabled && input.keywordSearch.keywords.length) {
        plans.push({
            source: 'keyword',
            keywords: input.keywordSearch.keywords,
            category: null,
            asins: [],
            directSellerIds: [],
            maxSellers: input.keywordSearch.maxSellers,
            foundViaLabel: 'keyword',
        });
    }

    if (input.categoryRankings.enabled && input.categoryRankings.category) {
        plans.push({
            source: input.categoryRankings.rankList,
            keywords: [],
            category: input.categoryRankings.category,
            asins: [],
            directSellerIds: [],
            maxSellers: input.categoryRankings.maxSellers,
            foundViaLabel: input.categoryRankings.rankList,
        });
    }

    if (input.listingUrls.enabled && input.listingUrls.urls.length) {
        plans.push({
            source: 'category-url',
            keywords: [],
            category: input.listingUrls.urls[0],
            asins: [],
            directSellerIds: [],
            maxSellers: input.listingUrls.maxSellers,
            foundViaLabel: 'listing-url',
        });
    }

    if (input.sellerList.enabled && input.sellerList.sellerIds.length) {
        plans.push({
            source: 'keyword',
            keywords: [],
            category: null,
            asins: [],
            directSellerIds: input.sellerList.sellerIds,
            maxSellers: input.sellerList.sellerIds.length,
            foundViaLabel: 'seller-list',
        });
    }

    if (input.productLinks.enabled && input.productLinks.asins.length) {
        plans.push({
            source: 'keyword',
            keywords: [],
            category: null,
            asins: input.productLinks.asins,
            directSellerIds: [],
            maxSellers: Math.max(input.productLinks.asins.length * 3, input.productLinks.maxOffersPerProduct),
            foundViaLabel: 'product-links',
        });
    }

    return plans;
}

/** Engine input for a single plan (no engine feature is shared across plans). */
export function planToScraperInput(plan: SourcePlan, input: NormalizedInput): ScraperInput {
    return {
        source: plan.source,
        keywords: plan.keywords,
        category: plan.category ?? undefined,
        asins: plan.asins,
        country: input.country,
        maxSellers: plan.maxSellers,
        maxPages: input.maxDepth,
        maxOffersPerProduct: plan.source === 'keyword' && !plan.asins.length
            ? input.productLinks.maxOffersPerProduct
            : input.productLinks.maxOffersPerProduct,
        concurrency: input.concurrency,
        harvestWebsiteEmails: input.enableLeadDetails && input.includeEmailsFromWebsites,
        websiteEmailMaxPages: 4,
        countProducts: input.enableLeadDetails,
    };
}
