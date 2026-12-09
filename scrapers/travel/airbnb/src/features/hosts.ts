/**
 * Host aggregation.
 *
 * Groups listing rows by owner to build a portfolio view: how many listings a
 * host has across the collected markets, their price band, and average rating.
 */

import type { HostRecord, ListingRecord } from '../types.js';

interface Accumulator {
    hostId: string;
    hostName: string | null;
    hostUrl: string | null;
    isSuperhost: boolean | null;
    listings: string[];
    markets: Set<string>;
    rates: number[];
    ratings: number[];
    sampleListingTitle: string | null;
    sampleListingUrl: string | null;
}

export function buildHostRecords(listings: ListingRecord[]): HostRecord[] {
    const hosts = new Map<string, Accumulator>();

    for (const listing of listings) {
        const hostId = listing.hostId;
        if (!hostId) continue;

        let entry = hosts.get(hostId);
        if (!entry) {
            entry = {
                hostId,
                hostName: null,
                hostUrl: null,
                isSuperhost: null,
                listings: [],
                markets: new Set<string>(),
                rates: [],
                ratings: [],
                sampleListingTitle: null,
                sampleListingUrl: null,
            };
            hosts.set(hostId, entry);
        }

        entry.hostName = entry.hostName ?? listing.hostName;
        entry.hostUrl = entry.hostUrl ?? listing.hostUrl;
        if (entry.isSuperhost === null) entry.isSuperhost = listing.isSuperhost;
        if (!entry.listings.includes(listing.listingId)) entry.listings.push(listing.listingId);
        if (listing.searchLocation) entry.markets.add(listing.searchLocation);

        const rate = listing.pricePerNight ?? listing.price;
        if (rate !== null) entry.rates.push(rate);
        if (listing.rating !== null) entry.ratings.push(listing.rating);

        if (!entry.sampleListingTitle) {
            entry.sampleListingTitle = listing.title;
            entry.sampleListingUrl = listing.url;
        }
    }

    const scrapedAt = new Date().toISOString();
    const records: HostRecord[] = [];

    for (const entry of hosts.values()) {
        records.push({
            type: 'host',
            hostId: entry.hostId,
            hostName: entry.hostName,
            hostUrl: entry.hostUrl ?? `https://www.airbnb.com/users/show/${entry.hostId}`,
            isSuperhost: entry.isSuperhost,
            listingCount: entry.listings.length,
            listings: entry.listings,
            markets: [...entry.markets],
            minPrice: entry.rates.length ? Math.min(...entry.rates) : null,
            maxPrice: entry.rates.length ? Math.max(...entry.rates) : null,
            avgRating: entry.ratings.length
                ? Math.round((entry.ratings.reduce((sum, value) => sum + value, 0) / entry.ratings.length) * 100) / 100
                : null,
            sampleListingUrl: entry.sampleListingUrl,
            sampleListingTitle: entry.sampleListingTitle,
            scrapedAt,
        });
    }

    return records.sort((a, b) => b.listingCount - a.listingCount);
}
