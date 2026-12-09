import type { ActorInput, NormalizedInput, PostSearchMode } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

function inferSearchMode(
    explicit: PostSearchMode | undefined,
    urlValues: string[],
    keywordValues: string[],
    defaultMode: PostSearchMode,
): PostSearchMode {
    if (explicit) return explicit;
    if (keywordValues.length) return 'keyword';
    if (urlValues.length) return defaultMode === 'profile' ? 'profile' : 'url';
    return defaultMode;
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const postKeywords = arr(rawInput.postKeywords);
    const postUrls = arr(rawInput.postUrls);
    const activityProfiles = arr(rawInput.activityProfiles);

    const postSearchMode = inferSearchMode(
        rawInput.postSearchMode,
        postUrls.length ? postUrls : activityProfiles,
        postKeywords,
        'keyword',
    );

    return {
        postSearchMode,
        postUrls,
        activityProfiles,
        postsPerProfile: clamp(rawInput.postsPerProfile ?? 20, 1, 500),
        postKeywords,
        postLocation: (rawInput.postLocation ?? '').trim(),
        postAuthor: (rawInput.postAuthor ?? '').trim(),
        postCompany: (rawInput.postCompany ?? '').trim(),
        postTopic: (rawInput.postTopic ?? '').trim(),
        postDatePosted: rawInput.postDatePosted ?? 'any',
        postSort: rawInput.postSort ?? 'relevance',
        postsPerQuery: clamp(rawInput.postsPerQuery ?? rawInput.maxItems ?? 25, 1, 1000),
        serpProvider: rawInput.serpProvider ?? 'native',
        serpApiKey: (rawInput.serpApiKey ?? process.env.SERPAPI_KEY ?? '').trim(),
        includeComments: rawInput.includeComments !== false,
        maxItems: clamp(rawInput.maxItems ?? 1000, 1, 100000),
        includeRaw: rawInput.includeRaw === true,
    };
}