export type EbayCountryCode =
    | 'US'
    | 'UK'
    | 'DE'
    | 'FR'
    | 'IT'
    | 'ES'
    | 'AU'
    | 'CA'
    | 'AT'
    | 'CH'
    | 'IE'
    | 'NL'
    | 'BE'
    | 'PL'
    | 'SG'
    | 'MY'
    | 'PH'
    | 'HK'
    | 'MX'
    | 'BR';

export type FeatureType =
    | 'product_search'
    | 'product_details'
    | 'seller_feedback'
    | 'scrape_by_url'
    | 'category_browse'
    | 'deals'
    | 'seller_profile'
    | 'seller_products'
    | 'catalog_product';

export type FeedbackRatingFilter = 'all' | 'positive' | 'neutral' | 'negative';

export type SearchSortBy =
    | 'best_match'
    | 'price_lowest'
    | 'price_highest'
    | 'ending_soonest'
    | 'newly_listed'
    | 'distance';

export type SearchCondition =
    | 'all'
    | 'new'
    | 'used'
    | 'not_specified'
    | 'open_box'
    | 'manufacturer_refurbished'
    | 'seller_refurbished'
    | 'for_parts';

export type BuyingFormat = 'buy_it_now' | 'auction' | 'accepts_offers' | 'classified';

export type ShowOnlyFilter =
    | 'free_shipping'
    | 'returns_accepted'
    | 'authorized_seller'
    | 'deals'
    | 'completed_items'
    | 'sold_items';

export type FeedbackPeriod = 'ALL' | '1_MONTH' | '6_MONTHS' | '12_MONTHS';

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
    enableSellerFeedback?: boolean;
    enableSellerProfile?: boolean;
    enableScrapeByUrl?: boolean;
    enableCategoryBrowse?: boolean;
    enableDeals?: boolean;
    enableCatalogProduct?: boolean;

    includeSellerProducts?: boolean;
    sellerProductsMaxResults?: number;

    catalogEpids?: string[];
    catalogUrls?: string[];
    catalogCountry?: EbayCountryCode;

    searchKeyword?: string;
    searchKeywords?: string[];
    searchAmount?: number;
    searchMaxResults?: number;
    searchMaxResultsPerKeyword?: number;
    searchPage?: number;
    searchMaxPages?: number;
    searchCountry?: EbayCountryCode;
    searchSortBy?: SearchSortBy;
    searchSort?: 'best-match' | 'price-asc' | 'price-desc' | 'ending-soonest' | 'newly-listed' | 'distance';
    searchCategoryId?: string;
    searchCategory?: string;
    searchCondition?: 'all' | 'new' | 'used' | 'not-specified' | 'for-parts';
    searchBuyingFormat?: 'all' | 'auction' | 'buy-it-now' | 'best-offer' | 'classified';
    searchShowOnly?: string[];
    searchMinPrice?: number;
    searchMaxPrice?: number;

    itemIds?: string[];
    productUrls?: string[];
    includeDescription?: boolean;
    includeImages?: boolean;
    detailsCountry?: EbayCountryCode;

    sellerUsernames?: string[];
    sellerProfileCountry?: EbayCountryCode;
    feedbackMaxPerSeller?: number;
    feedbackPage?: number;
    feedbackMaxPages?: number;
    feedbackProductId?: string;
    feedbackFilterRating?: FeedbackRatingFilter;
    feedbackPeriod?: 'all' | '1-month' | '6-months' | '12-months';
    feedbackCountry?: EbayCountryCode;

    scrapeUrl?: string;
    scrapeUrls?: string[];
    scrapeUrlCountry?: EbayCountryCode;
    scrapeExtractType?: string;
    scrapeMaxPages?: number;

    categoryIds?: string[];
    categoryUrls?: string[];
    categoryQuery?: string;
    categoryPage?: number;
    categoryMaxPages?: number;
    categoryMaxProducts?: number;
    categoryCountry?: EbayCountryCode;

    dealsCountry?: EbayCountryCode;
    dealsMaxProducts?: number;
    dealsAmount?: number;
    dealsOffset?: number;
    dealsCategoryId?: string;
    dealsMinDiscountPercent?: number;

    maxItems?: number;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    /** @deprecated Browser mode removed — pure HTTP only. Kept for input compatibility. */
    headless?: boolean;
    outputFile?: string;
}

