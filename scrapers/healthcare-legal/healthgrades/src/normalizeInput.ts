/** Input normalization — defaults, clamps, and list coercion. */
import type { ActorInput, NormalizedInput, SearchTaskInput } from './types.js';

/** Kept in sync with the input schema defaults. */
const DEFAULT_MAX_RESULTS_PER_QUERY = 10;
const DEFAULT_MAX_ITEMS = 10;

function clamp(v: number, min: number, max: number): number {
    return Math.min(Math.max(v, min), max);
}

function asList(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
        return v.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    }
    return [];
}

/** Coerce loose input (UI, API, MCP) into search tasks. */
function buildSearchTasks(input: ActorInput, perTaskDefault: number): SearchTaskInput[] {
    const rawTasks = Array.isArray(input.searchTasks) ? input.searchTasks : [];
    const tasks: SearchTaskInput[] = [];
    for (const t of rawTasks) {
        const query = String(t?.query ?? '').trim();
        if (!query) continue;
        tasks.push({
            query,
            location: t?.location ? String(t.location).trim() : undefined,
            maxResults:
                t?.maxResults != null
                    ? clamp(Number(t.maxResults) || 0, 1, 10_000)
                    : perTaskDefault,
        });
    }
    if (tasks.length) return tasks;

    // Fallback: flat query/location lists (kept for API and MCP convenience)
    const queries = asList(input.queries);
    const locations = asList(input.locations);
    if (queries.length) {
        const locs = locations.length ? locations : [''];
        for (const q of queries) {
            for (const loc of locs) {
                tasks.push({
                    query: q,
                    location: loc || undefined,
                    maxResults: perTaskDefault,
                });
            }
        }
    }
    return tasks;
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    const maxResultsPerQuery = clamp(
        Math.floor(Number(raw.maxResultsPerQuery ?? DEFAULT_MAX_RESULTS_PER_QUERY)) ||
            DEFAULT_MAX_RESULTS_PER_QUERY,
        1,
        10_000,
    );
    const maxItems = clamp(
        Math.floor(Number(raw.maxItems ?? DEFAULT_MAX_ITEMS)) || DEFAULT_MAX_ITEMS,
        1,
        100_000,
    );
    return {
        enableSearch: raw.enableSearch !== false,
        searchTasks: buildSearchTasks(raw, maxResultsPerQuery),
        maxResultsPerQuery,
        enableProviderDetails: raw.enableProviderDetails === true,
        providerUrls: asList(raw.providerUrls),
        npiNumbers: asList(raw.npiNumbers),
        enableLeadDetails: raw.enableLeadDetails !== false,
        maxItems,
        language: (raw.language ?? 'en').trim() || 'en',
        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
