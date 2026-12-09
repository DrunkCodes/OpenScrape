export type FeatureType = 'keyword_monitor';

export type RunMode = 'once' | 'scheduled_monitor';
export type WatchScope = 'specific_subreddits' | 'all_reddit';
export type MonitorStream = 'posts' | 'comments' | 'both';
export type MatchMode = 'substring' | 'word' | 'regex';
export type MatchedIn = 'title' | 'body' | 'comment';
export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    keywords?: string[];
    watchScope?: WatchScope;
    subreddits?: string[];
    stream?: MonitorStream;
    runMode?: RunMode;
    matchMode?: MatchMode;
    caseSensitive?: boolean;
    ignoreKeywords?: string[];
    titleOnly?: boolean;
    minUpvotes?: number;
    includeNsfw?: boolean;
    authorAllowlist?: string[];
    authorDenylist?: string[];
    lookback?: number;
    sinceId?: string;
    maxMatches?: number;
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
    sourceUrl?: string | null;
    detectedType?: string | null;
    matchedKeywords?: string[];
    matchedSnippet?: string | null;
    matchedIn?: MatchedIn | null;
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
    sourceUrl?: string | null;
    matchedKeywords?: string[];
    matchedSnippet?: string | null;
    matchedIn?: MatchedIn | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = PostRecord | CommentRecord;

export interface MonitorMatchFields {
    matchedKeywords: string[];
    matchedSnippet: string;
    matchedIn: MatchedIn;
}

export interface NormalizedInput {
    keywords: string[];
    watchScope: WatchScope;
    subreddits: string[];
    stream: MonitorStream;
    runMode: RunMode;
    matchMode: MatchMode;
    caseSensitive: boolean;
    ignoreKeywords: string[];
    titleOnly: boolean;
    minUpvotes: number;
    includeNsfw: boolean;
    authorAllowlist: string[];
    authorDenylist: string[];
    lookback: number;
    sinceId: string;
    maxMatches: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
    includeRaw: boolean;
    redditClientId?: string;
    redditClientSecret?: string;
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
    matches: number;
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
}
