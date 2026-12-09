export type AmazonCountryCode =
    | 'US'
    | 'AU'
    | 'BR'
    | 'CA'
    | 'CN'
    | 'FR'
    | 'DE'
    | 'IN'
    | 'IT'
    | 'MX'
    | 'NL'
    | 'SG'
    | 'ES'
    | 'TR'
    | 'AE'
    | 'GB'
    | 'JP'
    | 'SA'
    | 'PL'
    | 'SE'
    | 'BE'
    | 'EG'
    | 'ZA'
    | 'IE';

export type FeatureType =
    | 'product_search'
    | 'product_details'
    | 'product_offers'
    | 'product_reviews'
    | 'scrape_by_url'
    | 'best_sellers'
    | 'deals';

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

export interface ActorInput {
    country?: string;

    enableProductSearch?: boolean;
    enableProductDetails?: boolean;
    enableProductOffers?: boolean;
    enableProductReviews?: boolean;
    enableScrapeByUrl?: boolean;
    enableBestSellers?: boolean;
    enableDeals?: boolean;

    searchKeyword?: string;
    searchKeywords?: string[];
    searchAmount?: number;
    searchMaxResultsPerKeyword?: number;
    searchPage?: number;
    searchMaxPages?: number;
    searchCountry?: AmazonCountryCode;
    searchSortBy?: SearchSortBy;
    searchSort?: 'relevance' | 'price-asc' | 'price-desc' | 'review-rank' | 'date-desc';
    searchCategory?: string;
    searchProductCondition?: SearchProductCondition;
    searchIsPrime?: boolean;
    searchDealsAndDiscounts?: SearchDealsFilter;
    searchFourStarsAndUp?: boolean;

    detailsAsins?: string | string[];
    detailsCountry?: AmazonCountryCode;
    productAsins?: string[];
    productUrls?: string[];
    includeVariants?: boolean;
    includeDescription?: boolean;
    includeImages?: boolean;

    offersAsins?: string | string[];
    offersCountry?: AmazonCountryCode;
    offersProductCondition?: string;

    reviewsAsin?: string;
    reviewsAsins?: string[];
    reviewsAmount?: number;
    reviewsMaxPerProduct?: number;
    reviewsCountry?: AmazonCountryCode;
    reviewsSortBy?: ReviewsSortBy;
    reviewsSort?: 'recent' | 'helpful';
    reviewsStarRating?: ReviewsStarRating;
    reviewsFilterByStar?: number;
    reviewsVerifiedPurchasesOnly?: boolean;
    reviewsIncludeRatingsOnly?: boolean;

    scrapeUrl?: string;
    scrapeUrls?: string[];
    scrapeUrlCountry?: AmazonCountryCode;
    scrapeExtractType?: string;
    scrapeMaxPages?: number;

    bestSellersCategory?: string;
    bestSellersAmount?: number;
    bestSellersType?: BestSellersType;
    bestSellersCountry?: AmazonCountryCode;
    bestSellerCategoryUrls?: string[];
    bestSellerCategoryIds?: string[];
    bestSellerMaxProducts?: number;

    dealsCountry?: AmazonCountryCode;
    dealsOffset?: number;
    dealsAmount?: number;
    dealsCategories?: string;
    dealsCategory?: string;
    dealsMinProductStarRating?: string;
    dealsPriceRange?: string;
    dealsDiscountRange?: string;
    dealsMinDiscountPercent?: number;
    dealsMaxProducts?: number;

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
    country: AmazonCountryCode;
    scrapedAt: string;
    url: string;
}

export interface SearchProductRecord extends BaseRecord {
    featureType: 'product_search';
    asin: string;
    title: string | null;
    price: number | null;
    currency: string;
    originalPrice: number | null;
    rating: number | null;
    reviewCount: number | null;
    isPrime: boolean | null;
    imageUrl: string | null;
    position: number;
}

export interface ProductDetailsRecord extends BaseRecord {
    featureType: 'product_details';
    asin: string;
    title: string | null;
    price: number | null;
    currency: string;
    originalPrice: number | null;
    inStock: boolean | null;
    rating: number | null;
    reviewCount: number | null;
    brand: string | null;
    seller: string | null;
    description: string | null;
    highlights: string[];
    imageUrls: string[];
    categories: string[];
    availabilityText: string | null;
}

export interface OfferRecord extends BaseRecord {
    featureType: 'product_offers';
    asin: string;
    offerIndex: number;
    seller: string | null;
    price: number | null;
    currency: string;
    condition: string | null;
    shipping: string | null;
    isPrime: boolean | null;
    isFba: boolean | null;
}

export interface ReviewRecord extends BaseRecord {
    featureType: 'product_reviews';
    asin: string;
    reviewId: string | null;
    title: string | null;
    body: string | null;
    rating: number | null;
    author: string | null;
    date: string | null;
    verifiedPurchase: boolean | null;
    helpfulVotes: number | null;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    asin: string | null;
    title: string | null;
    price: number | null;
    currency: string | null;
    data: Record<string, unknown>;
}

export interface BestSellerRecord extends BaseRecord {
    featureType: 'best_sellers';
    asin: string;
    title: string | null;
    price: number | null;
    currency: string;
    rating: number | null;
    reviewCount: number | null;
    rank: number;
    imageUrl: string | null;
    listType: BestSellersType;
    category: string;
}

export interface DealRecord extends BaseRecord {
    featureType: 'deals';
    asin: string;
    title: string | null;
    price: number | null;
    currency: string;
    originalPrice: number | null;
    discountPercent: number | null;
    rating: number | null;
    reviewCount: number | null;
    imageUrl: string | null;
    dealBadge: string | null;
}

export type DatasetRecord =
    | SearchProductRecord
    | ProductDetailsRecord
    | OfferRecord
    | ReviewRecord
    | UrlScrapeRecord
    | BestSellerRecord
    | DealRecord;

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<void>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}
