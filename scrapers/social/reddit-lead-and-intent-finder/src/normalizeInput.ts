import type { ActorInput, NormalizedInput } from './types.js';
import { INTENT_PRESET_KEYS } from './intent/presets.js';
import { normalizeKeywords, normalizeSubreddits, normalizeUsernames } from './utils/fields.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function normalizePresets(values: string[] | undefined): string[] {
    if (!values || !values.length) return [...INTENT_PRESET_KEYS];
    const valid = new Set<string>(INTENT_PRESET_KEYS);
    const picked = values.map((v) => v.trim()).filter((v) => valid.has(v));
    return picked.length ? picked : [...INTENT_PRESET_KEYS];
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        topicKeywords: normalizeKeywords(raw.topicKeywords),
        searchQueries: normalizeKeywords(raw.searchQueries),
        subreddits: normalizeSubreddits(raw.subreddits),
        mode: raw.mode ?? 'both',
        stream: raw.stream ?? 'posts',

        intentPresets: normalizePresets(raw.intentPresets),
        customIntentPhrases: normalizeKeywords(raw.customIntentPhrases),
        matchMode: raw.matchMode ?? 'substring',
        caseSensitive: raw.caseSensitive === true,

        requireTopicMatch: raw.requireTopicMatch !== false,
        ignoreKeywords: normalizeKeywords(raw.ignoreKeywords),

        searchSort: raw.searchSort ?? 'relevance',
        searchTime: raw.searchTime ?? 'all',
        resultsPerQuery: clamp(raw.resultsPerQuery ?? 50, 1, 1000),
        lookback: clamp(raw.lookback ?? 50, 1, 1000),

        enrichAuthor: raw.enrichAuthor === true,
        minAccountAgeDays: Math.max(0, raw.minAccountAgeDays ?? 0),
        minKarma: Math.max(0, raw.minKarma ?? 0),

        minRelevance: clamp(raw.minRelevance ?? 0, 0, 100),
        minScore: raw.minScore ?? 0,
        includeNsfw: raw.includeNsfw === true,
        excludeLockedOrRemoved: raw.excludeLockedOrRemoved !== false,

        authorAllowlist: normalizeUsernames(raw.authorAllowlist),
        authorDenylist: normalizeUsernames(raw.authorDenylist),

        sinceId: raw.sinceId?.trim() ?? '',
        maxLeads: Math.max(0, raw.maxLeads ?? 0),

        webhookUrl: raw.webhookUrl?.trim() ?? '',
        webhookFormat: raw.webhookFormat ?? 'json',
        includeRaw: raw.includeRaw === true,

        redditClientId: raw.redditClientId?.trim() || undefined,
        redditClientSecret: raw.redditClientSecret?.trim() || undefined,
        proxyConfiguration: raw.proxyConfiguration,
    };
}
