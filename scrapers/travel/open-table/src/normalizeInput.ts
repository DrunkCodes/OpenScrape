/** Map Apify Console input to normalized internal input with defaults applied. */
import { DEFAULTS, MAX_ITEMS_CAP, defaultDateTime } from './config/constants.js';
import { defaultUsLocation, resolveLocation } from './config/locations.js';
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

function normalizePriceBands(raw: Array<string | number> | undefined): number[] {
    if (!Array.isArray(raw)) return [];
    const out = new Set<number>();
    for (const value of raw) {
        const n = Number.parseInt(String(value), 10);
        if (Number.isFinite(n) && n >= 1 && n <= 4) out.add(n);
    }
    return [...out].sort((a, b) => a - b);
}

function normalizeTask(raw: SearchTaskInput, index: number): NormalizedSearchTask | null {
    const keyword = (raw.keyword ?? '').trim();
    if (!keyword) return null;

    const location = (raw.location ?? '').trim();
    const resolved = location ? resolveLocation(location) : defaultUsLocation();

    return {
        taskIndex: index,
        label: `${keyword} | ${location || resolved.label}`,
        keyword,
        location,
        metroId: resolved.metroId ?? null,
        latitude: resolved.latitude ?? null,
        longitude: resolved.longitude ?? null,
        maxItems: positiveInt(raw.maxItems, 0),
        partySize: positiveInt(raw.partySize, DEFAULTS.partySize),
        dateTime: (raw.dateTime ?? '').trim() || defaultDateTime(),
        priceBandIds: normalizePriceBands(raw.priceBands),
    };
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const taskCandidates = Array.isArray(input.searchTasks) ? input.searchTasks : [];
    const searchTasks = taskCandidates
        .map((task, index) => normalizeTask(task ?? {}, index))
        .filter((task): task is NormalizedSearchTask => task !== null)
        .map((task, index) => ({ ...task, taskIndex: index }));

    const restaurantIds = uniqueStrings(input.restaurantIds)
        .map((value) => Number.parseInt(value, 10))
        .filter((value) => Number.isFinite(value) && value > 0);
    const restaurantUrls = uniqueStrings(input.restaurantUrls);

    return {
        enableSearch: input.enableSearch !== false,
        searchTasks,
        maxDepthPerTask: positiveInt(input.maxDepthPerTask, DEFAULTS.maxDepthPerTask),
        enrichContacts: input.enrichContacts === true,

        enableRestaurantDetails: input.enableRestaurantDetails === true,
        restaurantUrls,
        restaurantIds,

        maxItems: Math.min(positiveInt(input.maxItems, DEFAULTS.maxItems), MAX_ITEMS_CAP),
        maxPerTask: 0,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
