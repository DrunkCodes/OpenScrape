/**
 * TikTok Real-Time Data — product types (LinkedIn-style feature packaging).
 *
 * Primary featureTypes: video | account | hashtag | sound | suggestion | comment
 * Legacy aliases still accepted on input; outputs use the unified names.
 */

export type WebhookFormat = 'json' | 'slack';

/** Buyer-facing row types */
export type FeatureType =
    | 'video'
    | 'account'
    | 'hashtag'
    | 'sound'
    | 'suggestion'
    | 'comment'
    // legacy (still accepted if present in old code paths during transition)
    | 'search_suggestion'
    | 'search_video'
    | 'discover_hashtag'
    | 'discover_sound'
    | 'video_details'
    | 'related_video'
    | 'user_profile'
    | 'user_video';

export type VideoMode = 'keyword' | 'url' | 'related' | 'user' | 'all';
export type AccountMode = 'url' | 'keyword';
/** discover = cards only; hashtag = specific tags (+ optional videos); all = both */
export type TrendsMode = 'discover' | 'hashtag' | 'all';
export type VideoSource = 'keyword' | 'url' | 'related' | 'user' | 'hashtag' | 'scrape';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    region?: string;

    // ── Videos (Maps-style split toggles) ──────────────────────────
    /** Keyword / topic video search (default ON) */
    enableVideoKeyword?: boolean;
    /** Specific video URLs / IDs */
    enableVideoUrl?: boolean;
    /** Related videos from seed URLs */
    enableVideoRelated?: boolean;
    /** Recent videos from creator usernames */
    enableVideoUser?: boolean;
    /** @deprecated Prefer enableVideoKeyword/Url/Related/User */
    enableVideos?: boolean;
    /** @deprecated Prefer split enable* toggles */
    videoMode?: VideoMode;
    videoKeywords?: string[];
    videoMaxResults?: number;
    videoUrls?: string[];
    videoIds?: string[];
    relatedVideoUrls?: string[];
    relatedVideoIds?: string[];
    relatedMaxResults?: number;
    videoUsernames?: string[];
    videoUserMaxResults?: number;
    /** Per-path enrichment (preferred) */
    videoKeywordFetchEngagement?: boolean;
    videoKeywordFetchAccountDetails?: boolean;
    videoKeywordMinPlays?: number;
    videoKeywordPublishedWithin?: 'any' | '7d' | '30d' | '90d';
    videoUrlFetchEngagement?: boolean;
    videoUrlFetchAccountDetails?: boolean;
    videoRelatedFetchEngagement?: boolean;
    videoRelatedFetchAccountDetails?: boolean;
    videoUserFetchEngagement?: boolean;
    videoUserFetchAccountDetails?: boolean;
    videoUserMinPlays?: number;
    videoUserPublishedWithin?: 'any' | '7d' | '30d' | '90d';
    /** @deprecated Prefer path-specific *FetchEngagement fields */
    videoFetchEngagement?: boolean;
    /** @deprecated Prefer path-specific *FetchAccountDetails fields */
    videoFetchAccountDetails?: boolean;
    videoIncludeComments?: boolean;
    videoCommentsMax?: number;
    /** @deprecated Prefer videoKeywordMinPlays / videoUserMinPlays */
    videoMinPlays?: number;
    /** @deprecated Prefer path-specific publishedWithin */
    videoPublishedWithin?: 'any' | '7d' | '30d' | '90d';
    tryClassicSearchApi?: boolean;

    // ── Creators / Accounts ────────────────────────────────────────
    enableAccounts?: boolean;
    accountMode?: AccountMode;
    accountUsernames?: string[];
    accountUrls?: string[];
    accountKeywords?: string[];
    /** Max creators to keep per keyword (keyword mode). */
    accountsPerKeyword?: number;
    accountFetchRecentVideos?: boolean;
    accountRecentVideosMax?: number;

    // Per-section toggles
    urlEnable?: boolean;
    kwEnable?: boolean;

    // Per-section enrichment (username/URL section)
    urlIncludeRecentVideos?: boolean;
    urlRecentVideosMax?: number;
    urlVideoEngagement?: boolean;
    urlVideoAccountDetails?: boolean;
    urlVideoMinPlays?: number;
    urlVideoPublishedWithin?: 'any' | '7d' | '30d' | '90d';

    // Per-section enrichment (keyword/discovery section)
    kwIncludeRecentVideos?: boolean;
    kwRecentVideosMax?: number;
    kwVideoEngagement?: boolean;
    kwVideoAccountDetails?: boolean;
    kwVideoMinPlays?: number;
    kwVideoPublishedWithin?: 'any' | '7d' | '30d' | '90d';

    // ── Trends (hashtags & sounds) ─────────────────────────────────
    enableTrends?: boolean;
    trendsMode?: TrendsMode;
    hashtags?: string[];
    hashtagMaxVideos?: number;
    hashtagFetchVideos?: boolean;
    discoverMaxHashtags?: number;
    discoverMaxSounds?: number;
    /** Hydrate discover hashtags via challenge/detail (views/videoCount). Default true. */
    discoverHydrateDetails?: boolean;

    // ── Suggestions (demand language) ──────────────────────────────
    enableSuggestions?: boolean;
    suggestionKeywords?: string[];
    suggestionsMaxResults?: number;

    // ── Comments ───────────────────────────────────────────────────
    enableComments?: boolean;
    /** Search videos by keyword, then load comments on top results */
    commentKeywords?: string[];
    /** Max videos per comment keyword */
    commentSearchMaxVideos?: number;
    commentVideoUrls?: string[];
    commentVideoIds?: string[];
    commentsMaxResults?: number;
    /** Keep comments with at least this many likes (0 = off) */
    commentMinDiggs?: number;
    /** Pull comments for videos collected earlier in this run (Videos / hashtag / scrape). */
    commentsFromSearchResults?: boolean;
    /** Cap how many run-collected videos get comments (when commentsFromSearchResults). */
    commentsFromSearchMaxVideos?: number;

    // ── Scrape by URL ──────────────────────────────────────────────
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // ── Session / proxy ────────────────────────────────────────────
    allowBrowserTokenHarvest?: boolean;

    // ── Global ─────────────────────────────────────────────────────
    maxItems?: number;
    proxyConfiguration?: ProxyConfigurationInput;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    includeRaw?: boolean;

    // ── Legacy aliases (normalized away) ───────────────────────────
    enableSearchSuggestions?: boolean;
    enableVideoSearch?: boolean;
    enableDiscover?: boolean;
    enableVideoDetails?: boolean;
    enableRelatedVideos?: boolean;
    enableUserProfile?: boolean;
    enableUserVideos?: boolean;
    enableHashtag?: boolean;
    searchKeywords?: string[];
    searchKeyword?: string;
    searchMaxResults?: number;
    searchFetchEngagement?: boolean;
    searchFetchAccountDetails?: boolean;
    usernames?: string[];
    userMaxVideos?: number;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunActorResult {
    spendingLimitReached: boolean;
    totalPushed: number;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: {
        info: (msg: string) => void;
        warning: (msg: string) => void;
        error: (msg: string) => void;
    };
    tokenSession?: import('./utils/tokenSession.js').TokenSessionManager;
}

