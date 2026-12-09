/**
 * Core types for the X Real-Time Data Apify Actor.
 * Canonical output shapes follow DETAILED_PLAN.md §D.
 */

import type { PaywallInfo } from './utils/paywall.js';

/** Discriminator on every dataset row. */
export type FeatureType =
    | 'search'
    | 'user_profile'
    | 'user_tweets'
    | 'tweet_details'
    | 'tweet_reply'
    | 'retweeters'
    | 'quotes'
    | 'followers'
    | 'following'
    | 'verified_followers'
    | 'subscriptions'
    | 'friendship'
    | 'list_details'
    | 'list_tweets'
    | 'list_members'
    | 'list_followers'
    | 'community_details'
    | 'community_tweets'
    | 'community_members'
    | 'community_search'
    | 'space'
    | 'translation'
    | 'scrape_by_url'
    | 'notification'
    | 'user_analytics'
    | 'dm_conversation'
    | 'dm_message'
    | 'unavailable';

export type SearchType = 'Latest' | 'Top' | 'People' | 'Photos' | 'Videos';

export type RepliesSort = 'Relevance' | 'Recency' | 'Likes';

export type EngagerType = 'retweeters' | 'quotes' | 'both';

export type NetworkType = 'followers' | 'following' | 'verified_followers' | 'subscriptions';

export type ListScrapeType = 'details' | 'tweets' | 'members' | 'followers';

export type CommunityScrapeType = 'details' | 'tweets' | 'members' | 'search';

export type CommunitySortBy = 'Relevance' | 'Recency';

export type ScrapeExtractType =
    | 'auto'
    | 'tweet'
    | 'profile'
    | 'user_tweets'
    | 'list'
    | 'community'
    | 'space'
    | 'search';

export type NotificationsType = 'All' | 'Verified' | 'Mentions';

export type AnalyticsGranularity = 'Daily' | 'Weekly' | 'Monthly';

export type DmScope = 'trusted' | 'untrusted' | 'both';

export type UnavailableReason = 'not_found' | 'private' | 'invalid' | 'rate_limited' | 'auth_expired';

/** Raw actor input from Apify Console / API. */
export interface ActorInput {
    maxItems?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    includeRaw?: boolean;
    cacheTtlSeconds?: number;

    enableSearch?: boolean;
    searchQueries?: string[];
    searchTerms?: string[];
    searchType?: SearchType;
    searchMaxResultsPerQuery?: number;
    searchMaxPages?: number;
    searchLanguage?: string;
    searchMinLikes?: number;
    searchExcludeRetweets?: boolean;
    searchStartDate?: string;
    searchEndDate?: string;

    enableUserProfiles?: boolean;
    profileUsernames?: string[];
    profileUserIds?: string[];
    includeAboutAccount?: boolean;

    enableUserTweets?: boolean;
    timelineUsernames?: string[];
    timelineUserIds?: string[];
    includeReplies?: boolean;
    timelineMaxTweets?: number;
    timelineMaxPages?: number;

    enableTweetDetails?: boolean;
    tweetIds?: string[];
    tweetUrls?: string[];
    includeConversationReplies?: boolean;
    repliesSort?: RepliesSort;
    repliesMaxPerTweet?: number;
    bulkMetricsOnly?: boolean;

    enableEngagers?: boolean;
    engagerTweetIds?: string[];
    engagerTweetUrls?: string[];
    engagerType?: EngagerType;
    engagersMaxPerTweet?: number;
    engagersMaxPages?: number;

    enableNetwork?: boolean;
    networkUsernames?: string[];
    networkUserIds?: string[];
    networkType?: NetworkType;
    networkMaxUsers?: number;
    networkMaxPages?: number;
    networkPageSize?: number;
    networkMinFollowers?: number;

    enableFriendship?: boolean;
    friendshipPairs?: FriendshipPairInput[];

    enableLists?: boolean;
    listIds?: string[];
    listUrls?: string[];
    listScrapeType?: ListScrapeType[];
    listMaxTweets?: number;
    listMaxMembers?: number;
    listMaxPages?: number;

