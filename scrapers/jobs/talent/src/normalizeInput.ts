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

function asInt(value: unknown, fallback: number, min: number, max: number): number {
    if (value === null || value === undefined || value === '') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.floor(n), min), max);
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        enableJobSearch: raw.enableJobSearch !== false,
        jobKeywords: asList(raw.jobKeywords),
        jobLocation: (raw.jobLocation ?? 'United States').trim() || 'United States',
        jobsPerQuery: asInt(raw.jobsPerQuery, 10, 1, 1000),
        fetchFullDetails: raw.fetchFullDetails === true,

        enableCompanyJobs: raw.enableCompanyJobs === true,
        companyNames: asList(raw.companyNames),
        jobsPerCompany: asInt(raw.jobsPerCompany, 10, 1, 1000),

        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        jobUrls: asList(raw.jobUrls),

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
