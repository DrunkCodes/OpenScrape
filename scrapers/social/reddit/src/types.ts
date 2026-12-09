export type FeatureType =
    | 'subreddit_posts'
    | 'post_comments'
    | 'comment'
    | 'search'
    | 'user_profile'
    | 'subreddit_info'
    | 'trending'
    | 'scrape_by_url'
    | 'comment_monitor';

export type PostSort = 'hot' | 'new' | 'top' | 'rising' | 'controversial';
export type TimeFilter = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
export type CommentSort = 'confidence' | 'top' | 'new' | 'controversial' | 'old' | 'qa' | 'best';
export type SearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';
export type SearchType = 'link' | 'sr' | 'user';
export type CommentTreeFormat = 'flat' | 'nested';
export type UserContentMode = 'about' | 'posts' | 'comments' | 'all';
export type TrendingSource = 'popular' | 'all' | 'trending_subreddits';
export type MonitorStream = 'comments' | 'posts' | 'both';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    enableSubredditPosts?: boolean;
    subreddits?: string[];
    postSort?: PostSort;
    postTime?: TimeFilter;
    postsPerSubreddit?: number;

    enablePostComments?: boolean;
    postUrls?: string[];
    commentSort?: CommentSort;
    maxCommentsPerPost?: number;
    maxCommentDepth?: number;
    expandMoreComments?: boolean;
    commentTreeFormat?: CommentTreeFormat;

    enableSearch?: boolean;
    searchQueries?: string[];
    searchSubreddits?: string[];
    searchSort?: SearchSort;
    searchTime?: TimeFilter;
    searchType?: SearchType;
    resultsPerQuery?: number;

    enableUserProfile?: boolean;
    usernames?: string[];
    userContent?: UserContentMode;
    userSort?: PostSort;
    itemsPerUser?: number;

    enableSubredditInfo?: boolean;
    infoSubreddits?: string[];
    includeRules?: boolean;
    includeModerators?: boolean;

    enableTrending?: boolean;
    trendingSource?: TrendingSource;
    trendingSort?: PostSort;
    trendingLimit?: number;

    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];
    scrapeMaxItems?: number;

    enableCommentMonitor?: boolean;
    monitorSubreddits?: string[];
    monitorKeywords?: string[];
    monitorStream?: MonitorStream;
    monitorLookback?: number;
    sinceId?: string;

    maxItems?: number;
    includeNsfw?: boolean;
    includeRaw?: boolean;

    redditClientId?: string;
    redditClientSecret?: string;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    /**
     * Persist one dataset row. On pay-per-event runs this also charges the PPE event.
     * Returns false when the user's spend limit is hit after a successful write.
     * May throw SpendingLimitReachedError when budget is exhausted with nothing written.
     */
    pushData: (record: DatasetRecord) => Promise<boolean | void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface RunSummary {
    enabledFeatures: string[];
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
}

export interface AwardRecord {
    name: string;
    count: number;
    iconUrl: string | null;
}

export interface MediaRecord {
    type: string | null;
    videoUrl: string | null;
    duration: number | null;
    width: number | null;
    height: number | null;
}

export interface PreviewImageRecord {
    url: string;
    width: number | null;
    height: number | null;
}

export interface PollRecord {
    options: string[];
    totalVotes: number | null;
    votingEndUtc: number | null;
}

export interface RuleRecord {
    shortName: string;
    description: string;
    kind: string | null;
}

export interface ModeratorRecord {
    name: string;
    permissions: string | null;
}

