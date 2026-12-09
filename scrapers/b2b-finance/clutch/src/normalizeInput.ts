import type { ActorInput, NormalizedInput, NormalizedSearchTask } from './types.js';

/**
 * Hard ceiling on dataset rows for one run when the owner sets nothing.
 *
 * Deliberately not a user-facing input field: per-lookup "Max results" is the
 * control users understand, and a second visible cap only caused truncated
 * runs. The owner keeps the lever through the `RUN_MAX_ITEMS` env var.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Reviews collected per company when the user does not choose a depth. */
export const DEFAULT_REVIEWS_PER_COMPANY = 10;
/** Upper bound on per-company review depth — keeps runtime predictable. */
export const MAX_REVIEWS_PER_COMPANY = 200;
/** Reviews the profile lists per page; the first page is the profile itself. */
export const REVIEWS_PER_PAGE = 10;

/**
 * First-run demo: a service and a market that always have depth, small enough
 * that a new user sees rows in seconds.
 */
export const DEMO_TASK: NormalizedSearchTask = { service: 'developers', location: 'New York', maxResults: 10 };

/** Owner-configured ceiling only; input values are intentionally not honoured. */
function resolveRunMaxItems(): number {
    const fromEnv = Number.parseInt(process.env.RUN_MAX_ITEMS ?? '', 10);
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_RUN_MAX_ITEMS;
}

/** Fill defaults on one directory lookup. */
function normTask(task: { service?: string; location?: string; maxResults?: number }): NormalizedSearchTask {
    return {
        service: (task.service || '').trim(),
        location: (task.location || '').trim(),
        maxResults: task.maxResults,
    };
}

/**
 * Fill input defaults. Company search is the primary feature and stays on
 * unless the user explicitly turns it off; an input that never mentions the
 * lookup list gets the demo lookup so a first run always produces something.
 */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    const enableSearch = raw.enableCompanySearch !== false;

    let searchTasks: NormalizedSearchTask[] = [];
    if (enableSearch) {
        if (raw.searchTasks === undefined) {
            // Nothing was configured at all — run the demo.
            searchTasks = [DEMO_TASK];
        } else {
            // Keep rows that say anything at all so validation can name the
            // missing half instead of the row silently vanishing and the run
            // reporting "no features enabled".
            searchTasks = raw.searchTasks
                .map(normTask)
                .filter((task) => task.service || task.location);
        }
    }

    const reviewsPerCompany = Math.min(
        MAX_REVIEWS_PER_COMPANY,
        Math.max(1, Math.round(raw.reviewsPerCompany ?? DEFAULT_REVIEWS_PER_COMPANY)),
    );

    return {
        enableCompanySearch: enableSearch,
        searchTasks,
        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: (raw.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean),
        enableCompanyDetails: raw.enableCompanyDetails === true,
        enableReviews: raw.enableReviews === true,
        enableLeadDetails: raw.enableLeadDetails === true,
        reviewsPerCompany,
        maxItems: resolveRunMaxItems(),
        paywallLimited: false,
        concurrency: Math.min(4, Math.max(1, Math.round(raw.concurrency ?? 2))),
        webhookUrl: raw.webhookUrl?.trim() || '',
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
