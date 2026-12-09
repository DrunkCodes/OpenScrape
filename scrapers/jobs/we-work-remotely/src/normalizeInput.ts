import type { ActorInput, NormalizedInput } from './types.js';
import { normalizeCategorySlug } from './utils/mapping.js';

export const DEFAULT_RUN_MAX_ITEMS = 10_000;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr(value: string[] | undefined): string[] {
    return Array.isArray(value)
        ? value.map((v) => String(v).trim()).filter(Boolean)
        : [];
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const categories = arr(rawInput.jobCategories).map(normalizeCategorySlug).filter(Boolean);
    return {
        enableJobSearch: rawInput.enableJobSearch !== false,
        jobKeywords: arr(rawInput.jobKeywords),
        jobCategories: categories,
        jobLocation: (rawInput.jobLocation ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? 10, 1, 200),
        searchFetchFullDetails: rawInput.searchFetchFullDetails === true,

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        jobUrls: arr(rawInput.jobUrls),

        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}
