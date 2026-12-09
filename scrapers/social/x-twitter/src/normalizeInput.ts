/**
 * Map Apify Console input to normalized internal input with defaults.
 */

import { DEFAULTS } from './config/constants.js';
import type { ActorInput, NormalizedInput } from './types.js';
import { stripAt, uniqueStrings } from './utils/batching.js';
import { resolveSearchQueries } from './utils/queryBuilder.js';
import {
    extractCommunityIdsFromUrls,
    extractListIdsFromUrls,
    extractSpaceIdsFromUrls,
    extractTweetIdsFromUrls,
} from './utils/urlParser.js';

function arr(value: string[] | undefined): string[] {
    return value ?? [];
}

function usernames(value: string[] | undefined): string[] {
    return uniqueStrings((value ?? []).map(stripAt));
}

function trimStr(value: string | undefined): string {
    return (value ?? '').trim();
}

/**
 * Assemble the sticky proxy into `host:port@user:pass`. A full `userProxy`
 * string wins (advanced escape hatch); otherwise it is built from the separate
 * host/port/username/password fields. Returns '' if nothing usable is provided.
 */
function buildProxy(input: ActorInput): string {
    const full = trimStr(input.userProxy);
    if (full) return full;

    const host = trimStr(input.proxyHost);
    const port = String(input.proxyPort ?? '').trim();
    const user = trimStr(input.proxyUsername);
    const pass = trimStr(input.proxyPassword);

    if (!host && !port && !user && !pass) return '';
    return `${host}:${port}@${user}:${pass}`;
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const searchTerms = usernames(input.searchTerms ?? []);
    const builtQueries = resolveSearchQueries(arr(input.searchQueries), searchTerms, {
        language: input.searchLanguage,
        minLikes: input.searchMinLikes ?? 0,
        excludeRetweets: input.searchExcludeRetweets ?? false,
        maxQueryLength: DEFAULTS.queryMaxLength,
    });

    const tweetIds = uniqueStrings([
        ...arr(input.tweetIds),
        ...extractTweetIdsFromUrls(arr(input.tweetUrls)),
    ]);

    const engagerTweetIds = uniqueStrings([
        ...arr(input.engagerTweetIds),
        ...extractTweetIdsFromUrls(arr(input.engagerTweetUrls)),
    ]);

    const translateTweetIds = uniqueStrings([
        ...arr(input.translateTweetIds),
        ...extractTweetIdsFromUrls(arr(input.translateTweetUrls)),
    ]);

    const listIds = uniqueStrings([...arr(input.listIds), ...extractListIdsFromUrls(arr(input.listUrls))]);

    const communityIds = uniqueStrings([
        ...arr(input.communityIds),
        ...extractCommunityIdsFromUrls(arr(input.communityUrls)),
    ]);

    const spaceIds = uniqueStrings([...arr(input.spaceIds), ...extractSpaceIdsFromUrls(arr(input.spaceUrls))]);

    return {
        maxItems: input.maxItems ?? DEFAULTS.maxItems,
        maxRetries: input.maxRetries ?? DEFAULTS.maxRetries,
        retryBaseDelayMs: input.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs,
        retryMaxDelayMs: input.retryMaxDelayMs ?? DEFAULTS.retryMaxDelayMs,
        includeRaw: input.includeRaw ?? false,
        cacheTtlSeconds: input.cacheTtlSeconds ?? DEFAULTS.cacheTtlSeconds,

        enableSearch: input.enableSearch !== false,
        searchQueries: builtQueries,
        searchTerms,
        searchType: input.searchType ?? 'Latest',
        searchMaxResultsPerQuery: input.searchMaxResultsPerQuery ?? DEFAULTS.searchMaxResultsPerQuery,
        searchMaxPages: input.searchMaxPages ?? DEFAULTS.searchMaxPages,
        searchLanguage: input.searchLanguage?.trim() ?? '',
        searchMinLikes: input.searchMinLikes ?? 0,
        searchExcludeRetweets: input.searchExcludeRetweets ?? false,
        searchStartDate: input.searchStartDate?.trim() ?? '',
        searchEndDate: input.searchEndDate?.trim() ?? '',

        enableUserProfiles: input.enableUserProfiles ?? false,
        profileUsernames: usernames(input.profileUsernames),
        profileUserIds: uniqueStrings(arr(input.profileUserIds)),
        includeAboutAccount: input.includeAboutAccount ?? false,

        enableUserTweets: input.enableUserTweets ?? false,
        timelineUsernames: usernames(input.timelineUsernames),
        timelineUserIds: uniqueStrings(arr(input.timelineUserIds)),
        includeReplies: input.includeReplies ?? false,
        timelineMaxTweets: input.timelineMaxTweets ?? DEFAULTS.timelineMaxTweets,
        timelineMaxPages: input.timelineMaxPages ?? DEFAULTS.timelineMaxPages,

        enableTweetDetails: input.enableTweetDetails ?? false,
        tweetIds,
        tweetUrls: arr(input.tweetUrls),
        includeConversationReplies: input.includeConversationReplies ?? false,
        repliesSort: input.repliesSort ?? 'Relevance',
        repliesMaxPerTweet: input.repliesMaxPerTweet ?? DEFAULTS.repliesMaxPerTweet,
        bulkMetricsOnly: input.bulkMetricsOnly ?? false,

        enableEngagers: input.enableEngagers ?? false,
        engagerTweetIds,
        engagerTweetUrls: arr(input.engagerTweetUrls),
        engagerType: input.engagerType ?? 'both',
        engagersMaxPerTweet: input.engagersMaxPerTweet ?? DEFAULTS.engagersMaxPerTweet,
        engagersMaxPages: input.engagersMaxPages ?? DEFAULTS.engagersMaxPages,

        enableNetwork: input.enableNetwork ?? false,
        networkUsernames: usernames(input.networkUsernames),
        networkUserIds: uniqueStrings(arr(input.networkUserIds)),
        networkType: input.networkType ?? 'followers',
        networkMaxUsers: input.networkMaxUsers ?? DEFAULTS.networkMaxUsers,
        networkMaxPages: input.networkMaxPages ?? DEFAULTS.networkMaxPages,
        networkPageSize: input.networkPageSize ?? DEFAULTS.networkPageSize,
        networkMinFollowers: input.networkMinFollowers ?? 0,

        enableFriendship: input.enableFriendship ?? false,
        friendshipPairs: input.friendshipPairs ?? [],

        enableLists: input.enableLists ?? false,
        listIds,
        listUrls: arr(input.listUrls),
        listScrapeType: input.listScrapeType?.length
            ? input.listScrapeType
            : (['details', 'tweets'] as NormalizedInput['listScrapeType']),
        listMaxTweets: input.listMaxTweets ?? DEFAULTS.listMaxTweets,
        listMaxMembers: input.listMaxMembers ?? DEFAULTS.listMaxMembers,
        listMaxPages: input.listMaxPages ?? DEFAULTS.listMaxPages,

        enableCommunities: input.enableCommunities ?? false,
        communityIds,
        communityUrls: arr(input.communityUrls),
        communitySearchQueries: arr(input.communitySearchQueries),
        communityScrapeType: input.communityScrapeType?.length
            ? input.communityScrapeType
            : (['details', 'tweets'] as NormalizedInput['communityScrapeType']),
        communitySortBy: input.communitySortBy ?? 'Recency',
        communityMaxTweets: input.communityMaxTweets ?? DEFAULTS.communityMaxTweets,
        communityMaxMembers: input.communityMaxMembers ?? DEFAULTS.communityMaxMembers,
        communityMaxPages: input.communityMaxPages ?? DEFAULTS.communityMaxPages,

        enableSpaces: input.enableSpaces ?? false,
        spaceIds,
        spaceUrls: arr(input.spaceUrls),
        includeStreamUrl: input.includeStreamUrl ?? false,

        enableTranslate: input.enableTranslate ?? false,
        translateTweetIds,
        translateTweetUrls: arr(input.translateTweetUrls),
        translateTargetLang: input.translateTargetLang?.trim() || 'en',

        enableScrapeByUrl: input.enableScrapeByUrl ?? false,
        scrapeUrls: arr(input.scrapeUrls),
        scrapeExtractType: input.scrapeExtractType ?? 'auto',
        scrapeIncludeReplies: input.scrapeIncludeReplies ?? false,
        scrapeMaxItems: input.scrapeMaxItems ?? DEFAULTS.scrapeMaxItems,
        scrapeMaxPages: input.scrapeMaxPages ?? DEFAULTS.scrapeMaxPages,

        enableNotifications: input.enableNotifications ?? false,
        enableAnalytics: input.enableAnalytics ?? false,
        enableDmInbox: input.enableDmInbox ?? false,
        authToken: trimStr(input.authToken),
        ct0: trimStr(input.ct0),
        userProxy: buildProxy(input),
        notificationsType: input.notificationsType ?? 'All',
        notificationsMax: input.notificationsMax ?? DEFAULTS.notificationsMax,
        notificationsMaxPages: input.notificationsMaxPages ?? DEFAULTS.notificationsMaxPages,
        analyticsFromTime: input.analyticsFromTime?.trim() ?? '',
        analyticsToTime: input.analyticsToTime?.trim() ?? '',
        analyticsGranularity: input.analyticsGranularity ?? 'Daily',
        analyticsShowVerifiedFollowers: input.analyticsShowVerifiedFollowers ?? true,
        dmScope: input.dmScope ?? 'trusted',
        dmIncludeEncrypted: input.dmIncludeEncrypted ?? false,
        xchatUserId: input.xchatUserId?.trim() ?? '',
        xchatPin: input.xchatPin?.trim() ?? '',
        dmConversationIds: arr(input.dmConversationIds),
        dmMaxMessages: input.dmMaxMessages ?? DEFAULTS.dmMaxMessages,
    };
}
