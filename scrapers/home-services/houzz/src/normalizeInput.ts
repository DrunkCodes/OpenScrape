/** Input normalization — defaults, clamps, and list coercion. */
import type { ActorInput, NormalizedInput, SearchTaskInput } from './types.js';

/** Kept in sync with the input schema defaults. */
const DEFAULT_MAX_RESULTS_PER_TASK = 10;
const DEFAULT_MAX_ITEMS = 10;
const DEFAULT_MAX_RESULT_SETS_PER_TASK = 8;
const DEFAULT_LEAD_DETAILS_SITE_LOOKUPS = 3;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function toInt(value: unknown, fallback: number): number {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function asList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof value === 'string' && value.trim()) {
        return value.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean);
    }
    return [];
}

/** Coerce loose input (UI, API, or MCP) into search tasks. */
function buildSearchTasks(input: ActorInput, perTaskDefault: number): Required<SearchTaskInput>[] {
    const rawTasks = Array.isArray(input.searchTasks) ? input.searchTasks : [];
    const tasks: Required<SearchTaskInput>[] = [];

    for (const task of rawTasks) {
        const query = String(task?.query ?? '').trim();
        if (!query) continue;
        tasks.push({
            query,
            location: task?.location ? String(task.location).trim() : '',
            maxResults: task?.maxResults != null ? clamp(toInt(task.maxResults, perTaskDefault), 1, 10_000) : perTaskDefault,
        });
    }
    if (tasks.length) return tasks;

    // Fallback: flat category / location lists (handy through the API and MCP).
    const categories = asList(input.queries);
    const locations = asList(input.locations);
    if (categories.length) {
        const locs = locations.length ? locations : [''];
        for (const category of categories) {
            for (const location of locs) {
                tasks.push({ query: category, location, maxResults: perTaskDefault });
            }
        }
    }
    return tasks;
}

function resolveMaxResultSetsPerTask(raw: ActorInput): number {
    const fromEnv = Number.parseInt(process.env.MAX_RESULT_SETS_PER_TASK ?? '', 10);
    const fallback = Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_MAX_RESULT_SETS_PER_TASK;
    return clamp(toInt(raw.maxResultSetsPerTask, fallback), 1, 50);
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    const maxResultsPerTask = clamp(
        toInt(raw.maxResultsPerTask, DEFAULT_MAX_RESULTS_PER_TASK) || DEFAULT_MAX_RESULTS_PER_TASK,
        1,
        10_000,
    );
    const maxItems = clamp(
        toInt(raw.maxItems, DEFAULT_MAX_ITEMS) || DEFAULT_MAX_ITEMS,
        1,
        100_000,
    );

    return {
        enableSearch: raw.enableSearch !== false,
        searchTasks: buildSearchTasks(raw, maxResultsPerTask),
        maxResultsPerTask,
        maxResultSetsPerTask: resolveMaxResultSetsPerTask(raw),

        enableLeadDetails: raw.enableLeadDetails !== false,
        leadDetailsSiteLookups: clamp(
            toInt(raw.leadDetailsSiteLookups, DEFAULT_LEAD_DETAILS_SITE_LOOKUPS) ||
                DEFAULT_LEAD_DETAILS_SITE_LOOKUPS,
            1,
            8,
        ),

        enableProfileDetails: raw.enableProfileDetails === true,
        profileUrls: asList(raw.profileUrls),

        enableReviews: raw.enableReviews === true,
        reviewProfileUrls: asList(raw.reviewProfileUrls),

        maxItems,

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
