import type { ActorInput, NormalizedInput, WebhookFormat } from './types.js';

/** Accept an array, or a comma/newline separated string (API users). */
function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[;\n]/)
            .flatMap((s) => s.split(','))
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

/** Keep URL lists tidy — drop empties, keep http(s) URLs only. */
function asUrlList(value: unknown): string[] {
    return asList(value).filter((s) => /^https?:\/\//i.test(s));
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        enableJobs: raw.enableJobs !== false,
        jobKeywords: asList(raw.jobKeywords),
        jobRoles: asList(raw.jobRoles)
            .map((s) => s.trim().toLowerCase().replace(/\s+/g, '-'))
            .filter(Boolean),
        feedMaxJobs: nonNegativeInt(raw.feedMaxJobs, 10, 100_000),
        feedRemoteOnly: raw.feedRemoteOnly === true,

        enableCompanies: raw.enableCompanies === true,
        companyKeywords: asList(raw.companyKeywords),
        feedMaxCompanies: nonNegativeInt(raw.feedMaxCompanies, 10, 100_000),

        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        jobUrls: asUrlList(raw.jobUrls),
        companyUrls: asUrlList(raw.companyUrls),

        enableLeadDetails: raw.enableLeadDetails !== false,

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
