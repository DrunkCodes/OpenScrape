import type { ActorInput, NormalizedInput } from './types.js';

const MAX_ITEMS_CAP = 10_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    return {
        enableJobSearch: rawInput.enableJobSearch !== false,
        jobKeywords: arr(rawInput.jobKeywords),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobLocation: (rawInput.jobLocation ?? '').trim(),
        jobTypes: arr(rawInput.jobTypes),
        jobEmploymentHours: arr(rawInput.jobEmploymentHours),
        jobRemote: arr(rawInput.jobRemote),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobSort: rawInput.jobSort ?? 'relevance',
        graduateOnly: rawInput.graduateOnly === true,
        directEmployerOnly: rawInput.directEmployerOnly === true,
        hideTrainingJobs: rawInput.hideTrainingJobs === true,
        salaryFrom: clamp(rawInput.salaryFrom ?? 0, 0, 1_000_000),
        salaryTo: clamp(rawInput.salaryTo ?? 0, 0, 1_000_000),
        proximityMiles: clamp(rawInput.proximityMiles ?? 10, 0, 100),
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? 25, 1, 1000),
        fetchJobDetails: rawInput.fetchJobDetails !== false,

        enableCompanyJobs: rawInput.enableCompanyJobs === true,
        companyUrls: arr(rawInput.companyUrls),
        jobsPerCompany: clamp(rawInput.jobsPerCompany ?? rawInput.jobsPerQuery ?? 25, 1, 1000),

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        jobUrls: arr(rawInput.jobUrls),

        maxItems: clamp(rawInput.maxItems ?? 10_000, 1, MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}