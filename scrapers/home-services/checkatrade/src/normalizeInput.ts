import type {
    ActorInput,
    NormalizedInput,
    NormalizedSearchTask,
    SearchTaskInput,
} from './types.js';
import { normalizeArea, normalizeTrade } from './utils/slugs.js';

const MAX_ITEMS_CAP = 1_000_000;

const DEFAULT_TRADE = 'Plumber';
const DEFAULT_LOCATION = 'Bristol';

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function normalizeTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const tradeInput = String(raw.trade ?? '').trim();
    const locationInput = String(raw.location ?? '').trim();
    if (!tradeInput || !locationInput) return null;

    const trade = normalizeTrade(tradeInput);
    const location = normalizeArea(locationInput);
    if (!trade || !location) return null;

    return {
        taskIndex: index,
        label: `${tradeInput} | ${locationInput}`,
        trade: tradeInput,
        location: locationInput,
        tradeSlug: trade,
        locationSlug: location,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeTask(task, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    // Legacy single-task keys (trade + location) are still accepted.
    if (!tasks.length && (rawInput.trade || rawInput.location)) {
        const single = normalizeTask(
            { trade: rawInput.trade ?? DEFAULT_TRADE, location: rawInput.location ?? DEFAULT_LOCATION, maxResults: defaultMaxResults },
            0,
            defaultMaxResults,
        );
        if (single) tasks = [single];
    }

    return tasks.map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const maxResultsPerTask = positiveInt(rawInput.maxResultsPerTask, 10);

    return {
        ...rawInput,
        enableSearch: rawInput.enableSearch !== false,
        searchTasks: buildSearchTasks(rawInput, maxResultsPerTask),
        maxResultsPerTask,
        maxPagesPerTask: positiveInt(rawInput.maxPagesPerTask, 5),
        enableProfileDetails: rawInput.enableProfileDetails !== false,
        maxReviewsPerProfile: Math.max(0, Math.min(positiveInt(rawInput.maxReviewsPerProfile ?? 3, 3), 20)),
        enableContactDiscovery: rawInput.enableContactDiscovery === true,
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        maxItems: Math.min(positiveInt(rawInput.maxItems, 10_000), MAX_ITEMS_CAP),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 1200,
                5000,
            ),
        ),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 4), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
