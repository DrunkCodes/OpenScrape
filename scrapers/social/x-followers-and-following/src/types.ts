/**
 * Core types for the X Followers & Following Scraper.
 */

/** The four social-graph relationships this Actor can export. */
export type RelationshipType = 'followers' | 'following' | 'verified_followers' | 'subscriptions';

/** Discriminator on every dataset row. */
export type FeatureType = RelationshipType | 'unavailable';

export type UnavailableReason = 'not_found' | 'private' | 'invalid' | 'rate_limited' | 'auth_expired';

/** Raw actor input from the Apify Console / API. */
export interface ActorInput {
    usernames?: string[];
    userIds?: string[];
    relationships?: RelationshipType[];
    maxUsersPerAccount?: number;
    minFollowers?: number;
    maxItems?: number;
    pageSize?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    includeRaw?: boolean;
}

/** Normalized, defaulted internal input. */
export interface NormalizedInput {
    usernames: string[];
    userIds: string[];
    relationships: RelationshipType[];
    maxUsersPerAccount: number;
    minFollowers: number;
    maxItems: number;
    pageSize: number;
    maxRetries: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
    includeRaw: boolean;
}

/** Canonical, flat user shape emitted for every row. */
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

/** A user row tagged with which graph it came from and whose graph it is. */
export interface UserRecord extends CanonicalUser {
    featureType: RelationshipType;
    relationshipType: RelationshipType;
    scrapedAt: string;
    sourceUrl: string | null;
    inputRef: string;
    sourceUserId: string;
    sourceUsername: string | null;
    raw?: unknown;
}

export interface UnavailableRecord {
    featureType: 'unavailable';
    scrapedAt: string;
    sourceUrl: null;
    inputRef: string;
    status: 'unavailable';
    reason: UnavailableReason;
    message: string | null;
    relationshipType: RelationshipType | null;
    sourceUsername: string | null;
    sourceUserId: string | null;
}

export type DatasetRecord = UserRecord | UnavailableRecord | Record<string, unknown>;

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
    relationships: RelationshipType[];
    accountsRequested: number;
    accountsResolved: number;
    recordCounts: Record<string, number>;
    unavailableCount: number;
    upstreamRequestCount: number;
    errors: string[];
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
    /** Free-tier gating applied to this run (absent on local dev). */
    paywall?: RunSummaryPaywall;
}

/** Transparency record for the free-tier gate. */
export interface RunSummaryPaywall {
    /** Whether the platform pay-status env vars were detected. */
    detected: boolean;
    /** Whether the user is on a paid Apify plan. */
    isPaying: boolean;
    /** The user's pricing tier, when known. */
    pricingTier: string | null;
    /** Free results were capped below the user's request. */
    limited: boolean;
    /** The run was blocked (no results) because the user is not paying. */
    blocked: boolean;
    /** The global cap enforced for this free run, when capped. */
    freeTierMaxItems: number | null;
    /** The per-account cap enforced for this free run, when capped. */
    freeTierMaxUsersPerAccount: number | null;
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

/** 0 (or unset) = unlimited for this scope (bounded only by the global cap). */
export function resolveLimit(value: number | undefined, globalMax: number): number {
    if (value === undefined || value <= 0) return globalMax;
    return Math.min(value, globalMax);
}
