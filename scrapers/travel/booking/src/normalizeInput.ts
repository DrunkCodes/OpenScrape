/** Map Apify Console input to normalized internal input with defaults applied. */
import { DEFAULTS, MAX_ITEMS_CAP } from './config/constants.js';
import type { ActorInput, NormalizedInput, NormalizedListingTask } from './types.js';
import { resolveDestination } from './utils/destinations.js';

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function optionalNumber(value: number | undefined): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return value;
}

function normalizeTask(raw: { destination?: string; maxItems?: number }, index: number): NormalizedListingTask | null {
    const destination = (raw.destination ?? '').trim();
    if (!destination) return null;

    const resolved = resolveDestination(destination);
    return {
        taskIndex: index,
        label: resolved.label,
        destination,
        scope: resolved.scope,
        maxItems: positiveInt(raw.maxItems, 0),
    };
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const candidates = Array.isArray(input.listingTasks) ? input.listingTasks : [];
    const listingTasks = candidates
        .map((task, index) => normalizeTask(task ?? {}, index))
        .filter((task): task is NormalizedListingTask => task !== null)
        .map((task, index) => ({ ...task, taskIndex: index }));

    return {
        enableListingDiscovery: input.enableListingDiscovery !== false,
        listingTasks,
        minStarRating: optionalNumber(input.minStarRating),
        minReviewScore: optionalNumber(input.minReviewScore),
        minReviewCount: optionalNumber(input.minReviewCount),
        includeMarketBreakdown: input.includeMarketBreakdown === true,

        maxItems: Math.min(positiveInt(input.maxItems, DEFAULTS.maxItems), MAX_ITEMS_CAP),
        maxPerTask: 0,
        webhookUrl: (input.webhookUrl ?? '').trim(),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
