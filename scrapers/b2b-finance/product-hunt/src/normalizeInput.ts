import type { ActorInput, NormalizedInput, WebhookFormat } from './types.js';

const MAX_PER_MODE_CAP = 500;

/** Accept an array, or a comma/newline separated string (API users). */
function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function positiveInt(value: unknown, fallback: number, cap: number): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.floor(n), 1), cap);
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        enableTopLaunches: raw.enableTopLaunches !== false,
        topLaunchesMaxResults: positiveInt(raw.topLaunchesMaxResults, 10, MAX_PER_MODE_CAP),
        enableSearch: raw.enableSearch === true,
        searchKeywords: asList(raw.searchKeywords),
        searchMaxResults: positiveInt(raw.searchMaxResults, 10, MAX_PER_MODE_CAP),
        enableCategoryBrowse: raw.enableCategoryBrowse === true,
        categories: asList(raw.categories),
        categoryMaxResults: positiveInt(raw.categoryMaxResults, 10, MAX_PER_MODE_CAP),
        enableProductUrls: raw.enableProductUrls === true,
        productUrls: asList(raw.productUrls),

        enableProductDetails: raw.enableProductDetails !== false,
        enableLeadDetails: raw.enableLeadDetails !== false,

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
