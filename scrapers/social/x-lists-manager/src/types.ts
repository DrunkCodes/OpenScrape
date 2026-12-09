/**
 * Core types for the X Lists Manager Apify Actor.
 *
 * One Actor, two operating modes distinguished by an operation discriminator
 * on every dataset row (`featureType`):
 *  - READ  → list_details | list_tweets | list_members | list_followers
 *  - MANAGE → list_action  (with an `operation` sub-discriminator)
 *  - unavailable → a target that could not be read/managed (never crashes the run)
 */

import type { PaywallStatus } from './utils/paywall.js';

/** Discriminator on every dataset row. */
export type FeatureType =
    | 'list_details'
    | 'list_tweets'
    | 'list_members'
    | 'list_followers'
    | 'list_action'
    | 'unavailable';

/** Which parts of a list to collect in READ mode. */
export type ListScrapeType = 'details' | 'tweets' | 'members' | 'followers';

/** The write performed in MANAGE mode (sub-discriminator on list_action rows). */
export type ManageOperation =
    | 'create'
    | 'add_member'
    | 'remove_member'
    | 'update'
    | 'delete';

/** Outcome of a single MANAGE action. */
export type ActionStatus = 'success' | 'skipped' | 'failed' | 'ambiguous';

export type UnavailableReason =
    | 'not_found'
    | 'private'
    | 'invalid'
    | 'rate_limited'
    | 'auth_expired'
    | 'proxy';

// --- MANAGE input item shapes ----------------------------------------------

export interface CreateListItem {
    name?: string;
    description?: string;
    isPrivate?: boolean;
}

export interface ListMemberItem {
    listId?: string;
    userId?: string;
    username?: string;
}

export interface UpdateListItem {
    listId?: string;
    name?: string;
    description?: string;
    isPrivate?: boolean;
}

// --- Raw actor input --------------------------------------------------------

/** Raw actor input from Apify Console / API. */
export interface ActorInput {
    // Global / limits
    maxItems?: number;
    maxUpstreamRequests?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    includeRaw?: boolean;

    // READ — target lists (IDs and/or x.com/i/lists/... URLs in one field)
    listTargets?: string[];
    listIds?: string[];
    listUrls?: string[];
    listScrapeType?: ListScrapeType[];
    maxTweetsPerList?: number;
    maxMembersPerList?: number;
    maxFollowersPerList?: number;
    maxPagesPerList?: number;

    // READ — tweet filters (applied client-side to list_tweets)
    filterLanguage?: string;
    minLikes?: number;
    minRetweets?: number;
    minReplies?: number;
    excludeRetweets?: boolean;
    excludeReplies?: boolean;
    onlyVerifiedAuthors?: boolean;
    fromDate?: string;
    toDate?: string;
    mustContainText?: string;
    mustNotContainText?: string;
    hasMedia?: boolean;
    hasLinks?: boolean;

    // MANAGE — master gate + account/session
    enableManage?: boolean;
    authToken?: string;
    ct0?: string;
    proxyHost?: string;
    proxyPort?: string | number;
    proxyUsername?: string;
    proxyPassword?: string;
    userProxy?: string;

    // MANAGE — simple single-item form fields (merged with the bulk arrays)
    createListName?: string;
    createListDescription?: string;
    createListPrivate?: boolean;
    addMembersListId?: string;
    addMemberHandles?: string[];
    removeMembersListId?: string;
    removeMemberHandles?: string[];

    // MANAGE — advanced bulk arrays
    createLists?: CreateListItem[];
    addListMembers?: ListMemberItem[];
    removeListMembers?: ListMemberItem[];
    updateLists?: UpdateListItem[];
    deleteListIds?: string[];

    // MANAGE — write safety
    maxActions?: number;
    delayBetweenActionsMs?: number;
    stopOnAuthOrProxyError?: boolean;
}

/** Normalized internal input with defaults applied. */
export interface NormalizedInput {
    maxItems: number;
    maxUpstreamRequests: number;
    maxRetries: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
    includeRaw: boolean;

    // READ
    listIds: string[];
    listScrapeType: ListScrapeType[];
    maxTweetsPerList: number;
    maxMembersPerList: number;
    maxFollowersPerList: number;
    maxPagesPerList: number;
    filters: TweetFilters;

    // MANAGE
    enableManage: boolean;
    authToken: string;
    ct0: string;
    userProxy: string;
    createLists: CreateListItem[];
    addListMembers: ListMemberItem[];
    removeListMembers: ListMemberItem[];
    updateLists: UpdateListItem[];
    deleteListIds: string[];
    maxActions: number;
    delayBetweenActionsMs: number;
    stopOnAuthOrProxyError: boolean;
}

/** Client-side filters applied to list tweets after normalization. */
export interface TweetFilters {
    language: string;
    minLikes: number;
    minRetweets: number;
    minReplies: number;
    excludeRetweets: boolean;
    excludeReplies: boolean;
    onlyVerifiedAuthors: boolean;
    fromDate: string;
    toDate: string;
    mustContainText: string;
    mustNotContainText: string;
    hasMedia: boolean;
    hasLinks: boolean;
}

