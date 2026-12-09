/**
 * Record construction helpers. Keeps the published row shape in one place so
 * every feature emits identical fields, and makes enrichment strictly additive:
 * a business is exported with whatever the search card already carries, and
 * enrichment only ever adds to that row.
 */
import type {
    BusinessFields,
    BusinessRecord,
    ListingDetailsRecord,
    NormalizedSearchTask,
    ReviewRecord,
    UrlScrapeRecord,
} from '../types.js';
import type { BusinessCard, BusinessProfile as Profile } from './parse.js';
import { rankEmailsByWebsite, type WebsiteContactResult } from './websiteContact.js';

/** Every field a business row can carry, at its empty default. */
export function emptyBusinessFields(): BusinessFields {
    return {
        name: '',
        listingId: null,
        listingUrl: null,
        phone: null,
        phones: [],
        website: null,
        emails: [],
        socials: {},
        street: null,
        city: null,
        province: null,
        postalCode: null,
        location: null,
        geo: null,
        rating: null,
        reviewCount: null,
        categories: [],
        services: [],
        specialties: [],
        brandsCarried: [],
        languages: [],
        paymentAccepted: [],
        openingHours: [],
        description: null,
        imageUrl: null,
        sponsored: false,
        hasWebsite: false,
        leadDetails: false,
        detailsFetched: false,
        scrapedAt: new Date().toISOString(),
    };
}

/** Joined, CRM-ready address from its parts. */
function joinLocation(street: string | null, city: string | null, province: string | null, postal: string | null): string | null {
    const joined = [street, city, province, postal].filter(Boolean).join(', ');
    return joined || null;
}

/** One search row from a result card, before any enrichment. */
export function buildSearchRecord(
    card: BusinessCard,
    task: NormalizedSearchTask,
    position: number,
    totalAvailable: number | null,
): BusinessRecord {
    const base = emptyBusinessFields();
    return {
        ...base,
        featureType: 'search',
        name: card.name,
        listingId: card.listingId,
        listingUrl: card.listingUrl,
        phone: card.phone,
        phones: [...card.phones],
        website: card.website,
        hasWebsite: Boolean(card.website),
        street: card.street,
        city: card.city,
        province: card.province,
        postalCode: card.postalCode,
        location: joinLocation(card.street, card.city, card.province, card.postalCode),
        geo: card.geo,
        rating: card.rating,
        reviewCount: card.reviewCount,
        categories: [...card.categories],
        services: [...card.services],
        description: card.description,
        imageUrl: card.imageUrl,
        sponsored: card.sponsored,
        searchWhat: task.what,
        searchWhere: task.where,
        searchTaskIndex: task.taskIndex,
        searchTaskLabel: task.label,
        position,
        totalAvailable,
    };
}

/** Add a full business profile to a row, in place. Never removes a value. */
export function applyProfile(record: BusinessFields, profile: Profile): void {
    record.name = profile.name && profile.name !== 'Unknown' ? profile.name : record.name || profile.name;
    record.listingId ??= profile.listingId;
    record.listingUrl ??= profile.listingUrl;
    record.phone = profile.phone ?? record.phone;
    record.phones = [...new Set([...(record.phones ?? []), ...(profile.phones ?? [])].filter(Boolean))];
    record.website = profile.website ?? record.website;
    record.hasWebsite = Boolean(record.website);
    record.socials = { ...profile.socials, ...record.socials };
    record.street = profile.street ?? record.street;
    record.city = profile.city ?? record.city;
    record.province = profile.province ?? record.province;
    record.postalCode = profile.postalCode ?? record.postalCode;
    record.location =
        joinLocation(record.street, record.city, record.province, record.postalCode) ?? record.location;
    record.geo = profile.geo ?? record.geo;
    record.rating = profile.rating ?? record.rating;
    record.reviewCount = profile.reviewCount ?? record.reviewCount;
    record.categories = profile.categories.length ? profile.categories : record.categories;
    record.services = profile.services.length ? profile.services : record.services;
    record.specialties = profile.specialties.length ? profile.specialties : record.specialties;
    record.brandsCarried = profile.brandsCarried.length ? profile.brandsCarried : record.brandsCarried;
    record.languages = profile.languages.length ? profile.languages : record.languages;
    record.paymentAccepted = profile.paymentAccepted.length ? profile.paymentAccepted : record.paymentAccepted;
    record.openingHours = profile.openingHours.length ? profile.openingHours : record.openingHours;
    record.description = record.description ?? profile.description;
    record.imageUrl = profile.imageUrl ?? record.imageUrl;
    record.detailsFetched = true;
}

