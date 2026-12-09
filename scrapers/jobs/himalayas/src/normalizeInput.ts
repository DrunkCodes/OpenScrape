import type { ActorInput, JobSortOrder, NormalizedInput, WebhookFormat } from './types.js';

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

const VALID_SORTS: JobSortOrder[] = [
    'relevant',
    'recent',
    'salaryAsc',
    'salaryDesc',
    'nameAToZ',
    'nameZToA',
    'jobs',
];

function asSort(value: unknown): JobSortOrder {
    return VALID_SORTS.includes(value as JobSortOrder) ? (value as JobSortOrder) : 'relevant';
}

/** Company slugs: lowercase, spaces become dashes, one per entry. */
function asSlugs(value: unknown): string[] {
    return asList(value)
        .map((s) => s.trim().toLowerCase().replace(/\s+/g, '-'))
        .map((s) => s.replace(/[^a-z0-9-]/g, ''))
        .filter(Boolean);
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        enableJobSearch: raw.enableJobSearch !== false,
        jobKeywords: asList(raw.jobKeywords),
        jobCountry: (raw.jobCountry ?? '').trim(),
        worldwideOnly: raw.worldwideOnly === true,
        seniority: asList(raw.seniority),
        employmentType: asList(raw.employmentType),
        jobSort: asSort(raw.jobSort),
        jobsPerQuery: asInt(raw.jobsPerQuery, 10, 1, 1000),
        fetchFullDetails: raw.fetchFullDetails === true,

        enableBrowseFeed: raw.enableBrowseFeed === true,
        feedMaxJobs: asInt(raw.feedMaxJobs, 10, 1, 5000),

        enableCompanyJobs: raw.enableCompanyJobs === true,
        companySlugs: asSlugs(raw.companySlugs),
        jobsPerCompany: asInt(raw.jobsPerCompany, 10, 1, 1000),

        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        jobUrls: asList(raw.jobUrls),

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
