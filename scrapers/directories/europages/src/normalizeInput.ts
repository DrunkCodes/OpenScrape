import type { ActorInput, NormalizedInput, NormalizedSearchTask, SearchTaskInput } from './types.js';
import { normalizeTerm, resolveCountrySlug } from './utils/slugs.js';

const MAX_ITEMS_CAP = 1_000_000;

export const DEFAULT_MAX_ITEMS = 10_000;
/** Demo defaults: a first run with no input at all still returns real suppliers. */
export const DEMO_TERM = 'industrial packaging';
export const DEMO_COUNTRY = 'Germany';
export const DEMO_TASKS: SearchTaskInput[] = [
    { what: DEMO_TERM, country: DEMO_COUNTRY, maxResults: 10 },
    { what: 'adhesive tape', maxResults: 10 },
];

function positiveInt(value: unknown, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function optionalPositiveInt(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) return null;
    return Math.floor(value);
}

function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map((entry) => String(entry).trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((entry) => entry.trim())
            .filter(Boolean);
    }
    return [];
}

/**
 * Build one search task per product/service term. A term is required; a market
 * is optional and silently ignored when the directory does not serve that
 * market (the run then searches all of Europe rather than faking a filter).
 */
function normalizeSearchTask(
    raw: SearchTaskInput,
    index: number,
    defaultMaxResults: number,
): NormalizedSearchTask | null {
    const what = normalizeTerm(raw.what ?? '');
    if (!what) return null;

    // `country` is what the user asked for; `countrySlug` is the market the
    // directory actually serves. A requested-but-unsupported market searches
    // all of Europe instead of silently pretending to filter.
    const country = normalizeTerm(raw.country ?? '') || null;
    const resolved = resolveCountrySlug(country);

    return {
        taskIndex: index,
        label: country ? `${what} | ${country}` : what,
        what,
        country,
        countrySlug: resolved?.slug ?? null,
        maxResults: positiveInt(raw.maxResults, defaultMaxResults),
    };
}

function buildSearchTasks(rawInput: ActorInput, defaultMaxResults: number): NormalizedSearchTask[] {
    const provided = Array.isArray(rawInput.searchTasks) ? rawInput.searchTasks : null;

    // No list at all (fresh run, API caller with flat keys) → demo tasks.
    if (provided === null) {
        return DEMO_TASKS.map((task, index) => normalizeSearchTask(task, index, defaultMaxResults)).filter(
            (task): task is NormalizedSearchTask => task !== null,
        );
    }

    // A provided list is authoritative: blank rows are dropped, and if nothing
    // usable remains the run stops with a clear feature-level error.
    return provided
        .map((task, index) => normalizeSearchTask(task ?? {}, index, defaultMaxResults))
        .filter((task): task is NormalizedSearchTask => task !== null)
        .map((task, index) => ({ ...task, taskIndex: index }));
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const maxResultsPerTask = positiveInt(rawInput.maxResultsPerTask, 10);

    return {
        ...rawInput,
        enableSearch: rawInput.enableSearch !== false,
        searchTasks: buildSearchTasks(rawInput, maxResultsPerTask),
        maxResultsPerTask,
        maxPagesPerTask: optionalPositiveInt(rawInput.maxPagesPerTask),
        enableCompanyDetails: rawInput.enableCompanyDetails === true,
        companyIds: asList(rawInput.companyIds),
        companyUrls: asList(rawInput.companyUrls),
        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: asList(rawInput.scrapeUrls),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        maxProductsPerCompany: Math.min(Math.max(positiveInt(rawInput.maxProductsPerCompany ?? 10, 10), 1), 100),
        maxItems: Math.min(positiveInt(rawInput.maxItems, DEFAULT_MAX_ITEMS), MAX_ITEMS_CAP),
        delayBetweenRequestsMs: Math.max(
            0,
            Math.min(
                Number.isFinite(rawInput.delayBetweenRequestsMs) ? Number(rawInput.delayBetweenRequestsMs) : 250,
                5000,
            ),
        ),
        // Each company costs two lookups (profile + its own site), so the
        // default fan-out is higher than a single-request actor's.
        concurrency: Math.max(1, Math.min(positiveInt(rawInput.concurrency, 5), 8)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
