import type { ActorInput, NormalizedInput } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    return {
        jobKeywords: arr(rawInput.jobKeywords),
        jobTitle: (rawInput.jobTitle ?? '').trim(),
        jobCompany: (rawInput.jobCompany ?? '').trim(),
        jobLocation: (rawInput.jobLocation ?? 'United States').trim(),
        jobExperienceLevels: arr(rawInput.jobExperienceLevels),
        jobTypes: arr(rawInput.jobTypes),
        jobRemote: arr(rawInput.jobRemote),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobSort: rawInput.jobSort ?? 'relevance',
        jobsPerQuery: clamp(rawInput.jobsPerQuery ?? rawInput.maxItems ?? 25, 1, 1000),
        fetchJobDetails: rawInput.fetchJobDetails !== false,
        includeRaw: rawInput.includeRaw === true,
    };
}