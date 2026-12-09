/** Map Apify Console input to normalized internal input with defaults applied. */
import { DEFAULTS, MAX_ITEMS_CAP, defaultDay } from './config/constants.js';
import { resolveMarket } from './config/markets.js';
import type {
    ActorInput,
    NormalizedInput,
    NormalizedSearchTask,
    SearchTaskInput,
} from './types.js';

function uniqueStrings(values: Array<string | number> | undefined): string[] {
    if (!Array.isArray(values)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
        const trimmed = String(value ?? '').trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
    }
    return out;
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function nonNegativeInt(value: number | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
    return Math.max(0, Math.floor(value));
}

function normalizeTask(raw: SearchTaskInput, index: number): NormalizedSearchTask | null {
    const keyword = (raw.keyword ?? '').trim();
    const location = (raw.location ?? '').trim();
    if (!keyword && !location) return null;

    const latitude = typeof raw.latitude === 'number' && Number.isFinite(raw.latitude) ? raw.latitude : null;
    const longitude = typeof raw.longitude === 'number' && Number.isFinite(raw.longitude) ? raw.longitude : null;
    const market = resolveMarket({ location, lat: latitude, lng: longitude });
    const resolvedLocation = location || market?.label || '';

    return {
        taskIndex: index,
        label: keyword ? `${keyword} | ${resolvedLocation}` : resolvedLocation || 'All markets',
        keyword,
        location: resolvedLocation,
        marketCode: market?.code ?? null,
        locality: market?.locality ?? null,
        region: market?.region ?? null,
        country: market?.country ?? null,
        latitude: market?.lat ?? null,
        longitude: market?.lng ?? null,
        maxItems: nonNegativeInt(raw.maxItems),
        partySize: positiveInt(raw.partySize, DEFAULTS.partySize),
        day: (raw.day ?? '').trim() || defaultDay(),
    };
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const taskCandidates = Array.isArray(input.searchTasks) ? input.searchTasks : [];
    const searchTasks = taskCandidates
        .map((task, index) => normalizeTask(task ?? {}, index))
        .filter((task): task is NormalizedSearchTask => task !== null)
        .map((task, index) => ({ ...task, taskIndex: index }));

    const venueIds = uniqueStrings(input.venueIds)
        .map((value) => Number.parseInt(value.replace(/[^\d]/g, ''), 10))
        .filter((value) => Number.isFinite(value) && value > 0);

    return {
        enableSearch: input.enableSearch !== false,
        searchTasks,
        maxPagesPerTask: positiveInt(input.maxPagesPerTask, DEFAULTS.maxPagesPerTask),

        enableCatalogScan: input.enableCatalogScan === true,
        catalogCountries: uniqueStrings(input.catalogCountries).map((value) => value.toUpperCase()),
        catalogRegions: uniqueStrings(input.catalogRegions),
        catalogCities: uniqueStrings(input.catalogCities),
        catalogKeyword: (input.catalogKeyword ?? '').trim(),

        enableVenueDetails: input.enableVenueDetails === true,
        venueUrls: uniqueStrings(input.venueUrls),
        venueIds,

        // Only honour enrichment when something is actually being collected.
        enrichContacts:
            input.enableContactEnrichment === true &&
            (input.enableSearch !== false ||
                input.enableCatalogScan === true ||
                input.enableVenueDetails === true),

        maxItems: Math.min(positiveInt(input.maxItems, DEFAULTS.maxItems), MAX_ITEMS_CAP),
        maxPerTask: 0,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