export interface BaseRecord {
    featureType: FeatureType;
    region: string;
    scrapedAt: string;
    url: string;
}

export interface SuggestionRecord extends BaseRecord {
    featureType: 'suggestion' | 'search_suggestion';
    content: string;
    groupId: string | null;
    query: string | null;
    isHashtag: boolean;
    position: number;
    rawData?: Record<string, unknown>;
}

/** @deprecated use SuggestionRecord */
export type SearchSuggestionRecord = SuggestionRecord;

export interface AccountDetailsFields {
    accountUserId?: string | null;
    accountUniqueId?: string | null;
    accountNickname?: string | null;
    accountSignature?: string | null;
    accountVerified?: boolean | null;
    accountFollowerCount?: number | null;
    accountFollowingCount?: number | null;
    accountHeartCount?: number | null;
    accountVideoCount?: number | null;
    accountAvatarUrl?: string | null;
    accountProfileUrl?: string | null;
    accountRegion?: string | null;
}

export interface VideoFields {
    videoId: string;
    description: string | null;
    author: string | null;
    authorId: string | null;
    authorNickname: string | null;
    playCount: number;
    diggCount: number;
    commentCount: number;
    shareCount: number;
    collectCount: number;
    createTime: string | null;
    createTimeUnix: number | null;
    durationSec: number | null;
    musicId: string | null;
    musicTitle: string | null;
    musicAuthor: string | null;
    hashtags: string[];
    coverUrl: string | null;
    downloadUrl: string | null;
    searchQuery: string | null;
    isAd: boolean | null;
    position: number;
    engagementFetched?: boolean;
    accountDetailsFetched?: boolean;
    rawData?: Record<string, unknown>;
}