export interface PostRecord {
    featureType: FeatureType;
    id: string;
    fullname: string;
    title: string | null;
    selftext: string | null;
    selftextHtml: string | null;
    url: string | null;
    permalink: string | null;
    subreddit: string | null;
    subredditId: string | null;
    subredditSubscribers: number | null;
    author: string | null;
    authorFullname: string | null;
    authorFlairText: string | null;
    authorPremium: boolean | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    edited: boolean | number | null;
    score: number | null;
    upvoteRatio: number | null;
    ups: number | null;
    numComments: number | null;
    numCrossposts: number | null;
    nsfw: boolean | null;
    spoiler: boolean | null;
    locked: boolean | null;
    stickied: boolean | null;
    pinned: boolean | null;
    archived: boolean | null;
    distinguished: string | null;
    isOriginalContent: boolean | null;
    isSelf: boolean | null;
    isVideo: boolean | null;
    postHint: string | null;
    domain: string | null;
    linkFlairText: string | null;
    thumbnail: string | null;
    media: MediaRecord | null;
    previewImages: PreviewImageRecord[];
    gallery: string[];
    pollData: PollRecord | null;
    totalAwardsReceived: number | null;
    awards: AwardRecord[];
    crosspostParentId: string | null;
    removedByCategory: string | null;
    contestMode: boolean | null;
    suggestedSort: string | null;
    position?: number | null;
    searchQuery?: string | null;
    matchedKeyword?: string | null;
    sourceUrl?: string | null;
    detectedType?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface CommentRecord {
    featureType: FeatureType;
    id: string;
    fullname: string;
    postId: string | null;
    parentId: string | null;
    subreddit: string | null;
    body: string | null;
    bodyHtml: string | null;
    author: string | null;
    authorFullname: string | null;
    score: number | null;
    ups: number | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    edited: boolean | number | null;
    depth: number | null;
    isSubmitter: boolean | null;
    distinguished: string | null;
    stickied: boolean | null;
    scoreHidden: boolean | null;
    controversiality: number | null;
    permalink: string | null;
    totalAwardsReceived: number | null;
    awards: AwardRecord[];
    replies?: CommentRecord[];
    matchedKeyword?: string | null;
    sourceUrl?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface UserRecord {
    featureType: FeatureType;
    id: string;
    name: string;
    fullname: string;
    createdUtc: number | null;
    createdAtISO: string | null;
    accountAgeDays: number | null;
    linkKarma: number | null;
    commentKarma: number | null;
    totalKarma: number | null;
    awarderKarma: number | null;
    awardeeKarma: number | null;
    isGold: boolean | null;
    isMod: boolean | null;
    isEmployee: boolean | null;
    verified: boolean | null;
    hasVerifiedEmail: boolean | null;
    iconImg: string | null;
    snoovatarImg: string | null;
    acceptFollowers: boolean | null;
    subredditProfile: {
        title: string | null;
        publicDescription: string | null;
        subscribers: number | null;
    } | null;
    searchQuery?: string | null;
    sourceUrl?: string | null;
    detectedType?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface SubredditRecord {
    featureType: FeatureType;
    id: string;
    fullname: string;
    displayName: string;
    title: string | null;
    publicDescription: string | null;
    description: string | null;
    descriptionHtml: string | null;
    subscribers: number | null;
    activeUserCount: number | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    over18: boolean | null;
    subredditType: string | null;
    lang: string | null;
    url: string | null;
    communityIcon: string | null;
    iconImg: string | null;
    bannerImg: string | null;
    primaryColor: string | null;
    submissionType: string | null;
    allowImages: boolean | null;
    allowVideos: boolean | null;
    wikiEnabled: boolean | null;
    quarantine: boolean | null;
    advertiserCategory: string | null;
    rules: RuleRecord[];
    moderators: ModeratorRecord[];
    searchQuery?: string | null;
    sourceUrl?: string | null;
    detectedType?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface TrendingSubredditRecord {
    featureType: FeatureType;
    name: string;
    displayName: string;
    subscribers: number | null;
    activeUserCount: number | null;
    scrapedAt: string;
}

export interface ScrapeByUrlRecord {
    featureType: 'scrape_by_url';
    sourceUrl: string;
    detectedType: string;
    scrapedAt: string;
    data: PostRecord | CommentRecord | UserRecord | SubredditRecord | TrendingSubredditRecord | Record<string, unknown>;
}

export type DatasetRecord =
    | PostRecord
    | CommentRecord
    | UserRecord
    | SubredditRecord
    | TrendingSubredditRecord
    | ScrapeByUrlRecord;

export interface NormalizedInput extends ActorInput {
    enableSubredditPosts: boolean;
    subreddits: string[];
    postSort: PostSort;
    postTime: TimeFilter;
    postsPerSubreddit: number;
    includeNsfw: boolean;
    includeRaw: boolean;
}
