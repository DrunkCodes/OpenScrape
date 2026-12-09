import type { ActorInput, NormalizedInput } from './types.js';

/**
 * Hard ceiling on dataset rows for one run when the owner sets nothing.
 *
 * Deliberately not a second user-facing cap field: per-search "Max results"
 * is the control users understand. Because the field is gone from the
 * Console, any value left over in a previously saved input is ignored too —
 * a stale number silently capping a run is exactly the confusion this
 * removes. The owner keeps the lever through the `RUN_MAX_ITEMS` env var.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Owner-configured ceiling only (RUN_MAX_ITEMS); there is no user-facing total-cap field. */
function resolveRunMaxItems(): number {
    const fromEnv = Number.parseInt(process.env.RUN_MAX_ITEMS ?? '', 10);
    return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_RUN_MAX_ITEMS;
}

/**
 * Fill input defaults and merge single-task convenience fields into
 * searchTasks when no explicit tasks are provided.
 */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    const searchTasks =
        raw.searchTasks?.length
            ? raw.searchTasks.map((t) => ({
                  keyword: (t.keyword || raw.keyword || '').trim(),
                  location: (t.location || raw.location || '').trim(),
                  maxResults: t.maxResults,
              }))
            : raw.location || raw.keyword
              ? [
                    {
                        keyword: (raw.keyword || '').trim(),
                        location: (raw.location || '').trim(),
                        maxResults: undefined,
                    },
                ]
              : [];

    const normalizedTasks = searchTasks
        .map((t) => ({
            keyword: t.keyword.trim(),
            location: t.location.trim(),
            maxResults: t.maxResults,
        }))
        .filter((t) => t.keyword && t.location);

    return {
        enableSearch: raw.enableSearch !== false,
        searchTasks: normalizedTasks,
        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: (raw.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean),
        enableProfileDetails: raw.enableProfileDetails === true,
        enableReviews: raw.enableReviews === true,
        maxReviewsPerBusiness: Math.max(1, Math.min(raw.maxReviewsPerBusiness ?? 10, 50)),
        maxTotalItems: resolveRunMaxItems(),
        searchMaxPages: Math.max(1, Math.min(raw.searchMaxPages ?? 5, 20)),
        webhookUrl: raw.webhookUrl?.trim() || '',
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
