import type { CheerioAPI } from 'cheerio';
import type { ActorInput, DealRecord, WalmartCountryCode } from '../types.js';
import { buildDealRecord, parseListingPage } from './listingShared.js';

export function parseDealsPage(
    html: string,
    $: CheerioAPI,
    dealUrl: string,
    country: WalmartCountryCode,
    dealsType: ActorInput['dealsType'] = 'all',
): DealRecord[] {
    const items = parseListingPage(html, $, country);
    const dealTypeLabel = dealsType ?? 'all';

    return items
        .slice(0, 200)
        .map((fields, index) => buildDealRecord(fields, country, dealUrl, index + 1, dealTypeLabel));
}
