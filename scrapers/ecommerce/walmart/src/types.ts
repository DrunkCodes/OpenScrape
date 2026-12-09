export type WalmartCountryCode = 'US' | 'CA';

export type FeatureType =
    | 'product_search'
    | 'product_details'
    | 'product_reviews'
    | 'scrape_by_url'
    | 'deals'
    | 'best_sellers'
    | 'category_browse';

export type SearchSortBy =
    | 'RELEVANCE'
    | 'LOWEST_PRICE'
    | 'HIGHEST_PRICE'
    | 'REVIEWS'
    | 'NEWEST'
    | 'BEST_SELLERS';

export type SearchProductCondition = 'ALL' | 'NEW' | 'USED' | 'RENEWED' | 'COLLECTIBLE';

export type SearchDealsFilter = 'NONE' | 'ALL_DISCOUNTS' | 'TODAYS_DEALS';

export type ReviewsSortBy = 'TOP_REVIEWS' | 'MOST_RECENT';

export type ReviewsStarRating =
    | 'ALL'
    | '5_STARS'
    | '4_STARS'
    | '3_STARS'
    | '2_STARS'
    | '1_STARS'
    | 'POSITIVE'
    | 'CRITICAL';

export type BestSellersType =
    | 'BEST_SELLERS'
    | 'GIFT_IDEAS'
    | 'MOST_WISHED_FOR'
    | 'MOVERS_AND_SHAKERS'
    | 'NEW_RELEASES';

export type OfferCondition =
    | 'NEW'
    | 'USED_LIKE_NEW'
    | 'USED_VERY_GOOD'
    | 'USED_GOOD'
    | 'USED_ACCEPTABLE';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface FulfillmentInfo {
    pickupAvailable?: boolean | null;
    pickupToday?: boolean | null;
    pickupEstimate?: string | null;
    deliveryAvailable?: boolean | null;
    deliveryEstimate?: string | null;
    shippingSpeed?: string | null;
    freeShipping?: boolean | null;
    isWalmartPlus?: boolean | null;
    shipsFrom?: string | null;
}

export interface Variant {
    itemId: string | null;
    title: string | null;
    price: number | null;
    wasPrice: number | null;
    inStock: boolean | null;
    imageUrl: string | null;
    url: string | null;
    selectedOptions?: Record<string, string>;
}

export interface RichProductBase {
    featureType: FeatureType;
    country: WalmartCountryCode;
    url: string;
    scrapedAt: string;

    itemId: string | null;
    title: string | null;
    brand: string | null;
    model: string | null;

    price: number | null;
    wasPrice: number | null;
    unitPrice: number | null;
    unitPriceDisplay: string | null;
    savingsAmount: number | null;
    savingsPercent: number | null;
    currency: string;

    rating: number | null;
    reviewCount: number | null;

    badges: string[];
    isSponsored?: boolean;
    isBestSeller?: boolean;
    isRollback?: boolean;
    isClearance?: boolean;
    isWalmartExclusive?: boolean;

    primaryImageUrl: string | null;
    imageUrls?: string[];

    sellerName: string | null;
    sellerId?: string | null;
    isWalmartSeller?: boolean;

    fulfillment?: FulfillmentInfo;

    inStock: boolean | null;
    availabilityText: string | null;
}

export interface ActorInput {
    country?: WalmartCountryCode;

    enableProductSearch?: boolean;
    enableProductDetails?: boolean;
    enableProductReviews?: boolean;
    enableScrapeByUrl?: boolean;
    enableDeals?: boolean;
    enableBestSellers?: boolean;
    enableCategoryBrowse?: boolean;

    // Search
    searchKeywords?: string[];
    searchMaxResultsPerKeyword?: number;
    searchPage?: number;
    searchMaxPages?: number;
    searchSort?: 'best_match' | 'price_low' | 'price_high' | 'rating' | 'newest' | 'best_seller';
    /** When Product Search + Product Reviews are both enabled, scrape reviews for search result item IDs. */
    searchScrapeReviews?: boolean;
    /** Max search-result products to fetch reviews for (per keyword). Defaults to searchMaxResultsPerKeyword. */
    searchReviewsMaxProducts?: number;