/** Fold in contacts read from the business's own website. Never overwrites. */
export function applyWebsiteContacts(
    record: BusinessFields,
    contacts: WebsiteContactResult | null,
    websiteHint?: string | null,
): void {
    const hint = websiteHint?.trim();
    if (hint && !record.website) {
        record.website = hint;
        record.hasWebsite = true;
    }
    if (!contacts) return;

    if (contacts.emails.length) {
        const merged = [...new Set([...(record.emails ?? []), ...contacts.emails])];
        record.emails = rankEmailsByWebsite(merged, record.website).slice(0, 5);
    }
    if (contacts.phones.length && !record.phone) {
        record.phone = contacts.phones[0];
    }
    if (contacts.phones.length) {
        record.phones = [...new Set([...(record.phones ?? []), ...contacts.phones])].slice(0, 5);
    }
    for (const [platform, value] of Object.entries(contacts.socials ?? {})) {
        if (value && !record.socials[platform]) record.socials[platform] = value;
    }
    record.leadDetails = true;
}

/** One row for a business requested by id or link. */
export function buildListingDetailsRecord(request: string, profile: Profile): ListingDetailsRecord {
    const base = emptyBusinessFields();
    const record: ListingDetailsRecord = {
        ...base,
        featureType: 'listing_details',
        requested: request,
        reviews: profile.reviews.map((review) => ({
            rating: review.rating,
            date: review.date,
            author: review.author,
            text: review.text,
        })),
        found: profile.name !== 'Unknown',
    };
    applyProfile(record, profile);
    record.detailsFetched = true;
    return record;
}

/** One row per public review, linked to its business. */
export function buildReviewRecords(
    request: string,
    profile: Profile,
    cap: number,
): ReviewRecord[] {
    return profile.reviews.slice(0, cap).map((review, index) => ({
        featureType: 'reviews' as const,
        scrapedAt: new Date().toISOString(),
        name: profile.name,
        listingId: profile.listingId,
        listingUrl: profile.listingUrl,
        businessName: profile.name,
        requested: request,
        reviewIndex: index + 1,
        rating: review.rating,
        date: review.date,
        author: review.author,
        text: review.text,
        found: true,
    }));
}

/** One row collected directly from a pasted link. */
export function buildUrlScrapeRecord(
    url: string,
    pageType: 'business' | 'search',
    cardOrProfile: BusinessCard | Profile,
): UrlScrapeRecord {
    const base = emptyBusinessFields();
    const isProfile = 'reviews' in cardOrProfile;

    const record: UrlScrapeRecord = {
        ...base,
        featureType: 'scrape_by_url',
        url,
        pageType,
        name: cardOrProfile.name,
        listingId: cardOrProfile.listingId,
        listingUrl: cardOrProfile.listingUrl ?? url,
        phone: cardOrProfile.phone,
        phones: [...(cardOrProfile.phones ?? [])],
        website: cardOrProfile.website,
        hasWebsite: Boolean(cardOrProfile.website),
        street: cardOrProfile.street,
        city: cardOrProfile.city,
        province: cardOrProfile.province,
        postalCode: cardOrProfile.postalCode,
        location: joinLocation(cardOrProfile.street, cardOrProfile.city, cardOrProfile.province, cardOrProfile.postalCode),
        geo: cardOrProfile.geo,
        rating: cardOrProfile.rating,
        reviewCount: cardOrProfile.reviewCount,
        categories: [...cardOrProfile.categories],
        services: [...cardOrProfile.services],
        description: cardOrProfile.description,
        imageUrl: cardOrProfile.imageUrl,
        sponsored: 'sponsored' in cardOrProfile ? Boolean(cardOrProfile.sponsored) : false,
        data: {},
        detailsFetched: isProfile,
        leadDetails: isProfile,
    };

    if (isProfile) {
        record.socials = { ...cardOrProfile.socials };
        record.specialties = [...cardOrProfile.specialties];
        record.brandsCarried = [...cardOrProfile.brandsCarried];
        record.languages = [...cardOrProfile.languages];
        record.paymentAccepted = [...cardOrProfile.paymentAccepted];
        record.openingHours = [...cardOrProfile.openingHours];
        record.reviewCount = cardOrProfile.reviewCount ?? cardOrProfile.reviews.length;
    }

    return record;
}
