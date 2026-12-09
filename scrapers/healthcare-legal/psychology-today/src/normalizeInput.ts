import type { ActorInput, NormalizedInput } from './types.js';

/**
 * Hard ceiling on dataset rows for one run when the owner sets nothing.
 *
 * Deliberately not a user-facing input field: per-search "Max results" is the
 * control users understand, and a second visible cap only caused truncated
 * runs. Because the field is gone from the Console, any value left over in a
 * previously saved input is ignored too — a stale number silently capping a
 * run is exactly the confusion this removes. The owner keeps the lever through
 * the `RUN_MAX_ITEMS` env var.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

/** Owner-configured ceiling only; input values are intentionally not honoured. */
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
                  category: t.category || raw.category || 'therapists',
                  specialty: t.specialty || raw.specialty || '',
                  location: (t.location || raw.location || '').trim(),
                  maxResults: t.maxResults,
              }))
            : raw.location || raw.specialty || raw.category
              ? [
                    {
                        category: raw.category || 'therapists',
                        specialty: raw.specialty || '',
                        location: (raw.location || '').trim(),
                        maxResults: undefined,
                    },
                ]
              : [];

    const normalizedTasks = searchTasks.map((t) => ({
        category: t.category || 'therapists',
        specialty: t.specialty || '',
        location: (t.location || '').trim(),
        maxResults: t.maxResults,
    }));

    return {
        enableSearch: raw.enableSearch !== false,
        searchTasks: normalizedTasks,
        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: (raw.scrapeUrls ?? []).map((u) => String(u).trim()).filter(Boolean),
        enableLeadDetails: raw.enableLeadDetails === true,
        maxItems: resolveRunMaxItems(),
        searchMaxPages: raw.searchMaxPages ?? 5,
        concurrency: raw.concurrency ?? 2,
        webhookUrl: raw.webhookUrl?.trim() || '',
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
