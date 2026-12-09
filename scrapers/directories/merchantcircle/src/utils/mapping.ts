import type {
    BusinessSearchRecord, BusinessDetailsRecord, ReviewRecord, UrlScrapeRecord,
} from '../types.js';

export function nowIso(): string { return new Date().toISOString(); }

export function parseNumber(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const n = Number.parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
}

export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ') : null;
}

export interface BusinessCard {
    business_id: string | null;
    business_url: string;
    business_name: string | null;
    phone: string | null;
    street_address: string | null;
    city: string | null;
    region: string | null;
    postal_code: string | null;
    full_address: string | null;
    latitude: number | null;
    longitude: number | null;
    logo_url: string | null;
}

export function mapSearchCard(card: BusinessCard, position: number): BusinessSearchRecord {
    return {
        featureType: 'business_search',
        scrapedAt: nowIso(),
        url: card.business_url,
        business_id: card.business_id,
        business_url: card.business_url,
        business_name: card.business_name,
        phone: card.phone,
        website: null,
        email: null,
        street_address: card.street_address,
        city: card.city,
        region: card.region,
        postal_code: card.postal_code,
        full_address: card.full_address,
        latitude: card.latitude,
        longitude: card.longitude,
        categories: [],
        about: null,
        hours: null,
        rating: null,
        review_count: null,
        logo_url: card.logo_url,
        image_urls: card.logo_url ? [card.logo_url] : [],
        position,
        detailsFetched: false,
    };
}

export interface BusinessProfile extends BusinessCard {
    website: string | null;
    email: string | null;
    categories: string[];
    about: string | null;
    hours: Record<string, string> | null;
    rating: number | null;
    review_count: number | null;
    image_urls: string[];
}

export function mapBusinessProfile(p: BusinessProfile): BusinessDetailsRecord {
    return {
        featureType: 'business_details',
        scrapedAt: nowIso(),
        url: p.business_url,
        business_id: p.business_id,
        business_url: p.business_url,
        business_name: p.business_name,
        phone: p.phone,
        website: p.website,
        email: p.email,
        street_address: p.street_address,
        city: p.city,
        region: p.region,
        postal_code: p.postal_code,
        full_address: p.full_address,
        latitude: p.latitude,
        longitude: p.longitude,
        categories: p.categories,
        about: p.about,
        hours: p.hours,
        rating: p.rating,
        review_count: p.review_count,
        logo_url: p.logo_url,
        image_urls: p.image_urls,
    };
}

export function enrichSearchRow(
    base: BusinessSearchRecord,
    profile: BusinessDetailsRecord,
): BusinessSearchRecord {
    return {
        ...base,
        website: profile.website ?? base.website,
        email: profile.email ?? base.email,
        street_address: profile.street_address ?? base.street_address,
        city: profile.city ?? base.city,
        region: profile.region ?? base.region,
        postal_code: profile.postal_code ?? base.postal_code,
        full_address: profile.full_address ?? base.full_address,
        latitude: profile.latitude ?? base.latitude,
        longitude: profile.longitude ?? base.longitude,
        categories: profile.categories.length ? profile.categories : base.categories,
        about: profile.about ?? base.about,
        hours: profile.hours ?? base.hours,
        rating: profile.rating ?? base.rating,
        review_count: profile.review_count ?? base.review_count,
        logo_url: profile.logo_url ?? base.logo_url,
        image_urls: profile.image_urls.length ? profile.image_urls : base.image_urls,
        detailsFetched: true,
    };
}

export interface ReviewItem {
    reviewer_name: string | null;
    review_rating: number | null;
    review_date: string | null;
    review_text: string | null;
}

export function mapReview(
    item: ReviewItem,
    business: { business_id: string | null; business_url: string; business_name: string | null },
    position: number,
): ReviewRecord {
    return {
        featureType: 'review',
        scrapedAt: nowIso(),
        url: business.business_url,
        business_id: business.business_id,
        business_url: business.business_url,
        business_name: business.business_name,
        reviewer_name: item.reviewer_name,
        review_rating: item.review_rating,
        review_date: item.review_date,
        review_text: item.review_text,
        position,
    };
}

export function mapUrlScrape(
    profile: BusinessProfile | null,
    url: string,
    pageType: string,
): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType,
        business_id: profile?.business_id ?? null,
        business_name: profile?.business_name ?? null,
        phone: profile?.phone ?? null,
        data: profile ? { ...(profile as unknown as Record<string, unknown>) } : {},
    };
}
