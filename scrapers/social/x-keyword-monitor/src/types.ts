/**
 * Core types for the X Keyword Monitor Apify Actor.
 */

/** Discriminator on every dataset row. */
export type FeatureType = 'monitor' | 'unavailable';

/**
 * Run mode:
 * - latest      — one-shot snapshot of the N most recent tweets (no saved state)
 * - incremental — scheduled monitor: only tweets newer than the previous run
 */
export type RunMode = 'latest' | 'incremental';

/** @deprecated Use runMode. Kept for backward-compatible input. */
export type SinceMode = 'new_only' | 'full';

export type UnavailableReason =
    | 'not_found'
    | 'private'
    | 'invalid'
    | 'rate_limited'
    | 'auth_expired';

/** Raw actor input from Apify Console / API. */
export interface ActorInput {
    keywords?: string[];
    queries?: string[];
    mentions?: string[];
    runMode?: RunMode;
    /** @deprecated Use runMode. */
    sinceMode?: SinceMode;
    language?: string;
    minLikes?: number;
    excludeRetweets?: boolean;
    maxNewPerQuery?: number;
    maxItems?: number;
    webhookUrl?: string;
    webhookBatchSize?: number;
    stateKey?: string;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    includeRaw?: boolean;
}

/** Fully-resolved, defaulted internal input. */
export interface NormalizedInput {
    /** Final query strings to watch (raw queries + assembled keyword/mention queries). */
    queries: string[];
    runMode: RunMode;
    /** When true, load/save cross-run watermarks in the named KV store. */
    useState: boolean;
    language: string;
    minLikes: number;
    excludeRetweets: boolean;
    maxNewPerQuery: number;
    maxItems: number;
    webhookUrl: string;
    webhookBatchSize: number;
    stateKey: string;
    maxRetries: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
    includeRaw: boolean;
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
    /** Number of tweets this account has liked ("favorites"). */
    favoritesCount: number | null;
    verified: boolean | null;
    isBlueVerified: boolean | null;
    verifiedType: string | null;
    verifiedSince: string | null;
    isIdentityVerified: boolean | null;
    isProtected: boolean | null;
    /** Professional account type ("Business", "Creator") when set. */
    professionalType: string | null;
    /** Professional category labels (e.g. "Blockchain", "Journalist"). */
    professionalCategories: string[];
    location: string | null;
    website: string | null;
    createdAt: string | null;
    /** Account age in whole days at scrape time (derived). */
    accountAgeDays: number | null;
    profileImageUrl: string | null;
    profileBannerUrl: string | null;
    profileImageShape: string | null;
    pinnedTweetIds: string[];
    withheldInCountries: string[];
    possiblySensitive: boolean | null;
    defaultProfile: boolean | null;
    defaultProfileImage: boolean | null;
}

export interface CanonicalMention {
    username: string | null;
    id: string | null;
    name: string | null;
}

export interface CanonicalUrl {
    url: string | null;
    expandedUrl: string | null;
    displayUrl: string | null;
}

export interface MediaVariant {
    bitrate: number | null;
    contentType: string | null;
    url: string | null;
}

export interface CanonicalMedia {
    type: string | null;
    url: string | null;
    previewUrl: string | null;
    displayUrl: string | null;
    expandedUrl: string | null;
    width: number | null;
    height: number | null;
    aspectRatio: [number, number] | null;
    durationMs: number | null;
    altText: string | null;
    sensitiveMedia: boolean | null;
    /** Playable video/GIF renditions ordered by bitrate (empty for photos). */
    variants: MediaVariant[];
}

export interface CanonicalPollOption {
    label: string | null;
    voteCount: number | null;
    percentage: number | null;
}

export interface CanonicalPoll {
    id: string | null;
    options: CanonicalPollOption[];
    totalVotes: number | null;
    votingStatus: string | null;
    endDatetime: string | null;
    durationMinutes: number | null;
    isFinalized: boolean | null;
}

/** Flattened link-preview card (URL cards, app cards, player cards). */
export interface CanonicalCard {
    name: string | null;
    url: string | null;
    title: string | null;
    description: string | null;
    domain: string | null;
    imageUrl: string | null;
    appName: string | null;
}

export interface CanonicalPlace {
    id: string | null;
    name: string | null;
    fullName: string | null;
    country: string | null;
    countryCode: string | null;
    placeType: string | null;
}

export interface CanonicalCommunity {
    id: string | null;
    name: string | null;
}

export interface TweetRef {
    tweetId: string | null;
    userId: string | null;
    username: string | null;
}

/**
 * Core tweet fields shared by top-level records and embedded quoted/retweeted
 * tweets. `quotedTweet`/`retweetedTweet` recurse into this same shape.
 */