    // Details (Walmart uses numeric item IDs)
    itemIds?: string[];
    productUrls?: string[];
    includeVariants?: boolean;
    includeDescription?: boolean;
    includeImages?: boolean;
    includeSpecs?: boolean;
    includeFulfillment?: boolean;
    includeRelated?: boolean;

    // Reviews
    reviewItemIds?: string[];
    reviewsMaxPerProduct?: number;
    reviewsSortBy?: 'recommended' | 'newest' | 'oldest' | 'highest' | 'lowest';

    // Scrape
    scrapeUrls?: string[];
    scrapeMaxPages?: number;

    // Deals
    dealsType?: 'all' | 'rollbacks' | 'clearance' | 'special_buy' | 'flash';
    dealsMaxProducts?: number;
    dealsCategory?: string;

    // Best sellers / trending
    bestSellersCategoryUrls?: string[];
    bestSellersCategoryIds?: string[];
    bestSellerMaxProducts?: number;

    // Category browse
    categoryUrls?: string[];
    categoryMaxProducts?: number;
    categoryMaxPages?: number;

    maxItems?: number;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    headless?: boolean;
    outputFile?: string;
}

export interface BaseRecord {
    featureType: FeatureType;
    country: WalmartCountryCode;
    scrapedAt: string;
    url: string;
}

export interface SearchProductRecord extends RichProductBase {
    featureType: 'product_search';
    keyword: string;
    position: number;
    page: number;
    hasVariants?: boolean;
}

export interface ProductDetailsRecord extends RichProductBase {
    featureType: 'product_details';
    upc?: string | null;
    modelNumber?: string | null;
    shortDescription?: string | null;
    longDescription?: string | null;
    highlights?: string[];
    specifications?: Record<string, string>;
    dimensions?: {
        length?: number | null;
        width?: number | null;
        height?: number | null;
        weight?: number | null;
        unit?: string | null;
    };
    variants?: Variant[];
    variantOptionTypes?: string[];
    hasVariants?: boolean;
    customerPhotoCount?: number | null;
    questionsCount?: number | null;
    returnPolicy?: string | null;
    breadcrumbs?: string[];
    relatedProducts?: Array<{ itemId: string; title: string; price: number | null; url: string }>;
    frequentlyBoughtTogether?: Array<{ itemId: string; title: string; price: number | null; url: string }>;
}
export interface SearchReviewTarget {
    itemId: string;
    keyword?: string | null;
    position?: number | null;
    productTitle?: string | null;
    productAverageRating?: number | null;
    productReviewCount?: number | null;
}

export interface ReviewRecord extends RichProductBase {
    featureType: 'product_reviews';
    reviewId: string | null;
    title: string | null;
    text: string | null;
    rating: number;
    author: string | null;
    reviewDate: string | null;
    verifiedPurchase: boolean | null;
    helpfulVotes: number | null;
    photos: string[];
    purchasedVariant?: string | null;
    /** Present when reviews were triggered from Product Search results. */
    searchKeyword?: string | null;
    searchPosition?: number | null;
    productAverageRating?: number | null;
}

export interface ScrapeByUrlRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    detectedPageType: 'product' | 'search' | 'deals' | 'category' | 'reviews' | 'unknown';
    data: Record<string, unknown>;
}

export interface DealRecord extends RichProductBase {
    featureType: 'deals';
    dealType?: string | null;
    dealBadge?: string | null;
    discountPercent?: number | null;
}

export interface BestSellerRecord extends RichProductBase {
    featureType: 'best_sellers';
    rank: number;
    category?: string | null;
}

export interface CategoryBrowseRecord extends RichProductBase {
    featureType: 'category_browse';
    position: number;
    categoryUrl: string;
}

export type DatasetRecord =
    | SearchProductRecord
    | ProductDetailsRecord
    | ReviewRecord
    | ScrapeByUrlRecord
    | DealRecord
    | BestSellerRecord
    | CategoryBrowseRecord;

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<void>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error?: (msg: string) => void;
    };
    /** Populated by Product Search when searchScrapeReviews is enabled. */
    searchReviewTargets?: SearchReviewTarget[];
}
