import type { ActorInput, JobRemote, NormalizedInput } from './types.js';
import { resolveBaseUrl } from './utils/url.js';

const MAX_ITEMS_CAP = 10_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

function remoteToFilter(remote: JobRemote[]): JobRemote[] {
    return remote.length ? remote : [];
}

function legacyKeywords(raw: ActorInput): string[] {
    const fromNew = arr(raw.jobKeywords);
    if (fromNew.length) return fromNew;
    if (!Array.isArray(raw.searchTasks)) return [];
    return raw.searchTasks
        .map((t) => (t?.query ?? '').trim())
        .filter(Boolean);
}

function legacyLocation(raw: ActorInput): string {
    const loc = (raw.jobLocation ?? '').trim();
    if (loc) return loc;
    const first = raw.searchTasks?.find((t) => (t?.location ?? '').trim());
    return (first?.location ?? 'United States').trim() || 'United States';
}

function legacyJobSearchEnabled(raw: ActorInput): boolean {
    if (raw.enableJobSearch === false) return false;
    if (raw.enableJobSearch === true) return true;
    return raw.enableSearch !== false;
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const country = (rawInput.country ?? 'us').trim().toLowerCase() || 'us';

    return {
        enableJobSearch: legacyJobSearchEnabled(rawInput),
        jobKeywords: legacyKeywords(rawInput),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobLocation: legacyLocation(rawInput),
        jobExperienceLevels: arr(rawInput.jobExperienceLevels ?? rawInput.experienceLevels),
        jobTypes: arr(rawInput.jobTypes),
        jobRemote: remoteToFilter(
            arr(rawInput.jobRemote).length
                ? arr(rawInput.jobRemote)
                : rawInput.remoteFilter === true
                    ? ['remote']
                    : [],
        ),
        jobDatePosted: rawInput.jobDatePosted ?? rawInput.datePosted ?? 'any',
        jobSort: rawInput.jobSort ?? rawInput.sort ?? 'relevance',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? rawInput.maxItems ?? 25, 1, 1000),
        radiusMiles: clamp(rawInput.radiusMiles ?? 25, 0, 100),
        fetchJobDetails: rawInput.fetchJobDetails !== false,

        enableCompanyJobs: rawInput.enableCompanyJobs === true,
        companyNames: arr(rawInput.companyNames),
        jobsPerCompany: clamp(rawInput.jobsPerCompany ?? rawInput.jobsPerQuery ?? 25, 1, 1000),

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        jobUrls: arr(rawInput.jobUrls),

        country,
        baseUrl: resolveBaseUrl(country),
        maxItems: clamp(rawInput.maxItems ?? 10_000, 1, MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}