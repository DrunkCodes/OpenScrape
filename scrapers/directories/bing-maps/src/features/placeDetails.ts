import type { BingClient, MapCenter } from '../utils/bingClient.js';
import {
    extractOpeningHours,
    extractStructuredAddress,
    parseInfobox,
    type RawBingFacts,
} from '../parsers/entity.js';

export interface EntityDetails {
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    openingHours: ReturnType<typeof extractOpeningHours>;
}

/**
 * Fetches the raw detail-card data for one business. Returns null when the card
 * could not be resolved — callers must degrade gracefully.
 */
export async function fetchEntityFacts(
    client: BingClient,
    query: string,
    center: MapCenter | null,
): Promise<RawBingFacts | null> {
    const html = await client.fetchInfobox({ query, center });
    return parseInfobox(html).facts;
}

/**
 * Fetches the detail card for a business and extracts the structured address and
 * weekly opening hours. Returns null when the card could not be resolved.
 */
export async function fetchEntityDetails(
    client: BingClient,
    title: string,
    address: string,
    center: MapCenter | null,
): Promise<EntityDetails | null> {
    const query = address ? `${title} ${address}` : title;
    const facts = await fetchEntityFacts(client, query, center);
    if (!facts) return null;

    return {
        ...extractStructuredAddress(facts),
        openingHours: extractOpeningHours(facts),
    };
}