    enableCommunities?: boolean;
    communityIds?: string[];
    communityUrls?: string[];
    communitySearchQueries?: string[];
    communityScrapeType?: CommunityScrapeType[];
    communitySortBy?: CommunitySortBy;
    communityMaxTweets?: number;
    communityMaxMembers?: number;
    communityMaxPages?: number;

    enableSpaces?: boolean;
    spaceIds?: string[];
    spaceUrls?: string[];
    includeStreamUrl?: boolean;

    enableTranslate?: boolean;
    translateTweetIds?: string[];
    translateTweetUrls?: string[];
    translateTargetLang?: string;

    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];
    scrapeExtractType?: ScrapeExtractType;
    scrapeIncludeReplies?: boolean;
    scrapeMaxItems?: number;
    scrapeMaxPages?: number;

    enableNotifications?: boolean;
    enableAnalytics?: boolean;
    enableDmInbox?: boolean;
    authToken?: string;
    ct0?: string;
    proxyHost?: string;
    proxyPort?: string;
    proxyUsername?: string;
    proxyPassword?: string;
    userProxy?: string;
    notificationsType?: NotificationsType;
    notificationsMax?: number;
    notificationsMaxPages?: number;
    analyticsFromTime?: string;
    analyticsToTime?: string;
    analyticsGranularity?: AnalyticsGranularity;
    analyticsShowVerifiedFollowers?: boolean;
    dmScope?: DmScope;
    dmIncludeEncrypted?: boolean;
    xchatUserId?: string;
    xchatPin?: string;
    dmConversationIds?: string[];
    dmMaxMessages?: number;
}

export interface FriendshipPairInput {
    subject?: string;
    target?: string;
    subjectId?: string;
    targetId?: string;
}

export interface NormalizedInput {
    maxItems: number;
    maxRetries: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
    includeRaw: boolean;
    cacheTtlSeconds: number;

    enableSearch: boolean;
    searchQueries: string[];
    searchTerms: string[];
    searchType: SearchType;
    searchMaxResultsPerQuery: number;
    searchMaxPages: number;
    searchLanguage: string;
    searchMinLikes: number;
    searchExcludeRetweets: boolean;
    searchStartDate: string;
    searchEndDate: string;

    enableUserProfiles: boolean;
    profileUsernames: string[];
    profileUserIds: string[];
    includeAboutAccount: boolean;

    enableUserTweets: boolean;
    timelineUsernames: string[];
    timelineUserIds: string[];
    includeReplies: boolean;
    timelineMaxTweets: number;
    timelineMaxPages: number;

    enableTweetDetails: boolean;
    tweetIds: string[];
    tweetUrls: string[];
    includeConversationReplies: boolean;
    repliesSort: RepliesSort;
    repliesMaxPerTweet: number;
    bulkMetricsOnly: boolean;

    enableEngagers: boolean;
    engagerTweetIds: string[];
    engagerTweetUrls: string[];
    engagerType: EngagerType;
    engagersMaxPerTweet: number;
    engagersMaxPages: number;

    enableNetwork: boolean;
    networkUsernames: string[];
    networkUserIds: string[];
    networkType: NetworkType;
    networkMaxUsers: number;
    networkMaxPages: number;
    networkPageSize: number;
    networkMinFollowers: number;

    enableFriendship: boolean;
    friendshipPairs: FriendshipPairInput[];

    enableLists: boolean;
    listIds: string[];
    listUrls: string[];
    listScrapeType: ListScrapeType[];
    listMaxTweets: number;
    listMaxMembers: number;
    listMaxPages: number;

    enableCommunities: boolean;
    communityIds: string[];
    communityUrls: string[];
    communitySearchQueries: string[];
    communityScrapeType: CommunityScrapeType[];
    communitySortBy: CommunitySortBy;
    communityMaxTweets: number;
    communityMaxMembers: number;
    communityMaxPages: number;

    enableSpaces: boolean;
    spaceIds: string[];
    spaceUrls: string[];
    includeStreamUrl: boolean;

    enableTranslate: boolean;
    translateTweetIds: string[];
    translateTweetUrls: string[];
    translateTargetLang: string;

    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    scrapeExtractType: ScrapeExtractType;
    scrapeIncludeReplies: boolean;
    scrapeMaxItems: number;
    scrapeMaxPages: number;

