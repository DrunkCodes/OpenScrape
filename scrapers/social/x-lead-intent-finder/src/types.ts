/**
 * Core types for the X Real-Time Lead & Intent Finder Actor.
 */

import type { PaywallInfo } from './utils/paywall.js';

export type MatchMode = 'substring' | 'word' | 'regex';
export type WebhookFormat = 'json' | 'slack';
export type SearchType = 'Latest' | 'Top';

export type DiscoveryMode =
    | 'search'
    | 'hashtag'
    | 'mentions'
    | 'replies'
    | 'quotes'
    | 'list'
    | 'community'
    | 'timeline';

export type LeadType = 'tweet' | 'reply' | 'quote';

export type MatchedIn = 'tweet' | 'bio' | 'tweet+bio';

export type UnavailableReason = 'not_found' | 'private' | 'invalid' | 'rate_limited' | 'auth_expired';

/** Canonical author shape (subset of full profile). */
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
}

export interface CanonicalTweet {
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
    isReply: boolean;
    isRetweet: boolean;
    isQuote: boolean;
    possiblySensitive: boolean | null;
    author: CanonicalUser | null;
    authorUsername: string | null;
    raw?: unknown;
}

/** Compact author profile attached to enriched leads. */
export interface AuthorProfile {
    username: string | null;
    name: string | null;
    followersCount: number | null;
    followingCount: number | null;
    followingRatio: number | null;
    tweetCount: number | null;
    verified: boolean | null;
    isBlueVerified: boolean | null;
    accountAgeDays: number | null;
    createdAt: string | null;
    bio: string | null;
    location: string | null;
}

export interface ScoreBreakdown {
    intent: number;
    topic: number;
    recency: number;
    engagement: number;
    authorInfluence?: number;
}

export interface EngagementCounts {
    likes: number | null;
    retweets: number | null;
    replies: number | null;
    quotes: number | null;
    bookmarks: number | null;
    views: number | null;
}

/** One row per warm lead. */
export interface LeadRecord {
    featureType: 'lead';
    leadType: LeadType;
    discoveryMode: DiscoveryMode;

    tweetId: string;
    tweetUrl: string | null;
    text: string | null;
    lang: string | null;
    createdAt: string | null;

    authorUsername: string | null;
    authorName: string | null;

    engagement: EngagementCounts;

    matchedIntentCategory: string | null;
    matchedIntentCategories: string[];
    matchedIntentPhrases: string[];
    matchedTopicKeywords: string[];
    matchedSnippet: string | null;
    matchedIn: MatchedIn | null;

    relevanceScore: number;
    scoreBreakdown: ScoreBreakdown;

    authorProfile?: AuthorProfile | null;

    sourceQuery: string | null;
    scrapedAt: string;
    raw?: unknown;
}

export interface UnavailableRecord {
    featureType: 'unavailable';
    discoveryMode: DiscoveryMode | null;
    target: string;
    reason: UnavailableReason;
    message: string | null;
    scrapedAt: string;
}

export type DatasetRecord = LeadRecord | UnavailableRecord | Record<string, unknown>;

/** Raw actor input from Apify Console / API. */
export interface ActorInput {
    // What you sell
    topicKeywords?: string[];

    // Where to look — source toggles
    sourceSearch?: boolean;
    sourceHashtags?: boolean;
    sourceMentions?: boolean;
    sourceReplies?: boolean;
    sourceQuotes?: boolean;
    sourceList?: boolean;
    sourceCommunity?: boolean;
    sourceTimeline?: boolean;

    // Where to look — inputs
    searchQueries?: string[];
    hashtags?: string[];
    mentionHandles?: string[];
    targetTweetsOrAccounts?: string[];
    listIds?: string[];
    communityIds?: string[];
    timelineHandles?: string[];

    searchType?: SearchType;
    searchStartDate?: string;
    searchEndDate?: string;
    targetAccountTweetLimit?: number;

    // Intent
    intentPresets?: string[];
    customIntentPhrases?: string[];
    matchMode?: MatchMode;
    caseSensitive?: boolean;
    requireTopicMatch?: boolean;
    ignoreKeywords?: string[];
    matchInBio?: boolean;

    // Quality & filters
    minRelevance?: number;
    enrichAuthor?: boolean;
    minFollowers?: number;
    minAccountAgeDays?: number;
    mustBeVerified?: boolean;
    maxFollowingRatio?: number;
    useAuthorInfluence?: boolean;
    language?: string;
    excludeRetweets?: boolean;
    excludeReplies?: boolean;
    includeSensitive?: boolean;
    minLikes?: number;
    minEngagement?: number;
    authorAllowlist?: string[];
    authorDenylist?: string[];

    // Delivery & limits
    maxLeads?: number;
    sinceId?: string;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    includeRaw?: boolean;
    perSourceScanCap?: number;

    // Retry tuning (advanced)
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
}

export interface NormalizedInput {
    topicKeywords: string[];

    sourceSearch: boolean;
    sourceHashtags: boolean;
    sourceMentions: boolean;
    sourceReplies: boolean;
    sourceQuotes: boolean;
    sourceList: boolean;
    sourceCommunity: boolean;
    sourceTimeline: boolean;

    searchQueries: string[];
    hashtags: string[];
    mentionHandles: string[];
    targetTweetsOrAccounts: string[];
    listIds: string[];
    communityIds: string[];
    timelineHandles: string[];

    searchType: SearchType;
    searchStartDate: string;
    searchEndDate: string;
    targetAccountTweetLimit: number;

    intentPresets: string[];
    customIntentPhrases: string[];
    matchMode: MatchMode;
    caseSensitive: boolean;
    requireTopicMatch: boolean;
    ignoreKeywords: string[];
    matchInBio: boolean;

    minRelevance: number;
    enrichAuthor: boolean;
    minFollowers: number;
    minAccountAgeDays: number;
    mustBeVerified: boolean;
    maxFollowingRatio: number;
    useAuthorInfluence: boolean;
    language: string;
    excludeRetweets: boolean;
    excludeReplies: boolean;
    includeSensitive: boolean;
    minLikes: number;
    minEngagement: number;
    authorAllowlist: string[];
    authorDenylist: string[];

    maxLeads: number;
    sinceId: string;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
    includeRaw: boolean;
    perSourceScanCap: number;

    maxRetries: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /**
     * Persist one dataset row. On pay-per-event runs this also charges the PPE event.
     * Returns false when the user's spend limit is hit after a successful write.
     * May throw SpendingLimitReachedError when budget is exhausted with nothing written.
     */
    pushData: (record: DatasetRecord) => Promise<boolean | void>;
    log: RunLogger;
}

export interface RunSummary {
    sourcesScanned: string[];
    tweetsExamined: number;
    leadsEmitted: number;
    upstreamRequestCount: number;
    errors: string[];
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
    /** Free-tier paywall decision for this run (absent on older runs). */
    paywall?: PaywallInfo;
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

/** 0 = unlimited for this loop (bounded only by the global cap). */
export function resolveLimit(value: number | undefined, globalMax: number): number {
    if (value === 0) return globalMax;
    if (value === undefined || value < 0) return globalMax;
    return Math.min(value, globalMax);
}
