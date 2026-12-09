import type { ActorInput, NormalizedInput, NormalizedSearchTask } from './types.js';

/**
 * Hard ceiling on dataset rows for one run when the owner sets nothing.
 *
 * Deliberately not a user-facing input field: per-search "Max results" is the
 * control users understand, and a second visible cap only caused truncated
 * runs. The owner keeps the lever through the `RUN_MAX_ITEMS` env var.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Owner-configured ceiling only; input values are intentionally not honoured. */
function resolveRunMaxItems(): number {
    const fromEnv = Number.parseInt(process.env.RUN_MAX_ITEMS ?? '', 10);
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_RUN_MAX_ITEMS;
}

/** Fill defaults on one search task. */
function normTask(t: { keyword?: string; location?: string; country?: string; maxResults?: number }): NormalizedSearchTask {
    return {
        keyword: (t.keyword || '').trim(),
        location: (t.location || '').trim(),
        country: (t.country || '').trim(),
        maxResults: t.maxResults,
    };
}

/**
 * Fill input defaults. Search is the primary feature and stays on unless the
 * user explicitly turns it off; the legacy single-search convenience fields
 * (keyword/location/country) keep previously saved inputs working.
 */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    const enableSearch = raw.enableSearch !== false;

    let searchTasks: NormalizedSearchTask[] = [];
    if (enableSearch) {
        // Keep rows that say anything at all so validation can name the missing
        // keyword instead of the task silently vanishing and the run reporting
        // "no features enabled".
        if (raw.searchTasks?.length) {
            searchTasks = raw.searchTasks.map(normTask).filter((t) => t.keyword || t.location || t.country);
        } else if (raw.keyword || raw.location || raw.country) {
            searchTasks = [normTask({ keyword: raw.keyword, location: raw.location, country: raw.country })].filter(
                (t) => t.keyword || t.location || t.country,
            );
        }
    }

    // Each enrichment stands on its own, so lead details can run on a fast card
    // without paying for a company-profile lookup. The old master switch is still
    // honoured as "turn both on" so previously saved inputs keep working.
    const legacyMaster = raw.enableEnrichment === true;

    return {
        enableSearch: searchTasks.length > 0,
        searchTasks,
        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: (raw.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean),
        enableListingDetails: raw.enableListingDetails === true || legacyMaster,
        enableLeadDetails: raw.enableLeadDetails === true || legacyMaster,
        maxItems: resolveRunMaxItems(),
        paywallLimited: false,
        concurrency: raw.concurrency ?? 2,
        webhookUrl: raw.webhookUrl?.trim() || '',
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