/** Unified video row (keyword, url, related, user grid, hashtag) */
export interface VideoRecord extends BaseRecord, VideoFields, AccountDetailsFields {
    featureType: 'video' | 'search_video' | 'video_details' | 'related_video' | 'user_video';
    videoSource: VideoSource;
    searchStrategy?: string | null;
    relatedToVideoId?: string | null;
    profileUsername?: string | null;
}

/** @deprecated */
export type SearchVideoRecord = VideoRecord;
/** @deprecated */
export type VideoDetailsRecord = VideoRecord;
/** @deprecated */
export type RelatedVideoRecord = VideoRecord;
/** @deprecated */
export type UserVideoRecord = VideoRecord;

export interface HashtagRecord extends BaseRecord {
    featureType: 'hashtag' | 'discover_hashtag';
    hashtagId: string | null;
    name: string;
    views: number | null;
    videoCount: number | null;
    description: string | null;
    coverUrl: string | null;
    position?: number;
    rawData?: Record<string, unknown>;
}

export interface SoundRecord extends BaseRecord {
    featureType: 'sound' | 'discover_sound';
    musicId: string;
    title: string;
    author: string | null;
    videoCount: number;
    coverUrl: string | null;
    position: number;
    rawData?: Record<string, unknown>;
}

/** @deprecated */
export type DiscoverHashtagRecord = HashtagRecord;
/** @deprecated */
export type DiscoverSoundRecord = SoundRecord;

export interface AccountRecord extends BaseRecord {
    featureType: 'account' | 'user_profile';
    userId: string;
    uniqueId: string;
    nickname: string | null;
    signature: string | null;
    verified: boolean;
    followerCount: number;
    followingCount: number;
    heartCount: number;
    videoCount: number;
    diggCount?: number;
    friendCount?: number;
    avatarUrl: string | null;
    profileRegion: string | null;
    secUid?: string | null;
    bioLink?: string | null;
    privateAccount?: boolean | null;
    isCommerce?: boolean | null;
    language?: string | null;
    createTime?: string | null;
    /** Recent videos embedded in the creator row (when accountFetchRecentVideos is on). */
    recentVideos?: VideoFields[];
    /** How this account was discovered */
    discoveryQuery?: string | null;
    rawData?: Record<string, unknown>;
}

/** @deprecated */
export type UserProfileRecord = AccountRecord;

export interface CommentRecord extends BaseRecord {
    featureType: 'comment';
    commentId: string;
    text: string;
    createTime: string | null;
    diggCount: number;
    replyCount: number;
    author: string | null;
    authorId: string | null;
    videoId: string;
    position: number;
    rawData?: Record<string, unknown>;
}

export type DatasetRecord =
    | SuggestionRecord
    | VideoRecord
    | HashtagRecord
    | SoundRecord
    | AccountRecord
    | CommentRecord;
