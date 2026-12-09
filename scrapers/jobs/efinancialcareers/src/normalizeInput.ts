import type { ActorInput } from './types.js';

/**
 * Run volume is controlled per feature section (jobsPerQuery,
 * jobsPerCompany, and the size of ID/URL lists). This safety ceiling
 * only applies when nothing else stops the run.
 */
export const DEFAULT_RUN_MAX_ITEMS = 10_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function cleanList(value: string[] | undefined): string[] {
    if (!Array.isArray(value)) return [];
    return value.map((v) => String(v).trim()).filter(Boolean);
}

export function normalizeInput(input: ActorInput): ActorInput {
    const jobKeywords = cleanList(input.jobKeywords);
    if (!jobKeywords.length && input.jobKeyword?.trim()) {
        jobKeywords.push(input.jobKeyword.trim());
    }

    const country = (input.country ?? 'GB').toString().toUpperCase() === 'US' ? 'US' : 'GB';

    return {
        ...input,
        country,
        jobKeywords,
        jobTitle: (input.jobTitle ?? '').trim(),
        jobLocation: (input.jobLocation ?? '').trim(),
        jobsPerQuery: clamp(Number(input.jobsPerQuery ?? 10) || 10, 1, 200),
        fetchJobDetails: input.fetchJobDetails === true,
        jobIds: cleanList(input.jobIds),
        jobUrls: cleanList(input.jobUrls),
        companyNames: cleanList(input.companyNames),
        jobsPerCompany: clamp(Number(input.jobsPerCompany ?? input.jobsPerQuery ?? 10) || 10, 1, 200),
        scrapeUrls: cleanList(input.scrapeUrls),
        webhookFormat: input.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