export interface CanonicalTweetCore {
    id: string | null;
    url: string | null;
    text: string | null;
    lang: string | null;
    createdAt: string | null;
    /** Posting client, e.g. "Twitter for iPhone" (useful bot/automation signal). */
    source: string | null;
    type: string | null;
    conversationId: string | null;
    inReplyToTweetId: string | null;
    quotedTweetId: string | null;
    retweetedTweetId: string | null;
    replyTo: TweetRef | null;
    likeCount: number | null;
    replyCount: number | null;
    retweetCount: number | null;
    quoteCount: number | null;
    bookmarkCount: number | null;
    viewCount: number | null;
    /** Sum of like/reply/retweet/quote/bookmark counts (derived). */
    engagementTotal: number | null;
    /** engagementTotal / viewCount, rounded to 4 dp; null when views unknown (derived). */
    engagementRate: number | null;
    hashtags: string[];
    symbols: string[];
    mentions: CanonicalMention[];
    urls: CanonicalUrl[];
    media: CanonicalMedia[];
    poll: CanonicalPoll | null;
    card: CanonicalCard | null;
    place: CanonicalPlace | null;
    community: CanonicalCommunity | null;
    isReply: boolean;
    isRetweet: boolean;
    isQuote: boolean;
    isEdited: boolean;
    possiblySensitive: boolean;
    isPaidPromotion: boolean;
    isPromoted: boolean;
    hasAIGeneratedMedia: boolean;
    hasBirdwatchNotes: boolean;
    isTranslatable: boolean;
    translatedText: string | null;
    /** Derived convenience flags for filtering/views. */
    hasMedia: boolean;
    mediaTypes: string[];
    hasLinks: boolean;
    hasPoll: boolean;
    hasCard: boolean;
    reactionContext: Record<string, unknown> | null;
    author: CanonicalUser | null;
    authorUsername: string | null;
    quotedTweet: CanonicalTweetCore | null;
    retweetedTweet: CanonicalTweetCore | null;
}

export interface CanonicalTweet extends RecordEnvelope, CanonicalTweetCore {
    query: string | null;
    raw?: unknown;
}

export interface UnavailableRecord extends RecordEnvelope {
    featureType: 'unavailable';
    status: 'unavailable';
    reason: UnavailableReason;
    message: string | null;
}

export type DatasetRecord = CanonicalTweet | UnavailableRecord | Record<string, unknown>;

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

/** Result of the free-tier paywall gate, exposed on the run OUTPUT for transparency. */
export type FreeTierMode = 'block' | 'limit';

export interface PaywallInfo {
    /**
     * True when platform pay-status env vars (APIFY_USER_IS_PAYING /
     * APIFY_USER_PRICING_TIER) were present. False = local-dev / non-platform run,
     * which is never gated.
     */
    detected: boolean;
    isPaying: boolean;
    /** Normalized APIFY_USER_PRICING_TIER (e.g. "FREE"), when provided. */
    pricingTier: string | null;
    /** Active gate mode: "none" when ungated or paying. */
    mode: 'none' | FreeTierMode;
    /** True when the run was blocked (free tier + block mode) — no results exported. */
    blocked: boolean;
    /** Free-sample cap on total tweets per run (limit mode only, null otherwise). */
    maxItems: number | null;
    /** Free-sample cap on tweets per query (limit mode only, null otherwise). */
    maxNewPerQuery: number | null;
    /** Human-readable gate outcome / upgrade nudge, when applicable. */
    message: string | null;
}

/** Per-query outcome for the run summary. */
export interface QueryRunResult {
    query: string;
    firstRun: boolean;
    newCount: number;
    previousMaxId: string | null;
    newMaxId: string | null;
    newestCreatedAt: string | null;
    webhookDelivered: number;
    webhookFailed: number;
}

export interface RunSummary {
    runMode: RunMode;
    stateKey: string | null;
    totalNew: number;
    queryResults: QueryRunResult[];
    upstreamRequestCount: number;
    webhookConfigured: boolean;
    errors: string[];
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
    /** Free-tier paywall gate outcome (see utils/paywall.ts). */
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

/** Persistent per-query watermark, stored in a named (cross-run) KV store. */
export interface QueryState {
    /** Highest tweet id seen for this query on a previous run (decimal string). */
    maxId: string | null;
    /** Newest tweet createdAt (ISO) seen for this query. */
    newestCreatedAt: string | null;
    /** ISO timestamp of the run that last updated this entry. */
    updatedAt: string;
    /** New tweets emitted for this query on the last run (diagnostics). */
    lastNewCount: number;
}

export interface MonitorState {
    version: number;
    /** Keyed by the exact query string being watched. */
    queries: Record<string, QueryState>;
}

/** 0 = unlimited for this cap (bounded only by global maxItems). */
export function resolveLimit(value: number | undefined, globalMax: number): number {
    if (value === 0) return globalMax;
    if (value === undefined || value < 0) return globalMax;
    return Math.min(value, globalMax);
}

/** 0 = unlimited for the whole run (bounded by maxItemsCeiling, default 100k). */
export function resolveGlobalMaxItems(maxItems: number, ceiling = 100_000): number {
    if (maxItems === 0) return ceiling;
    return maxItems;
}
