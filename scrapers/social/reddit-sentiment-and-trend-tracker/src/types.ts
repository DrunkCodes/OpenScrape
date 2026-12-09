export type FeatureType = 'mention' | 'trend_bucket' | 'top_content';

export type DiscoveryMode = 'search' | 'scan' | 'both';
export type StreamMode = 'posts' | 'comments' | 'both';
export type BucketInterval = 'hour' | 'day' | 'week';
export type LexiconPreset = 'general' | 'finance' | 'product';
export type SearchSort = 'relevance' | 'hot' | 'top' | 'new' | 'comments';
export type TimeFilter = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all';
export type SentimentLabel = 'positive' | 'neutral' | 'negative';
export type WebhookFormat = 'json' | 'slack';

export interface TermConfig {
    label: string;
    aliases: string[];
}

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    termGroups?: string[];
    terms?: Array<string | TermConfig>;
    mode?: DiscoveryMode;
    subreddits?: string[];
    searchQueries?: string[];
    stream?: StreamMode;
    interval?: BucketInterval;
    lexiconPreset?: LexiconPreset;
    customLexiconEntries?: string[];
    customLexicon?: Record<string, number>;
    useLlmSentiment?: boolean;
    openaiApiKey?: string;
    searchSort?: SearchSort;
    searchTime?: TimeFilter;
    resultsPerTerm?: number;
    lookback?: number;
    minScore?: number;
    includeNsfw?: boolean;
    ignoreKeywords?: string[];
    subredditAllowlist?: string[];
    subredditDenylist?: string[];
    topN?: number;
    emitMentions?: boolean;
    emitAggregates?: boolean;
    spikeThreshold?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    sinceId?: string;
    maxItems?: number;
    includeRaw?: boolean;
    redditClientId?: string;
    redditClientSecret?: string;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface NormalizedTerm {
    label: string;
    aliases: string[];
}

export interface NormalizedInput {
    terms: NormalizedTerm[];
    mode: DiscoveryMode;
    subreddits: string[];
    searchQueries: string[];
    stream: StreamMode;
    interval: BucketInterval;
    lexiconPreset: LexiconPreset;
    customLexicon: Record<string, number>;
    useLlmSentiment: boolean;
    openaiApiKey: string;
    searchSort: SearchSort;
    searchTime: TimeFilter;
    resultsPerTerm: number;
    lookback: number;
    minScore: number;
    includeNsfw: boolean;
    ignoreKeywords: string[];
    subredditAllowlist: string[];
    subredditDenylist: string[];
    topN: number;
    emitMentions: boolean;
    emitAggregates: boolean;
    spikeThreshold: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
    sinceId: string;
    maxItems: number;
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
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
    mentionsEmitted: number;
}

export interface PostRecord {
    featureType: FeatureType;
    id: string;
    fullname: string;
    title: string | null;
    selftext: string | null;
    url: string | null;
    permalink: string | null;
    subreddit: string | null;
    author: string | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    score: number | null;
    ups: number | null;
    numComments: number | null;
    nsfw: boolean | null;
    searchQuery?: string | null;
    matchedKeyword?: string | null;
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
    author: string | null;
    score: number | null;
    ups: number | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    depth: number | null;
    permalink: string | null;
    matchedKeyword?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface MentionRecord {
    featureType: 'mention';
    streamType: 'post' | 'comment';
    id: string;
    fullname: string;
    title: string | null;
    body: string | null;
    url: string | null;
    permalink: string | null;
    subreddit: string | null;
    author: string | null;
    score: number | null;
    createdAtISO: string | null;
    term: string;
    matchedAliases: string[];
    matchedSnippet: string;
    sentimentScore: number;
    sentimentLabel: SentimentLabel;
    sentimentTerms: string[];
    scrapedAt: string;
}

export interface TrendBucketRecord {
    featureType: 'trend_bucket';
    term: string;
    bucketStartISO: string;
    bucketEndISO: string;
    interval: BucketInterval;
    mentions: number;
    uniqueAuthors: number;
    avgSentiment: number;
    netSentiment: number;
    positive: number;
    neutral: number;
    negative: number;
    totalUpvotes: number;
    scrapedAt: string;
}

export interface TopContentRecord {
    featureType: 'top_content';
    rankType: 'score' | 'engagement';
    rank: number;
    streamType: 'post' | 'comment';
    term: string;
    id: string;
    fullname: string;
    title: string | null;
    body: string | null;
    url: string | null;
    permalink: string | null;
    subreddit: string | null;
    author: string | null;
    score: number | null;
    numComments: number | null;
    sentimentScore: number;
    sentimentLabel: SentimentLabel;
    createdAtISO: string | null;
    scrapedAt: string;
}

export type DatasetRecord = MentionRecord | TrendBucketRecord | TopContentRecord;

export interface SentimentResult {
    score: number;
    label: SentimentLabel;
    terms: string[];
}

export interface MatchCandidate {
    streamType: 'post' | 'comment';
    fullname: string;
    id: string;
    title: string | null;
    body: string | null;
    url: string | null;
    permalink: string | null;
    subreddit: string | null;
    author: string | null;
    score: number | null;
    numComments: number | null;
    createdUtc: number | null;
    createdAtISO: string | null;
    term: string;
    matchedAliases: string[];
    text: string;
}
