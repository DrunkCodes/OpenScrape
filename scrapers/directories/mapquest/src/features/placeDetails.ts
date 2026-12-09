import { parsePlacePage, type RawMqFacts } from '../parsers/entity.js';
import type { MapquestClient } from '../utils/mapquestClient.js';

export interface EntityDetails {
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    phone: string | null;
    website: string | null;
    rating: number | null;
    reviewCount: number | null;
    openingHours: RawMqFacts['openingHours'];
}

/**
 * Enriches one business row with its full business-page facts. Returns null
 * when the page could not be resolved — callers must degrade gracefully.
 */
export async function fetchEntityDetails(
    client: MapquestClient,
    mapquestUrl: string,
): Promise<EntityDetails | null> {
    if (!mapquestUrl) return null;
    const html = await client.fetchPlacePage(mapquestUrl).catch(() => null);
    if (!html) return null;
    const facts = parsePlacePage(html);
    if (!facts) return null;

    return {
        addressLine: facts.addressLine,
        city: facts.city,
        state: facts.state,
        postalCode: facts.postalCode,
        country: facts.country,
        phone: facts.phone,
        website: facts.website,
        rating: facts.rating,
        reviewCount: facts.reviewCount,
        openingHours: facts.openingHours,
    };
}
