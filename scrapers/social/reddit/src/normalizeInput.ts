import type { ActorInput, NormalizedInput } from './types.js';
import { normalizeKeywords, normalizeSubreddits, normalizeUsernames } from './utils/fields.js';

export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        ...raw,
        enableSubredditPosts: raw.enableSubredditPosts !== false,
        subreddits: normalizeSubreddits(raw.subreddits ?? ['technology']),
        postSort: raw.postSort ?? 'hot',
        postTime: raw.postTime ?? 'day',
        postsPerSubreddit: clamp(raw.postsPerSubreddit ?? raw.maxItems ?? 25, 1, 1000),
        includeNsfw: raw.includeNsfw !== false,
        includeRaw: raw.includeRaw === true,
        postUrls: raw.postUrls ?? [],
        commentSort: raw.commentSort ?? 'confidence',
        maxCommentsPerPost: clamp(raw.maxCommentsPerPost ?? 100, 1, 5000),
        maxCommentDepth: clamp(raw.maxCommentDepth ?? 10, 1, 50),
        expandMoreComments: raw.expandMoreComments !== false,
        commentTreeFormat: raw.commentTreeFormat ?? 'flat',
        searchQueries: normalizeKeywords(raw.searchQueries),
        searchSubreddits: normalizeSubreddits(raw.searchSubreddits),
        searchSort: raw.searchSort ?? 'relevance',
        searchTime: raw.searchTime ?? 'all',
        searchType: raw.searchType ?? 'link',
        resultsPerQuery: clamp(raw.resultsPerQuery ?? raw.maxItems ?? 25, 1, 1000),
        usernames: normalizeUsernames(raw.usernames),
        userContent: raw.userContent ?? 'all',
        userSort: raw.userSort ?? 'new',
        itemsPerUser: clamp(raw.itemsPerUser ?? raw.maxItems ?? 25, 1, 1000),
        infoSubreddits: normalizeSubreddits(raw.infoSubreddits),
        includeRules: raw.includeRules !== false,
        includeModerators: raw.includeModerators === true,
        trendingSource: raw.trendingSource ?? 'popular',
        trendingSort: raw.trendingSort ?? 'hot',
        trendingLimit: clamp(raw.trendingLimit ?? raw.maxItems ?? 50, 1, 1000),
        scrapeUrls: raw.scrapeUrls ?? [],
        scrapeMaxItems: clamp(raw.scrapeMaxItems ?? raw.maxItems ?? 50, 1, 1000),
        monitorSubreddits: normalizeSubreddits(raw.monitorSubreddits),
        monitorKeywords: normalizeKeywords(raw.monitorKeywords),
        monitorStream: raw.monitorStream ?? 'comments',
        monitorLookback: clamp(raw.monitorLookback ?? 200, 1, 1000),
        sinceId: raw.sinceId ?? '',
        maxItems: clamp(raw.maxItems ?? 50, 1, 1000),
    };
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}
