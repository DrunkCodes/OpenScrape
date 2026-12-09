/** Dedupe, filter and sort helpers for listing rows. */

import type { ListingRecord } from '../types.js';

/** Unique by listing id, keeping the first (richest) copy. */
export function dedupeListings(listings: ListingRecord[]): { unique: ListingRecord[]; removed: number } {
    const seen = new Set<string>();
    const unique: ListingRecord[] = [];

    for (const listing of listings) {
        if (seen.has(listing.listingId)) continue;
        seen.add(listing.listingId);
        unique.push(listing);
    }

    return { unique, removed: listings.length - unique.length };
}

/** Highest rated first, then most reviewed; unrated rows last. */
export function sortListings(listings: ListingRecord[]): ListingRecord[] {
    const score = (listing: ListingRecord): number => listing.rating ?? -1;
    return [...listings].sort((a, b) => {
        const byRating = score(b) - score(a);
        if (byRating !== 0) return byRating;
        return (b.reviewCount ?? 0) - (a.reviewCount ?? 0);
    });
}

/** Merge extra details into a listing without losing already-known values. */
export function mergeListing(base: ListingRecord, extra: Partial<ListingRecord>): ListingRecord {
    const merged: ListingRecord = { ...base };

    for (const [key, value] of Object.entries(extra) as Array<[keyof ListingRecord, unknown]>) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value) && value.length === 0) continue;
        if (typeof value === 'string' && value.length === 0) continue;
        // Never let a detail lookup overwrite the canonical identity fields.
        if (key === 'listingId' || key === 'url') continue;
        (merged as unknown as Record<string, unknown>)[key] = value;
    }

    return merged;
}
