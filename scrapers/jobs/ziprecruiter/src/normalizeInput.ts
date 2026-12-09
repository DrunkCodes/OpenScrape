import type { ActorInput, JobRemote, NormalizedInput } from './types.js';

const MAX_ITEMS_CAP = 10_000;

const ALL_EXPERIENCE = ['internship', 'entry', 'associate', 'mid_senior', 'director', 'executive'] as const;
const ALL_JOB_TYPES = ['full_time', 'part_time', 'contract', 'temporary', 'internship'] as const;
const ALL_REMOTE: JobRemote[] = ['onsite', 'remote', 'hybrid'];

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

function legacyRemote(raw: ActorInput): JobRemote[] {
    const fromNew = arr(raw.jobRemote);
    if (fromNew.length) return fromNew;
    if (raw.remoteOnly === true) return ['remote'];
    return [];
}

function legacyScrapeUrls(raw: ActorInput): string[] {
    const urls = arr(raw.scrapeUrls);
    if (urls.length) return urls;
    return arr(raw.jobUrls);
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const country = (rawInput.country ?? 'us').trim().toLowerCase() || 'us';
    const jobRemote = legacyRemote(rawInput);
    const salaryMin = rawInput.salaryMin != null && rawInput.salaryMin > 0 ? rawInput.salaryMin : null;
    const salaryMax = rawInput.salaryMax != null && rawInput.salaryMax > 0 ? rawInput.salaryMax : null;

    return {
        jobKeywords: arr(rawInput.jobKeywords),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobSkills: arr(rawInput.jobSkills),
        jobLocation: (rawInput.jobLocation ?? 'United States').trim() || 'United States',
        jobExperienceLevels: arr(rawInput.jobExperienceLevels),
        jobTypes: arr(rawInput.jobTypes),
        jobRemote: jobRemote.length ? jobRemote : [...ALL_REMOTE],
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobSort: rawInput.jobSort ?? 'relevance',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? rawInput.maxItems ?? 25, 1, 1000),
        radiusMiles: clamp(rawInput.radiusMiles ?? 25, 0, 500),
        salaryMin,
        salaryMax,
        industryFilter: (rawInput.industryFilter ?? '').trim(),
        educationLevels: arr(rawInput.educationLevels),
        easyApply: rawInput.easyApply === true,
        externalApplyOnly: rawInput.externalApplyOnly === true,
        excludeListingKeys: arr(rawInput.excludeListingKeys),
        fetchJobDetails: rawInput.fetchJobDetails !== false,

        enableCompanyJobs: rawInput.enableCompanyJobs === true,
        companyNames: arr(rawInput.companyNames),
        jobsPerCompany: clamp(rawInput.jobsPerCompany ?? rawInput.jobsPerQuery ?? 25, 1, 1000),

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        scrapeUrls: legacyScrapeUrls(rawInput),

        country,
        maxItems: clamp(rawInput.maxItems ?? 10_000, 1, MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

export function defaultExperienceLevels(): typeof ALL_EXPERIENCE {
    return [...ALL_EXPERIENCE];
}

export function defaultJobTypes(): typeof ALL_JOB_TYPES {
    return [...ALL_JOB_TYPES];
}

export function defaultJobRemote(): JobRemote[] {
    return [...ALL_REMOTE];
}