export interface ScrapedProductPartial {
    title?: string | null;
    currentPrice?: number | null;
    currency?: string;
    inStock?: boolean | null;
    productId?: string | null;
    seller?: string | null;
    imageUrl?: string | null;
    imageUrls?: string[];
    condition?: string | null;
    rating?: number | null;
    reviewCount?: number | null;
    description?: string | null;
}

export interface ItemSpecific {
    name: string;
    value: string;
}

export interface SellerInfo {
    username: string | null;
    feedbackScore: number | null;
    feedbackPercentage: number | null;
    feedbackPercent: number | null;
    positiveFeedbackPercent: number | null;
    itemsSold: number | null;
    storeName: string | null;
}

export interface BaseRecord {
    featureType: FeatureType;
    country: EbayCountryCode;
    scrapedAt: string;
    url: string;
}

export interface SearchProductRecord extends BaseRecord {
    featureType: 'product_search';
    itemId: string;
    title: string | null;
    price: number | null;
    currency: string;
    shippingCost: string | null;
    condition: string | null;
    buyingFormat: string | null;
    bidCount: number | null;
    timeLeft: string | null;
    sellerUsername: string | null;
    sellerFeedbackScore: number | null;
    sellerFeedbackPercent: number | null;
    sellerPositiveFeedbackPercent: number | null;
    sellerItemsSold: number | null;
    imageUrl: string | null;
    position: number;
    keyword: string;
}

export interface ProductDetailsRecord extends BaseRecord {
    featureType: 'product_details';
    itemId: string;
    title: string | null;
    price: number | null;
    currency: string;
    condition: string | null;
    buyingFormat: string | null;
    quantity: number | null;
    shipping: string | null;
    itemSpecifics: ItemSpecific[];
    description: string | null;
    imageUrls: string[];
    seller: SellerInfo;
    sellerUsername: string | null;
    sellerFeedbackScore: number | null;
    sellerFeedbackPercent: number | null;
    sellerPositiveFeedbackPercent: number | null;
    sellerItemsSold: number | null;
}

export interface SellerFeedbackRecord extends BaseRecord {
    featureType: 'seller_feedback';
    seller: string;
    feedbackId: string | null;
    feedbackComment: string | null;
    feedbackType: string | null;
    rating: number | null;
    feedbackDate: string | null;
    itemId: string | null;
    title: string | null;
}

export interface SellerProfileRecord extends BaseRecord {
    featureType: 'seller_profile';
    username: string;
    feedbackScore: number | null;
    positiveFeedbackPercent: number | null;
    itemsSold: number | null;
    memberSince: string | null;
    location: string | null;
    storeName: string | null;
    storeDescription: string | null;
    storeUrl: string | null;
}

export interface SellerProductsRecord extends BaseRecord {
    featureType: 'seller_products';
    sellerUsername: string;
    itemId: string;
    title: string | null;
    price: number | null;
    currency: string;
    condition: string | null;
    imageUrl: string | null;
    position: number;
}

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    itemId: string | null;
    title: string | null;
    price: number | null;
    currency: string | null;
    data: Record<string, unknown>;
}

export interface CategoryBrowseRecord extends BaseRecord {
    featureType: 'category_browse';
    itemId: string;
    title: string | null;
    price: number | null;
    currency: string;
    rating: number | null;
    reviewCount: number | null;
    categoryId: string;
    categories: string[];
    position: number;
    imageUrl: string | null;
}

export interface DealRecord extends BaseRecord {
    featureType: 'deals';
    itemId: string;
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

export interface CatalogProductRecord extends BaseRecord {
    featureType: 'catalog_product';
    epid: string;
    title: string | null;
    brand: string | null;
    model: string | null;
    mpn: string | null;
    upc: string | null;
    images: string[];
    aggregateRating: number | null;
    reviewCount: number | null;
    priceRange: string | null;
    listingCount: number | null;
    productSpecs: ItemSpecific[];
    category: string | null;
}

export type DatasetRecord =
    | SearchProductRecord
    | ProductDetailsRecord
    | SellerFeedbackRecord
    | UrlScrapeRecord
    | CategoryBrowseRecord
    | DealRecord
    | SellerProfileRecord
    | SellerProductsRecord
    | CatalogProductRecord;

export interface RunContext {
    /**
     * Push one dataset row (and charge PPE when configured).
     * Returns false when the user's spending limit is reached — callers should stop.
     */
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
}

export interface RunActorResult {
    spendingLimitReached: boolean;
}
