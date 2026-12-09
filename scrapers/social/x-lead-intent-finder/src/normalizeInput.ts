/**
 * Normalize raw actor input into a fully-defaulted NormalizedInput.
 */

import { DEFAULTS } from './config/constants.js';
import { INTENT_PRESET_KEYS } from './intent/presets.js';
import type { ActorInput, NormalizedInput } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function cleanList(values: string[] | undefined): string[] {
    if (!values || !Array.isArray(values)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of values) {
        const v = String(raw ?? '').trim();
        if (!v || seen.has(v.toLowerCase())) continue;
        seen.add(v.toLowerCase());
        out.push(v);
    }
    return out;
}

function cleanHandles(values: string[] | undefined): string[] {
    return cleanList(values).map((v) => v.replace(/^@+/, ''));
}

function normalizePresets(values: string[] | undefined): string[] {
    if (!values || !values.length) return [...INTENT_PRESET_KEYS];
    const valid = new Set<string>(INTENT_PRESET_KEYS);
    const picked = values.map((v) => v.trim()).filter((v) => valid.has(v));
    return picked.length ? picked : [...INTENT_PRESET_KEYS];
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    const minFollowers = Math.max(0, raw.minFollowers ?? 0);
    const minAccountAgeDays = Math.max(0, raw.minAccountAgeDays ?? 0);
    const mustBeVerified = raw.mustBeVerified === true;
    const maxFollowingRatio = Math.max(0, raw.maxFollowingRatio ?? 0);

    const anyGate = minFollowers > 0 || minAccountAgeDays > 0 || mustBeVerified || maxFollowingRatio > 0;

    return {
        topicKeywords: cleanList(raw.topicKeywords),

        sourceSearch: raw.sourceSearch !== false,
        sourceHashtags: raw.sourceHashtags === true,
        sourceMentions: raw.sourceMentions === true,
        sourceReplies: raw.sourceReplies === true,
        sourceQuotes: raw.sourceQuotes === true,
        sourceList: raw.sourceList === true,
        sourceCommunity: raw.sourceCommunity === true,
        sourceTimeline: raw.sourceTimeline === true,

        searchQueries: cleanList(raw.searchQueries),
        hashtags: cleanList(raw.hashtags).map((h) => h.replace(/^#+/, '')),
        mentionHandles: cleanHandles(raw.mentionHandles),
        targetTweetsOrAccounts: cleanList(raw.targetTweetsOrAccounts),
        listIds: cleanList(raw.listIds),
        communityIds: cleanList(raw.communityIds),
        timelineHandles: cleanHandles(raw.timelineHandles),

        searchType: raw.searchType === 'Top' ? 'Top' : 'Latest',
        searchStartDate: raw.searchStartDate?.trim() ?? '',
        searchEndDate: raw.searchEndDate?.trim() ?? '',
        targetAccountTweetLimit: clamp(raw.targetAccountTweetLimit ?? 10, 1, 100),

        intentPresets: normalizePresets(raw.intentPresets),
        customIntentPhrases: cleanList(raw.customIntentPhrases),
        matchMode: raw.matchMode ?? 'substring',
        caseSensitive: raw.caseSensitive === true,
        requireTopicMatch: raw.requireTopicMatch !== false,
        ignoreKeywords: cleanList(raw.ignoreKeywords),
        matchInBio: raw.matchInBio !== false,

        minRelevance: clamp(raw.minRelevance ?? DEFAULTS.minRelevance, 0, 100),
        enrichAuthor: raw.enrichAuthor === true || anyGate,
        minFollowers,
        minAccountAgeDays,
        mustBeVerified,
        maxFollowingRatio,
        useAuthorInfluence: raw.useAuthorInfluence === true,
        language: raw.language?.trim() ?? '',
        excludeRetweets: raw.excludeRetweets !== false,
        excludeReplies: raw.excludeReplies === true,
        includeSensitive: raw.includeSensitive === true,
        minLikes: Math.max(0, raw.minLikes ?? 0),
        minEngagement: Math.max(0, raw.minEngagement ?? 0),
        authorAllowlist: cleanHandles(raw.authorAllowlist),
        authorDenylist: cleanHandles(raw.authorDenylist),

        maxLeads: Math.max(0, raw.maxLeads ?? DEFAULTS.maxLeads),
        sinceId: raw.sinceId?.trim() ?? '',
        webhookUrl: raw.webhookUrl?.trim() ?? '',
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        includeRaw: raw.includeRaw === true,
        perSourceScanCap: clamp(raw.perSourceScanCap ?? DEFAULTS.perSourceScanCap, 1, 100_000),

        maxRetries: Math.max(0, raw.maxRetries ?? DEFAULTS.maxRetries),
        retryBaseDelayMs: Math.max(0, raw.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs),
        retryMaxDelayMs: Math.max(0, raw.retryMaxDelayMs ?? DEFAULTS.retryMaxDelayMs),
    };
}
