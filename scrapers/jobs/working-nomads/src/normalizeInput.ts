import type { ActorInput, NormalizedInput, WebhookFormat } from './types.js';

/** Accept an array, or a comma/newline separated string (API users). */
function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[;\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function nonNegativeInt(value: unknown, fallback: number, cap: number): number {
    if (value === null || value === undefined || value === '') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.min(Math.floor(n), cap);
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        enableJobSearch: raw.enableJobSearch !== false,
        jobKeywords: asList(raw.jobKeywords),
        jobCategories: asList(raw.jobCategories),
        jobLocation: String(raw.jobLocation ?? '').trim(),
        jobsMaxResults: nonNegativeInt(raw.jobsMaxResults, 10, 100_000),

        enableJobDetails: raw.enableJobDetails === true,

        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        jobUrls: asList(raw.jobUrls),

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