    enableNotifications: boolean;
    enableAnalytics: boolean;
    enableDmInbox: boolean;
    authToken: string;
    ct0: string;
    userProxy: string;
    notificationsType: NotificationsType;
    notificationsMax: number;
    notificationsMaxPages: number;
    analyticsFromTime: string;
    analyticsToTime: string;
    analyticsGranularity: AnalyticsGranularity;
    analyticsShowVerifiedFollowers: boolean;
    dmScope: DmScope;
    dmIncludeEncrypted: boolean;
    xchatUserId: string;
    xchatPin: string;
    dmConversationIds: string[];
    dmMaxMessages: number;
}

export interface RecordEnvelope {
    featureType: FeatureType;
    scrapedAt: string;
    sourceUrl: string | null;
    inputRef: string | null;
}

export interface CanonicalUser {
    id: string | null;
    username: string | null;
    displayName: string | null;
    bio: string | null;
    url: string | null;
    followersCount: number | null;
    followingCount: number | null;
    tweetCount: number | null;
    listedCount: number | null;
    mediaCount: number | null;
    verified: boolean | null;
    isBlueVerified: boolean | null;
    verifiedType: string | null;
    isProtected: boolean | null;
    location: string | null;
    website: string | null;
    createdAt: string | null;
    profileImageUrl: string | null;
    profileBannerUrl: string | null;
    aboutAccount: Record<string, unknown> | null;
}

export interface CanonicalTweet extends RecordEnvelope {
    id: string | null;
    url: string | null;
    text: string | null;
    lang: string | null;
    createdAt: string | null;
    type: string | null;
    conversationId: string | null;
    inReplyToTweetId: string | null;
    quotedTweetId: string | null;
    likeCount: number | null;
    replyCount: number | null;
    retweetCount: number | null;
    quoteCount: number | null;
    bookmarkCount: number | null;
    viewCount: number | null;
    hashtags: string[];
    mentions: Array<{ username: string | null; id: string | null }>;
    urls: Array<{ url: string | null; expandedUrl: string | null }>;
    media: Array<{
        type: string | null;
        url: string | null;
        previewUrl: string | null;
        width: number | null;
        height: number | null;
        durationMs: number | null;
        altText: string | null;
    }>;
    isReply: boolean;
    isRetweet: boolean;
    isQuote: boolean;
    reactionContext: Record<string, unknown> | null;
    author: CanonicalUser | null;
    authorUsername: string | null;
    query: string | null;
    raw?: unknown;
}

export interface CanonicalUserRecord extends RecordEnvelope, CanonicalUser {
    raw?: unknown;
}

export interface UnavailableRecord extends RecordEnvelope {
    featureType: 'unavailable';
    status: 'unavailable';
    reason: UnavailableReason;
    message: string | null;
}

export type DatasetRecord = CanonicalTweet | CanonicalUserRecord | UnavailableRecord | Record<string, unknown>;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /**
     * Persist one dataset row. On pay-per-event runs this also charges the PPE event.
     * May throw SpendingLimitReachedError when the user's budget is exhausted.
     */
    pushData: (record: DatasetRecord) => Promise<void>;
    log: RunLogger;
}

export interface RunSummary {
    enabledFeatures: string[];
    recordCounts: Record<string, number>;
    upstreamRequestCount: number;
    errors: string[];
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
    /** Free-tier paywall decision for this run (see utils/paywall.ts). */
    paywall: PaywallInfo;
}

export interface PaginationResult<T = unknown> {
    data: T[];
    pagination?: {
        nextCursor?: string | null;
        prevCursor?: string | null;
    };
}

export interface RetryOptions {
    maxRetries: number;
    baseDelayMs: number;
    maxDelayMs: number;
}

/** 0 = unlimited for this feature (bounded only by global maxItems). */
export function resolveLimit(value: number | undefined, globalMax: number): number {
    if (value === 0) return globalMax;
    if (value === undefined || value < 0) return globalMax;
    return Math.min(value, globalMax);
}
