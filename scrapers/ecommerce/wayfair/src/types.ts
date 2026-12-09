// Wayfair Real-Time Data types
// Extends the rich patterns from Amazon actor with home-goods specific fields.

export type WayfairCountryCode = 'US' | 'CA' | 'GB' | 'DE' | 'FR'; // extensible

export type FeatureType =
  | 'product_search'
  | 'product_details'
  | 'product_reviews'
  | 'scrape_by_url'
  | 'deals'
  | 'category_browse'
  | 'product_media';

export interface ActorInput {
  country?: WayfairCountryCode;

  enableProductSearch?: boolean;
  enableProductDetails?: boolean;
  enableProductReviews?: boolean;
  enableScrapeByUrl?: boolean;
  enableDeals?: boolean;
  enableCategoryBrowse?: boolean;
  enableProductMedia?: boolean;

  // Search
  searchKeywords?: string[];
  searchMaxResultsPerKeyword?: number;
  searchMaxPages?: number;
  searchPage?: number;
  searchSort?: string;
  searchMinRating?: number;
  searchVerifiedOnly?: boolean;
  searchOnSaleOnly?: boolean;
  searchIncludeProductDetails?: boolean;

  // Details
  productSkus?: string[];
  productUrls?: string[];
  detailsAsins?: string | string[];
  includeVariants?: boolean;
  includeSpecs?: boolean;
  includeImages?: boolean;
  includeDescription?: boolean;

  // Reviews
  reviewsSkus?: string[];
  reviewsAsins?: string[];
  reviewsMaxPerProduct?: number;
  reviewsAmount?: number;
  reviewsSortBy?: 'recent' | 'helpful';
  reviewsSort?: string;

  // Scrape
  scrapeUrls?: string[];
  scrapeMaxPages?: number;

  // Deals
  dealsMaxProducts?: number;
  dealsAmount?: number;
  dealsMinDiscountPercent?: number;
  dealsCategory?: string;
  dealsOffset?: number;

  // Category / Best Sellers (support aliases from plan)
  categoryUrls?: string[];
  categorySlugs?: string[];
  categoryMaxProducts?: number;
  categoryType?: 'all' | 'best_sellers' | 'top_rated' | 'new';

  bestSellerCategoryUrls?: string[];
  bestSellerCategoryIds?: string[];
  bestSellerMaxProducts?: number;
  bestSellersCategory?: string;
  bestSellersAmount?: number;

  // Media
  mediaSkus?: string[];

  maxItems?: number;
  proxyConfiguration?: any;
  useProxy?: boolean;
  headless?: boolean;
  outputFile?: string;
}

export interface BaseRecord {
  featureType: FeatureType;
  country: WayfairCountryCode;
  scrapedAt: string;
  url: string;
}

// Rich search record
export interface SearchRecord extends BaseRecord {
  featureType: 'product_search';
  sku: string;
  title: string | null;
  brand: string | null;
  price: number | null;
  wasPrice: number | null;
  discountPercent: number | null;
  currency: string;
  rating: number | null;
  reviewCount: number | null;
  isWayfairVerified: boolean | null;
  primaryImageUrl: string | null;
  position: number;
  shippingInfo: string | null;
}

/** Search row enriched with optional PDP fields (single merged dataset row) */
export interface MergedSearchRecord extends SearchRecord {
  hasFullDetails: boolean;
  detailsError: string | null;
  inStock: boolean | null;
  availabilityText: string | null;
  freeShipping: boolean | null;
  shipsWithin: string | null;
  deliveryEstimate: string | null;
  ratingBreakdown: Record<string, number> | null;
  description: string | null;
  highlights: string[];
  specifications: Record<string, string | number>;
  dimensions: Dimensions | null;
  materials: string[];
  assemblyRequired: boolean | null;
  variants: any[];
  imageUrls: string[];
  customerPhotoCount: number | null;
  qAndACount: number | null;
  breadcrumbs: string[];
  categories: string[];
  fulfilledBy: string | null;
}

// Very rich details
export interface Dimensions {
  width: number | null;
  height: number | null;
  depth: number | null;
  weight: number | null;
  unit: string | null;
}

export interface ProductDetailsRecord extends BaseRecord {
  featureType: 'product_details';
  sku: string;
  title: string | null;
  brand: string | null;
  price: number | null;
  wasPrice: number | null;
  discountPercent: number | null;
  currency: string;
  inStock: boolean | null;
  availabilityText: string | null;
  freeShipping: boolean | null;
  shipsWithin: string | null;
  deliveryEstimate: string | null;
  rating: number | null;
  reviewCount: number | null;
  ratingBreakdown: Record<string, number> | null;
  isWayfairVerified: boolean | null;
  description: string | null;
  highlights: string[];
  specifications: Record<string, string | number>;
  dimensions: Dimensions | null;
  materials: string[];
  assemblyRequired: boolean | null;
  variants: any[];
  imageUrls: string[];
  customerPhotoCount: number | null;
  qAndACount: number | null;
  breadcrumbs: string[];
  categories: string[];
  fulfilledBy: string | null;
}

// Reviews
export interface ReviewRecord extends BaseRecord {
  featureType: 'product_reviews';
  sku: string;
  reviewId: string | null;
  rating: number | null;
  title: string | null;
  body: string | null;
  author: string | null;
  date: string | null;
  verifiedPurchase: boolean | null;
  helpfulVotes: number | null;
  photos: string[];
}

// Deals
export interface DealRecord extends BaseRecord {
  featureType: 'deals';
  sku: string;
  title: string | null;
  price: number | null;
  wasPrice: number | null;
  discountPercent: number | null;
  dealType: string | null;
  isWayfairVerified: boolean | null;
  imageUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
}

// Category browse
export interface CategoryBrowseRecord extends BaseRecord {
  featureType: 'category_browse';
  sku: string;
  title: string | null;
  rank: number;
  price: number | null;
  rating: number | null;
  isWayfairVerified: boolean | null;
  categoryName: string | null;
}

// Media
export interface MediaRecord extends BaseRecord {
  featureType: 'product_media';
  sku: string;
  media: {
    primary: string | null;
    gallery: string[];
    customerPhotos: string[];
    videos: string[];
  };
  totalImages: number;
  customerPhotoCount: number;
}

export type DatasetRecord =
  | SearchRecord
  | MergedSearchRecord
  | ProductDetailsRecord
  | ReviewRecord
  | DealRecord
  | CategoryBrowseRecord
  | MediaRecord
  | any; // scrape_by_url flexible

export interface SearchProductRef {
  sku: string;
  url: string;
}

export interface RunContext {
  pushData: (record: DatasetRecord) => Promise<void>;
  log: {
    info: (msg: string) => void;
    warning: (msg: string) => void;
    error: (msg: string) => void;
  };
}
