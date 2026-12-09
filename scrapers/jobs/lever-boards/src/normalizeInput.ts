import type { ActorInput, NormalizedInput } from './types.js';
import { uniqueCompanySlugs } from './utils/mapping.js';

export const DEFAULT_RUN_MAX_ITEMS = 10_000;
const MAX_ITEMS_CAP = 10_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr(value: string[] | undefined): string[] {
    return Array.isArray(value)
        ? value.map((v) => String(v).trim()).filter(Boolean)
        : [];
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    return {
        enableBoardJobs: rawInput.enableBoardJobs !== false,
        companySlugs: uniqueCompanySlugs(arr(rawInput.companySlugs)),
        jobKeywords: arr(rawInput.jobKeywords),
        jobLocation: (rawInput.jobLocation ?? '').trim(),
        jobDepartment: (rawInput.jobDepartment ?? '').trim(),
        remoteOnly: rawInput.remoteOnly === true,
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobsPerCompany: clamp(rawInput.jobsPerCompany ?? 10, 1, 200),
        searchFetchFullDetails: rawInput.searchFetchFullDetails === true,

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        jobUrls: arr(rawInput.jobUrls),

        maxItems: clamp(rawInput.maxItems ?? 100, 1, MAX_ITEMS_CAP),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
