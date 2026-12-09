export type FeatureType = 'lead' | 'post' | 'comment' | 'user';

export type TimeFilter = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
export type SearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';
export type DiscoveryMode = 'search' | 'scan' | 'both';
export type StreamMode = 'posts' | 'comments' | 'both';
export type MatchMode = 'substring' | 'word' | 'regex';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    topicKeywords?: string[];
    searchQueries?: string[];
    subreddits?: string[];
    mode?: DiscoveryMode;
    stream?: StreamMode;

    intentPresets?: string[];
    customIntentPhrases?: string[];
    matchMode?: MatchMode;
    caseSensitive?: boolean;

    requireTopicMatch?: boolean;
    ignoreKeywords?: string[];

    searchSort?: SearchSort;
    searchTime?: TimeFilter;
    resultsPerQuery?: number;
    lookback?: number;

    enrichAuthor?: boolean;
    minAccountAgeDays?: number;
    minKarma?: number;

    minRelevance?: number;
    minScore?: number;
    includeNsfw?: boolean;
    excludeLockedOrRemoved?: boolean;

    authorAllowlist?: string[];
    authorDenylist?: string[];

    sinceId?: string;
    maxLeads?: number;

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    includeRaw?: boolean;

    redditClientId?: string;
    redditClientSecret?: string;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface NormalizedInput {
    topicKeywords: string[];
    searchQueries: string[];
    subreddits: string[];
    mode: DiscoveryMode;
    stream: StreamMode;

    intentPresets: string[];
    customIntentPhrases: string[];
    matchMode: MatchMode;
    caseSensitive: boolean;

    requireTopicMatch: boolean;
    ignoreKeywords: string[];

    searchSort: SearchSort;
    searchTime: TimeFilter;
    resultsPerQuery: number;
    lookback: number;

    enrichAuthor: boolean;
    minAccountAgeDays: number;
    minKarma: number;

    minRelevance: number;
    minScore: number;
    includeNsfw: boolean;
    excludeLockedOrRemoved: boolean;

    authorAllowlist: string[];
    authorDenylist: string[];

    sinceId: string;
    maxLeads: number;

    webhookUrl: string;
    webhookFormat: WebhookFormat;
    includeRaw: boolean;

    redditClientId?: string;
    redditClientSecret?: string;
    proxyConfiguration?: ProxyConfigurationInput;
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
    leadsEmitted: number;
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

/** Compact author profile attached to leads when enrichAuthor is on. */
export interface AuthorProfile {
    name: string;
    accountAgeDays: number | null;
    totalKarma: number | null;
    linkKarma: number | null;
    commentKarma: number | null;
    verified: boolean | null;
    hasVerifiedEmail: boolean | null;
    isGold: boolean | null;
    isMod: boolean | null;
    isEmployee: boolean | null;
    createdAtISO: string | null;
}

export interface ScoreBreakdown {
    intent: number;
    topic: number;
    recency: number;
    engagement: number;
}

/** A single warm lead — one row per matched post or comment. */
export interface LeadRecord {
    featureType: 'lead';
    leadType: 'post' | 'comment';
    discoveryMode: 'search' | 'scan';

    id: string;
    fullname: string;
    subreddit: string | null;
    author: string | null;
    authorFullname: string | null;
    title: string | null;
    body: string | null;
    url: string | null;
    permalink: string | null;
    postUrl: string | null;
    score: number | null;
    numComments: number | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    nsfw: boolean | null;
    locked: boolean | null;
    removed: boolean | null;

    matchedIntentCategory: string | null;
    matchedIntentCategories: string[];
    matchedIntentPhrases: string[];
    matchedTopicKeywords: string[];
    matchedSnippet: string | null;
    matchedIn: 'title' | 'body' | 'title+body' | null;

    relevanceScore: number;
    scoreBreakdown: ScoreBreakdown;

    authorProfile?: AuthorProfile | null;

    searchQuery?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = LeadRecord;