// --- Canonical output shapes (LLM/MCP-friendly) ----------------------------

export interface RecordEnvelope {
    featureType: FeatureType;
    scrapedAt: string;
    sourceUrl: string | null;
    inputRef: string | null;
    listId: string | null;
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
}

/** A lightweight summary of a referenced tweet (the retweeted or quoted original). */
export interface TweetRef {
    id: string | null;
    url: string | null;
    text: string | null;
    authorUsername: string | null;
    authorName: string | null;
    likeCount: number | null;
    retweetCount: number | null;
    replyCount: number | null;
    quoteCount: number | null;
    viewCount: number | null;
    createdAt: string | null;
}

/** A link-preview card attached to a tweet. */
export interface TweetCard {
    title: string | null;
    description: string | null;
    domain: string | null;
    url: string | null;
    thumbnailUrl: string | null;
}

export interface CanonicalTweet {
    id: string | null;
    url: string | null;
    text: string | null;
    lang: string | null;
    createdAt: string | null;
    type: string | null;
    /** Posting client, e.g. "Twitter Web App", "Sprinklr Publishing". */
    source: string | null;
    conversationId: string | null;
    inReplyToTweetId: string | null;
    inReplyToUsername: string | null;
    quotedTweetId: string | null;
    retweetedTweetId: string | null;
    likeCount: number | null;
    replyCount: number | null;
    retweetCount: number | null;
    quoteCount: number | null;
    bookmarkCount: number | null;
    viewCount: number | null;
    hashtags: string[];
    cashtags: string[];
    mentions: Array<{ username: string | null; id: string | null; name: string | null }>;
    urls: Array<{ url: string | null; expandedUrl: string | null; displayUrl: string | null }>;
    media: Array<{
        type: string | null;
        url: string | null;
        previewUrl: string | null;
        width: number | null;
        height: number | null;
        durationMs: number | null;
        altText: string | null;
    }>;
    possiblySensitive: boolean | null;
    isEdited: boolean | null;
    hasAiGeneratedMedia: boolean | null;
    isPromoted: boolean | null;
    card: TweetCard | null;
    isReply: boolean;
    isRetweet: boolean;
    isQuote: boolean;
    /** Full-ish summary of the original tweet when this row is a retweet. */
    retweetedTweet: TweetRef | null;
    /** Full-ish summary of the quoted tweet when this row quotes another. */
    quotedTweet: TweetRef | null;
    author: CanonicalUser | null;
    authorUsername: string | null;
}

export interface CanonicalList {
    id: string | null;
    name: string | null;
    description: string | null;
    memberCount: number | null;
    followerCount: number | null;
    mode: string | null;
    isPrivate: boolean | null;
    owner: CanonicalUser | null;
    ownerUsername: string | null;
    createdAt: string | null;
}

/** A MANAGE result: one flat row per attempted action. */
export interface ActionResult extends RecordEnvelope {
    featureType: 'list_action';
    operation: ManageOperation;
    status: ActionStatus;
    /** Upstream action label from the response (e.g. "create_list", "list_membership"). */
    apiAction: string | null;
    /** Primary id created or affected: new list id, affected user id, etc. */
    resultId: string | null;
    /** Canonical x.com URL of the affected/created list. */
    resultUrl: string | null;
    /** Secret-free description of the request that was sent for this action. */
    plannedRequest: Record<string, unknown> | null;
    message: string | null;
    raw?: unknown;
}

export interface UnavailableRecord extends RecordEnvelope {
    featureType: 'unavailable';
    status: 'unavailable';
    reason: UnavailableReason;
    message: string | null;
}

export type DatasetRecord =
    | ActionResult
    | UnavailableRecord
    | (RecordEnvelope & Record<string, unknown>)
    | Record<string, unknown>;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<void>;
    log: RunLogger;
    input: NormalizedInput;
}

export interface RunSummary {
    mode: string[];
    listCount: number;
    recordCounts: Record<string, number>;
    operationCounts: Record<string, number>;
    statusCounts: Record<string, number>;
    recordsPushed: number;
    /** True when PPE max spend for this run blocked further charges. */
    spendingLimitReached?: boolean;
    /** Free-plan gate decision for this run (see utils/paywall.ts). */
    paywall?: PaywallStatus;
    /** True when the free-tier sample caps (limit mode) stopped collection. */
    freeTierCapped?: boolean;
    upstreamRequestCount: number;
    stoppedEarly: boolean;
    errors: string[];
}

export interface RetryOptions {
    maxRetries: number;
    baseDelayMs: number;
    maxDelayMs: number;
}

export interface PaginationResult<T = unknown> {
    data: T[];
    pagination?: {
        nextCursor?: string | null;
        prevCursor?: string | null;
    };
}

/** 0 = unlimited for this cap (bounded only by the remaining global budget). */
export function resolveLimit(value: number | undefined, remaining: number): number {
    if (value === undefined || value <= 0) return remaining;
    return Math.min(value, remaining);
}
