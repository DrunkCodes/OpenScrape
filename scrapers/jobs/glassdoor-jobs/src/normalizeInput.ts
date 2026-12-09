import type { ActorInput, NormalizedInput, UrlParamInput } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const fetchJobDetails =
        rawInput.fetchJobDetails !== false && rawInput.fetchJobDescriptions !== false;

    return {
        jobKeywords: arr(rawInput.jobKeywords),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobLocation: (rawInput.jobLocation ?? 'United States').trim(),
        jobTypes: arr(rawInput.jobTypes),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobSort: rawInput.jobSort === 'date' ? 'date' : 'relevant',
        easyApply: rawInput.easyApply === true,
        remoteOnly: rawInput.remoteOnly === true,
        minRating: typeof rawInput.minRating === 'number' ? Math.min(Math.max(rawInput.minRating, 0), 5) : null,
        employerSizes: rawInput.employerSizes ?? '',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? rawInput.maxItems ?? 25, 1, 1000),
        fetchJobDetails,
        excludeJobIds: arr(rawInput.excludeJobIds).map(String),
        urlParams: Array.isArray(rawInput.urlParams)
            ? rawInput.urlParams.filter((p): p is UrlParamInput => Boolean(p?.key && p?.value))
            : [],

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: arr(rawInput.scrapeUrls),

        countryId: clamp(rawInput.countryId ?? 1, 1, 30),
        maxPagesPerQuery: clamp(rawInput.maxPagesPerQuery ?? 34, 1, 100),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}