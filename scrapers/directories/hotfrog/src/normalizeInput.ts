import { normalizeCountry } from './utils/slugs.js';
import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';

const MAX_ITEMS_CAP = 1_000_000;

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function asList(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
        return v
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

/** Keep "Austin, TX" as one location — never split on the comma. */
function asLocations(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
        if (/[;\n]/.test(v)) {
            return v
                .split(/[;\n]/)
                .map((s) => s.trim())
                .filter(Boolean);
        }
        return [v.trim()];
    }
    return [];
}

function taskKeyword(raw: SearchTaskInput): string {
    return (raw.keyword ?? raw.category ?? '').trim() || 'plumbers';
}

function normalizeSearchTask(raw: SearchTaskInput, index: number, defaultMaxResults: number): NormalizedSearchTask | null {
    const keyword = taskKeyword(raw);
    const location = (raw.location ?? '').trim();
    if (!location) return null;
    return {
        taskIndex: index,
        label: `${keyword} | ${location}`,
        keyword,
        location,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    let tasks: NormalizedSearchTask[] = [];

    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length) {
        tasks = rawInput.searchTasks
            .map((task, index) => normalizeSearchTask(task, index, defaultMaxResults))
            .filter((task): task is NormalizedSearchTask => task !== null);
    }

    if (!tasks.length && rawInput.enableSimpleSearch === true) {
        const keywords = asList(rawInput.simpleKeyword ?? rawInput.keyword ?? rawInput.category);
        const locations = asLocations(rawInput.simpleLocations ?? rawInput.location);
        const kws = keywords.length ? keywords : ['plumbers'];
        const locs = locations.length ? locations : ['Austin, TX'];
        for (const keyword of kws) {
            for (const location of locs) {
                tasks.push({ taskIndex: tasks.length, keyword, location, label: `${keyword} | ${location}`, maxResults: defaultMaxResults });
            }
        }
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
        country: normalizeCountry(rawInput.country),
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        maxItems: Math.min(positiveInt(rawInput.maxItems, 10_000), MAX_ITEMS_CAP),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 1200, 5000),
        ),
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 4), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
