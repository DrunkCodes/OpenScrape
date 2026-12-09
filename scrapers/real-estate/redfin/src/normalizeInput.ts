/**
 * Console fields → normalized, typed input.
 */

import type {
    ActorInput,
    NormalizedInput,
    PropertyTypeFilter,
    StatusFilter,
} from './types.js';
import { cleanList, onlyAllowed, optionalNumber, positiveInt } from './utils/shared.js';

const PROPERTY_TYPES: readonly PropertyTypeFilter[] = [
    'house',
    'condo',
    'townhouse',
    'multi_family',
    'land',
    'other',
];

const STATUSES: readonly StatusFilter[] = ['active', 'coming_soon', 'pending'];

const MAX_ITEMS_CAP = 100_000;
const MAX_RESULTS_PER_SEARCH_CAP = 500;

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const minPrice = optionalNumber(rawInput.minPrice, 0, 1_000_000_000);
    const maxPrice = optionalNumber(rawInput.maxPrice, 0, 1_000_000_000);

    return {
        searchLocations: cleanList(rawInput.searchLocations),
        maxResultsPerSearch: Math.min(
            positiveInt(rawInput.maxResultsPerSearch, 40),
            MAX_RESULTS_PER_SEARCH_CAP,
        ),
        statusFilter: onlyAllowed(rawInput.statusFilter, STATUSES),
        propertyTypes: onlyAllowed(rawInput.propertyTypes, PROPERTY_TYPES),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        filters: {
            minPrice,
            maxPrice,
            minBeds: optionalNumber(rawInput.minBeds, 0, 100),
            maxBeds: optionalNumber(rawInput.maxBeds, 0, 100),
            minBaths: optionalNumber(rawInput.minBaths, 0, 100),
            minSqft: optionalNumber(rawInput.minSqft, 0, 1_000_000),
            maxSqft: optionalNumber(rawInput.maxSqft, 0, 1_000_000),
            maxDaysOnMarket: optionalNumber(rawInput.maxDaysOnMarket, 0, 10_000),
            statusFilter: onlyAllowed(rawInput.statusFilter, STATUSES),
            propertyTypes: onlyAllowed(rawInput.propertyTypes, PROPERTY_TYPES),
        },
        maxItems: Math.min(positiveInt(rawInput.maxItems, 100), MAX_ITEMS_CAP),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

/** True when the supplied webhook target is an ordinary web address. */
export function isUsableWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}
