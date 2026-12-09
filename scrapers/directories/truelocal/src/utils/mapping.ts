/** Build dataset rows from parsed cards. Shared by every feature. */
import type { BusinessRecord } from '../types.js';
import type { ListingCard } from './parse.js';

export function cardToRecord(
    card: ListingCard,
    featureType: BusinessRecord['featureType'],
    meta: { searchKeyword?: string; searchLocation?: string; searchTaskIndex?: number; searchTaskLabel?: string },
): BusinessRecord {
    const parts = [card.street, card.suburb, card.state, card.postcode].filter(Boolean);
    return {
        type: 'business',
        platform: 'truelocal',
        featureType,
        businessId: card.businessId,
        name: card.name,
        profileUrl: card.profileUrl,
        phone: card.phone,
        street: card.street,
        suburb: card.suburb,
        state: card.state,
        postcode: card.postcode,
        country: 'AU',
        fullAddress: parts.length ? parts.join(', ') : undefined,
        searchKeyword: meta.searchKeyword,
        searchLocation: meta.searchLocation,
        searchTaskIndex: meta.searchTaskIndex,
        searchTaskLabel: meta.searchTaskLabel,
        detailsFetched: false,
        scrapedAt: new Date().toISOString(),
    };
}
