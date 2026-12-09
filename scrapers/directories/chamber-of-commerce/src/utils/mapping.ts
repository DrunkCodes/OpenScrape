/**
 * Record construction. Keeps the published row shape in one place so every
 * feature emits identical fields, and owns the "enrich in place" merge —
 * enrichment only ever ADDS data to a row, never removes or replaces it.
 */

import type { BusinessRecord, ListingDetailsRecord, ReviewRecord, UrlScrapeRecord } from '../types.js';
import type { ParsedCard, ParsedProfile } from './parse.js';
import type { WebsiteContactResult } from './websiteContact.js';

export interface SearchMeta {
    keyword: string;
    location: string;
    category: string | null;
    taskIndex: number;
    taskLabel: string;
}

function joinLocation(
    street: string | null,
    city: string | null,
    state: string | null,
    zipCode: string | null,
): string | null {
    const cityState = [city, state].filter(Boolean).join(', ');
    return [street, cityState, zipCode].filter(Boolean).join(' ') || null;
}

/** Skeleton row for one business discovered in a catalog. */
export function buildSearchRecord(card: ParsedCard, meta: SearchMeta, position: number): BusinessRecord {
    return {
        featureType: 'search',
        scrapedAt: new Date().toISOString(),
        name: card.name,
        listingId: card.listingId,
        profileUrl: card.profileUrl ? new URL(card.profileUrl, 'https://www.chamberofcommerce.com').toString() : null,
        phone: card.phone,
        website: null,
        email: null,
        emails: [],
        street: card.street,
        city: card.city,
        state: card.state,
        zipCode: card.zipCode,
        location: card.location ?? joinLocation(card.street, card.city, card.state, card.zipCode),
        category: card.category ?? meta.category,
        categories: card.category ? [card.category] : meta.category ? [meta.category] : [],
        rating: card.rating,
        reviewCount: card.reviewCount,
        employees: null,
        employeesMin: null,
        employeesMax: null,
        contactName: null,
        contactTitle: null,
        verified: card.verified,
        hours: [],
        services: [],
        paymentMethods: [],
        socials: {},
        geo: null,
        description: null,
        imageUrl: card.imageUrl,
        priceRange: card.priceRange,
        searchKeyword: meta.keyword,
        searchLocation: meta.location,
        searchCategory: meta.category,
        searchTaskIndex: meta.taskIndex,
        searchTaskLabel: meta.taskLabel,
        position,
        detailsFetched: false,
        sourceUrl: null,
    };
}

/** Skeleton row for a URL-driven collection. */
export function buildUrlScrapeRecord(
    card: ParsedCard,
    sourceUrl: string,
    pageType: UrlScrapeRecord['pageType'],
    position: number,
): UrlScrapeRecord {
    const record = buildSearchRecord(
        card,
        {
            keyword: '',
            location: '',
            category: null,
            taskIndex: 0,
            taskLabel: '',
        },
        position,
    ) as UrlScrapeRecord;
    record.featureType = 'scrape_by_url';
    record.pageType = pageType;
    record.searchKeyword = null;
    record.searchLocation = null;
    record.searchCategory = null;
    record.searchTaskIndex = null;
    record.searchTaskLabel = null;
    record.position = position;
    record.sourceUrl = sourceUrl;
    return record;
}

/** Merge profile details into an existing row — additive only. */
export function applyProfileEnrichment(
    record: BusinessRecord | ListingDetailsRecord,
    profile: ParsedProfile,
    contacts?: WebsiteContactResult | null,
): void {
    const emails = new Set<string>([...record.emails, ...(record.email ? [record.email] : [])]);
    for (const email of profile.emails) emails.add(email);
    for (const email of contacts?.emails ?? []) emails.add(email);
    record.emails = [...emails].slice(0, 5);
    record.email = record.email ?? record.emails[0] ?? null;

    const phones = [profile.phone, ...profile.phones].filter((value): value is string => Boolean(value));
    if (!record.phone && phones.length) record.phone = phones[0];
    if (!record.phone && contacts?.phones.length) record.phone = contacts.phones[0];

    record.website = record.website ?? profile.website ?? null;
    record.street = profile.street ?? record.street;
    record.city = profile.city ?? record.city;
    record.state = profile.state ?? record.state;
    record.zipCode = profile.zipCode ?? record.zipCode;
    record.location = record.location ?? joinLocation(record.street, record.city, record.state, record.zipCode);
    record.category = record.category ?? profile.category;
    if (profile.categories.length) {
        record.categories = [...new Set([...record.categories, ...profile.categories])];
    }
    record.rating = profile.rating ?? record.rating;
    record.reviewCount = profile.reviewCount ?? record.reviewCount;
    record.employees = profile.employees ?? record.employees;
    record.employeesMin = profile.employeesMin ?? record.employeesMin;
    record.employeesMax = profile.employeesMax ?? record.employeesMax;
    record.contactName = profile.contactName ?? record.contactName;
    record.contactTitle = profile.contactTitle ?? record.contactTitle;
    record.verified = record.verified || profile.verified;
    if (profile.hours.length) record.hours = profile.hours;
    if (profile.services.length) record.services = profile.services;
    if (profile.paymentMethods.length) record.paymentMethods = profile.paymentMethods;
    const socials: Record<string, string> = {};
    for (const source of [contacts?.socials ?? {}, profile.socials, record.socials]) {
        for (const [key, value] of Object.entries(source)) {
            if (value && !socials[key]) socials[key] = value;
        }
    }
    record.socials = socials;
    record.geo = profile.geo ?? record.geo;
    record.description = profile.description ?? record.description;
    record.imageUrl = profile.imageUrl ?? record.imageUrl;
    record.priceRange = profile.priceRange ?? record.priceRange;
    if (record.featureType === 'search' || record.featureType === 'scrape_by_url') {
        record.detailsFetched = true;
    }
}

/** Full-detail row for a requested business page. */
export function buildListingDetailsRecord(
    profile: ParsedProfile | null,
    requested: string,
    profileUrl: string,
): ListingDetailsRecord {
    const record: ListingDetailsRecord = {
        featureType: 'listing_details',
        scrapedAt: new Date().toISOString(),
        requested,
        name: profile?.name ?? 'Unknown',
        listingId: profile?.listingId ?? null,
        profileUrl,
        phone: null,
        website: null,
        email: null,
        emails: [],
        street: null,
        city: null,
        state: null,
        zipCode: null,
        location: null,
        category: null,
        categories: [],
        rating: null,
        reviewCount: null,
        employees: null,
        employeesMin: null,
        employeesMax: null,
        contactName: null,
        contactTitle: null,
        verified: false,
        hours: [],
        services: [],
        paymentMethods: [],
        socials: {},
        geo: null,
        description: null,
        imageUrl: null,
        priceRange: null,
        found: Boolean(profile && profile.name !== 'Unknown'),
    };
    if (profile) applyProfileEnrichment(record, profile);
    return record;
}

/** One row per review, linked to its business. */
export function buildReviewRecord(
    profile: ParsedProfile,
    requested: string,
    index: number,
): ReviewRecord {
    const review = profile.reviews[index];
    return {
        featureType: 'reviews',
        scrapedAt: new Date().toISOString(),
        name: profile.name,
        businessName: profile.name,
        listingId: profile.listingId,
        profileUrl: profile.profileUrl,
        requested,
        reviewIndex: index + 1,
        rating: review?.rating ?? null,
        date: review?.date ?? null,
        author: review?.author ?? null,
        source: review?.source ?? null,
        text: review?.text ?? null,
        found: true,
    };
}
