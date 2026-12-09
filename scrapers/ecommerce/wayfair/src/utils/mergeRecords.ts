import type { ProductDetailsRecord, SearchRecord, MergedSearchRecord } from '../types.js';
import { nowIso } from './parsing.js';

const DETAIL_ONLY_DEFAULTS = {
  inStock: null,
  availabilityText: null,
  freeShipping: null,
  shipsWithin: null,
  deliveryEstimate: null,
  ratingBreakdown: null,
  description: null,
  highlights: [] as string[],
  specifications: {} as Record<string, string | number>,
  dimensions: null,
  materials: [] as string[],
  assemblyRequired: null,
  variants: [] as any[],
  imageUrls: [] as string[],
  customerPhotoCount: null,
  qAndACount: null,
  breadcrumbs: [] as string[],
  categories: [] as string[],
  fulfilledBy: null,
  detailsError: null as string | null,
};

/** Merge a search SERP row with optional PDP details into one dataset record. */
export function mergeSearchWithDetails(
  search: SearchRecord,
  details: ProductDetailsRecord | null,
  detailsError: string | null = null,
): MergedSearchRecord {
  const hasFullDetails = !!details && !detailsError;

  if (!details) {
    return {
      ...search,
      ...DETAIL_ONLY_DEFAULTS,
      hasFullDetails: false,
      detailsError,
      scrapedAt: nowIso(),
    };
  }

  return {
    featureType: 'product_search',
    country: search.country,
    url: details.url || search.url,
    sku: search.sku,
    position: search.position,
    shippingInfo: search.shippingInfo,
    primaryImageUrl: search.primaryImageUrl || details.imageUrls[0] || null,

    title: details.title || search.title,
    brand: details.brand || search.brand,
    price: details.price ?? search.price,
    wasPrice: details.wasPrice ?? search.wasPrice,
    discountPercent: details.discountPercent ?? search.discountPercent,
    currency: details.currency || search.currency,
    rating: details.rating ?? search.rating,
    reviewCount: details.reviewCount ?? search.reviewCount,
    isWayfairVerified: details.isWayfairVerified ?? search.isWayfairVerified,

    inStock: details.inStock,
    availabilityText: details.availabilityText,
    freeShipping: details.freeShipping,
    shipsWithin: details.shipsWithin,
    deliveryEstimate: details.deliveryEstimate,
    ratingBreakdown: details.ratingBreakdown,
    description: details.description,
    highlights: details.highlights,
    specifications: details.specifications,
    dimensions: details.dimensions,
    materials: details.materials,
    assemblyRequired: details.assemblyRequired,
    variants: details.variants,
    imageUrls: details.imageUrls,
    customerPhotoCount: details.customerPhotoCount,
    qAndACount: details.qAndACount,
    breadcrumbs: details.breadcrumbs,
    categories: details.categories,
    fulfilledBy: details.fulfilledBy,

    hasFullDetails,
    detailsError: null,
    scrapedAt: nowIso(),
  };
}

/** Stable field order for Apify dataset table columns (important fields first). */
export function formatMergedRecordForDataset(record: MergedSearchRecord): MergedSearchRecord {
  return {
    position: record.position,
    sku: record.sku,
    title: record.title,
    brand: record.brand,
    price: record.price,
    wasPrice: record.wasPrice,
    discountPercent: record.discountPercent,
    currency: record.currency,
    rating: record.rating,
    reviewCount: record.reviewCount,
    isWayfairVerified: record.isWayfairVerified,
    hasFullDetails: record.hasFullDetails,
    detailsError: record.detailsError,
    url: record.url,
    primaryImageUrl: record.primaryImageUrl,
    country: record.country,
    shippingInfo: record.shippingInfo,
    inStock: record.inStock,
    availabilityText: record.availabilityText,
    shipsWithin: record.shipsWithin,
    freeShipping: record.freeShipping,
    description: record.description,
    specifications: record.specifications,
    dimensions: record.dimensions,
    materials: record.materials,
    assemblyRequired: record.assemblyRequired,
    highlights: record.highlights,
    variants: record.variants,
    imageUrls: record.imageUrls,
    ratingBreakdown: record.ratingBreakdown,
    customerPhotoCount: record.customerPhotoCount,
    qAndACount: record.qAndACount,
    breadcrumbs: record.breadcrumbs,
    categories: record.categories,
    fulfilledBy: record.fulfilledBy,
    deliveryEstimate: record.deliveryEstimate,
    featureType: record.featureType,
    scrapedAt: record.scrapedAt,
  };
}

export function formatSearchRecordForDataset(record: SearchRecord): SearchRecord {
  return {
    position: record.position,
    sku: record.sku,
    title: record.title,
    brand: record.brand,
    price: record.price,
    wasPrice: record.wasPrice,
    discountPercent: record.discountPercent,
    currency: record.currency,
    rating: record.rating,
    reviewCount: record.reviewCount,
    isWayfairVerified: record.isWayfairVerified,
    url: record.url,
    primaryImageUrl: record.primaryImageUrl,
    country: record.country,
    shippingInfo: record.shippingInfo,
    featureType: record.featureType,
    scrapedAt: record.scrapedAt,
  };
}
