import type { ActorInput, JobRemote, NormalizedInput } from './types.js';
import { resolveSeekSite } from './utils/url.js';

const MAX_ITEMS_CAP = 10_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

function defaultLocation(country: string): string {
    const map: Record<string, string> = {
        au: 'Australia',
        nz: 'New Zealand',
        uk: 'United Kingdom',
        sg: 'Singapore',
        hk: 'Hong Kong',
        id: 'Indonesia',
        th: 'Thailand',
        my: 'Malaysia',
        ph: 'Philippines',
    };
    return map[country] ?? 'Australia';
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const country = (rawInput.country ?? 'au').trim().toLowerCase() || 'au';
    const site = resolveSeekSite(country);

    return {
        enableJobSearch: rawInput.enableJobSearch !== false,
        jobKeywords: arr(rawInput.jobKeywords),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobLocation: (rawInput.jobLocation ?? '').trim() || defaultLocation(country),
        jobTypes: arr(rawInput.jobTypes),
        jobRemote: arr(rawInput.jobRemote).length
            ? arr(rawInput.jobRemote)
            : (['onsite', 'remote', 'hybrid'] as JobRemote[]),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobSort: rawInput.jobSort ?? 'relevance',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? 25, 1, 1000),
        fetchJobDetails: rawInput.fetchJobDetails !== false,

        enableCompanyJobs: rawInput.enableCompanyJobs === true,
        companyNames: arr(rawInput.companyNames),
        jobsPerCompany: clamp(rawInput.jobsPerCompany ?? rawInput.jobsPerQuery ?? 25, 1, 1000),

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        jobUrls: arr(rawInput.jobUrls),

        country,
        site,
        maxItems: clamp(rawInput.maxItems ?? 10_000, 1, MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}