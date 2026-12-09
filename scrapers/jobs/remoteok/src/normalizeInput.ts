import type { ActorInput, NormalizedInput } from './types.js';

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
        enableJobSearch: rawInput.enableJobSearch !== false,
        jobKeywords: arr(rawInput.jobKeywords),
        jobTags: arr(rawInput.jobTags).map((tag) => tag.toLowerCase()),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobLocation: (rawInput.jobLocation ?? '').trim(),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? 25, 1, 1000),

        enableScrapeByUrl: rawInput.enableScrapeByUrl === true,
        jobUrls: arr(rawInput.jobUrls),

        maxItems: clamp(rawInput.maxItems ?? 10_000, 1, MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}