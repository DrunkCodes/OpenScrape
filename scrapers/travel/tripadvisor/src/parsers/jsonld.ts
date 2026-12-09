/** Schema.org JSON-LD shapes used to normalise business pages. */

export interface PostalAddress {
    '@type': string;
    streetAddress?: string;
    addressLocality?: string;
    addressRegion?: string;
    postalCode?: string;
    addressCountry?: string | { '@type': string; name?: string };
}

export interface GeoCoordinates {
    '@type': string;
    latitude: number;
    longitude: number;
}

export interface AggregateRating {
    '@type': string;
    ratingValue: string | number;
    reviewCount: string | number;
}

export interface ItemListElement {
    '@type': string;
    position?: number;
    item: FoodEstablishment | Hotel | LocalBusiness;
}

export interface ItemList {
    '@context'?: string;
    '@type': 'ItemList';
    itemListElement: ItemListElement[];
    numberOfItems?: number;
}

export interface FoodEstablishment {
    '@context'?: string;
    '@type': 'FoodEstablishment' | 'Restaurant';
    '@id'?: string;
    name: string;
    description?: string;
    url?: string;
    image?: string | string[];
    telephone?: string;
    address?: PostalAddress;
    geo?: GeoCoordinates;
    aggregateRating?: AggregateRating;
    priceRange?: string;
    servesCuisine?: string | string[];
}

export interface Hotel {
    '@context'?: string;
    '@type': 'Hotel' | 'LodgingBusiness';
    '@id'?: string;
    name: string;
    description?: string;
    url?: string;
    image?: string | string[];
    telephone?: string;
    address?: PostalAddress;
    geo?: GeoCoordinates;
    aggregateRating?: AggregateRating;
    priceRange?: string;
    servesCuisine?: string | string[];
}

export interface LocalBusiness {
    '@context'?: string;
    '@type': 'LocalBusiness';
    '@id'?: string;
    name: string;
    description?: string;
    url?: string;
    image?: string;
    telephone?: string;
    address?: PostalAddress;
    geo?: GeoCoordinates;
    aggregateRating?: AggregateRating;
    priceRange?: string;
    servesCuisine?: string | string[];
}

/**
 * Shared shape for anything we can read business basics from: a structured page
 * entry or a lighter entry taken from a market page.
 */
export interface BusinessLike {
    '@context'?: string;
    '@type'?: string;
    '@id'?: string;
    name?: string | null;
    description?: string;
    url?: string | null;
    telephone?: string;
    address?: PostalAddress;
    geo?: GeoCoordinates;
    aggregateRating?: AggregateRating;
    priceRange?: string;
    servesCuisine?: string | string[];
    sameAs?: string | string[];
}

export type PageJsonLd = ItemList | FoodEstablishment | Hotel | LocalBusiness;
